import { describe, expect, test } from "bun:test";
import { CashfreeNotConfiguredError, CashfreeRequestError } from "./cashfree/client";
import { getPaymentMutationSecret, verifyPaymentRequest } from "./paymentVerification";

const ORDER = "cit_bk_0123456789abcdef";
const body = { orderId: ORDER };
const captured = {
  amountMinor: 25_000,
  currency: "INR",
  paymentId: "5114912345",
  refundedMinor: 0,
};

async function withPaymentSecret(run, secret = "server-secret") {
  const previous = process.env.PAYMENT_MUTATION_SECRET;
  if (secret === undefined || secret === null) {
    delete process.env.PAYMENT_MUTATION_SECRET;
  } else {
    process.env.PAYMENT_MUTATION_SECRET = secret;
  }
  try {
    return await run();
  } finally {
    if (previous === undefined) {
      delete process.env.PAYMENT_MUTATION_SECRET;
    } else {
      process.env.PAYMENT_MUTATION_SECRET = previous;
    }
  }
}

/** One verification with every step recorded in the order it ran. */
async function verify(overrides = {}, secret = "server-secret") {
  const steps = [];
  const logs = [];
  const record =
    (name, answer) =>
    (...args) => {
      steps.push([name, ...args]);
      return answer(...args);
    };
  const result = await withPaymentSecret(
    () =>
      verifyPaymentRequest({
        body: overrides.body ?? body,
        confirmBooking: record(
          "confirm",
          overrides.confirmBooking ??
            (() =>
              Promise.resolve({ booking: { id: "booking_1", status: "confirmed" }, success: true }))
        ),
        fetchPayments: record(
          "payments",
          overrides.fetchPayments ?? (() => Promise.resolve([captured]))
        ),
        findBooking: record(
          "booking",
          overrides.findBooking ?? (() => Promise.resolve({ id: "booking_1", status: "pending" }))
        ),
        logFailure: (message) => logs.push(message),
      }),
    secret
  );
  return { logs, result, steps };
}

describe("VerifyPaymentRequest", () => {
  test("Returns 400 when the order id is missing", async () => {
    const bodies = [
      {},
      { orderId: "" },
      { orderId: "order_1" },
      { orderId: [ORDER] },
      { orderId: `${ORDER}/../../refunds` },
      { orderId: `${ORDER}\n` },
    ];
    const answers = await Promise.all(bodies.map((wrong) => verify({ body: wrong })));
    for (const { result, steps } of answers) {
      expect(result).toEqual({
        code: "invalid_payload",
        error: "Missing payment verification parameters",
        ok: false,
        status: 400,
      });
      expect(steps).toEqual([]);
    }
  });

  test("Confirms a valid checkout with a stable recovery event identity", async () => {
    const { result, steps } = await verify({
      body: { amount: 1, currency: "INR", orderId: ORDER, paidAmount: 1, paymentId: "other" },
    });
    expect(result).toEqual({
      alreadyConfirmed: false,
      booking: { id: "booking_1", status: "confirmed" },
      ok: true,
    });
    // What was paid comes from Cashfree, never from what the browser sent.
    expect(steps).toEqual([
      ["booking", ORDER],
      ["payments", ORDER],
      [
        "confirm",
        {
          orderId: ORDER,
          paidAmount: 25_000,
          paidCurrency: "INR",
          paymentId: "5114912345",
          providerEventId: `checkout:payment.confirmed:${ORDER}:5114912345`,
          reason: "Checkout payment verified with Cashfree",
          serverSecret: "server-secret",
        },
      ],
    ]);
  });

  test("Returns 404 for a booking that is not the customer's before asking Cashfree", async () => {
    const { result, steps } = await verify({ findBooking: () => Promise.resolve(null) });
    expect(result).toEqual({
      code: "not_found",
      error: "Booking not found for this order",
      ok: false,
      status: 404,
    });
    expect(steps).toEqual([["booking", ORDER]]);
  });

  test("Returns 500 when PAYMENT_MUTATION_SECRET is missing", async () => {
    const { result, steps } = await verify({}, null);
    expect(result).toMatchObject({ code: "invalid_configuration", ok: false, status: 500 });
    expect(steps).toEqual([]);
  });

  test("Treats a whitespace-only PAYMENT_MUTATION_SECRET as missing", async () => {
    expect(await withPaymentSecret(() => getPaymentMutationSecret(), "   ")).toBeNull();
    expect(await withPaymentSecret(() => getPaymentMutationSecret(), " s ")).toBe(" s ");
  });

  test("Returns 500 when booking confirmation fails after payment verification", async () => {
    const { logs, result } = await verify({
      confirmBooking: () => Promise.reject(new Error("args: { serverSecret: 'server-secret' }")),
    });
    expect(result).toEqual({
      code: "mutation_unavailable",
      error: "Payment confirmation failed. Please contact support.",
      ok: false,
      status: 500,
    });
    // An error from Convex can quote the arguments, the server secret among them.
    expect(logs).toEqual(["Booking confirmation failed: Error"]);
  });

  test("Answers from the booking alone once the webhook has settled it", async () => {
    const confirmed = await verify({
      findBooking: () => Promise.resolve({ id: "booking_1", status: "confirmed" }),
    });
    expect(confirmed.result).toMatchObject({ alreadyConfirmed: true, ok: true });
    expect(confirmed.steps).toHaveLength(1);

    const refunded = await verify({
      findBooking: () => Promise.resolve({ id: "booking_1", status: "refunded" }),
    });
    expect(refunded.result).toMatchObject({ code: "payment_refunded", status: 409 });
    expect(refunded.steps).toHaveLength(1);
  });

  test("Does not confirm while no payment has gone through", async () => {
    const { result, steps } = await verify({ fetchPayments: () => Promise.resolve([]) });
    expect(result).toMatchObject({ code: "payment_incomplete", ok: false, status: 409 });
    expect(steps.map(([name]) => name)).toEqual(["booking", "payments"]);
  });

  test("Never confirms a payment that has been refunded in full", async () => {
    const { result, steps } = await verify({
      fetchPayments: () => Promise.resolve([{ ...captured, refundedMinor: 25_000 }]),
    });
    expect(result).toMatchObject({ code: "payment_refunded", ok: false, status: 409 });
    expect(steps.map(([name]) => name)).toEqual(["booking", "payments"]);
  });

  test("Calls money returned only once Cashfree says it is", async () => {
    for (const refunds of [
      { refundPendingMinor: 25_000 },
      { refundedMinor: 10_000, refundPendingMinor: 15_000 },
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: verify sets the secret for its own run.
      const { result, steps } = await verify({
        fetchPayments: () => Promise.resolve([{ ...captured, ...refunds }]),
      });
      expect(result).toMatchObject({ code: "refund_pending", ok: false, status: 409 });
      expect(result.error).toContain("has not been returned yet");
      expect(steps.map(([name]) => name)).not.toContain("confirm");
    }
  });

  test("Confirms the one payment that still stands, also when part of it went back", async () => {
    const { result, steps } = await verify({
      fetchPayments: () =>
        Promise.resolve([
          { ...captured, refundedMinor: 25_000 },
          { ...captured, paymentId: "5114912346", refundedMinor: 24_999 },
        ]),
    });
    expect(result.ok).toBe(true);
    expect(steps.at(-1)?.[1]).toMatchObject({ paidAmount: 25_000, paymentId: "5114912346" });
  });

  test("Leaves two successful payments to the webhook instead of picking one", async () => {
    const { result, steps } = await verify({
      fetchPayments: () => Promise.resolve([captured, { ...captured, paymentId: "5114912346" }]),
    });
    expect(result).toMatchObject({ code: "payment_unsettled", ok: false, status: 503 });
    expect(steps.map(([name]) => name)).toEqual(["booking", "payments"]);
  });

  for (const [label, overrides, expected] of [
    [
      "the booking lookup is down",
      { findBooking: () => Promise.reject(new Error("Convex unavailable")) },
      { code: "booking_unavailable", status: 503 },
    ],
    [
      "Cashfree is unreachable",
      { fetchPayments: () => Promise.reject(new CashfreeRequestError({ uncertain: true })) },
      { code: "provider_unavailable", status: 503 },
    ],
    [
      "Cashfree is not configured",
      { fetchPayments: () => Promise.reject(new CashfreeNotConfiguredError()) },
      { code: "invalid_configuration", status: 500 },
    ],
  ]) {
    test(`Confirms nothing when ${label}`, async () => {
      const { result, steps } = await verify(overrides);
      expect(result).toMatchObject({ ...expected, ok: false });
      expect(steps.map(([name]) => name)).not.toContain("confirm");
    });
  }

  for (const [label, confirmation, expected] of [
    [
      "a wrong amount",
      { ignored: true, paymentMismatch: true, success: false },
      {
        code: "payment_mismatch",
        error: "Your payment did not match this booking. Our team will contact you.",
      },
    ],
    [
      "a trip sold out meanwhile",
      { paymentHold: "seats_unavailable", success: false },
      {
        code: "payment_held",
        error:
          "We received your payment, but this trip sold out before we could confirm your booking. You do not need to pay again. Our team will contact you.",
      },
    ],
    [
      "a payment held for another reason",
      { paymentHold: "trip_missing", success: false },
      {
        code: "payment_held",
        error:
          "We received your payment, but could not confirm your booking. You do not need to pay again. Our team will contact you.",
      },
    ],
    [
      "a payment refunded before it was confirmed",
      { paymentRefunded: true, success: false },
      {
        code: "payment_refunded",
        error: "This payment has been refunded. Please check your bookings or contact us.",
      },
    ],
    [
      "a booking refunded in between",
      { ignored: true, status: "refunded", success: false },
      { code: "payment_refunded" },
    ],
    [
      "an order whose booking is gone",
      { success: false },
      { code: "not_found", error: "Booking not found for this order", status: 404 },
    ],
  ]) {
    test(`Tells the customer the truth about ${label}`, async () => {
      const { result } = await verify({ confirmBooking: () => Promise.resolve(confirmation) });
      expect(result).toMatchObject({ ok: false, status: 409, ...expected });
    });
  }

  test("A second payment for a booking already confirmed still reports the confirmed booking", async () => {
    const { result } = await verify({
      confirmBooking: () =>
        Promise.resolve({
          alreadyConfirmed: true,
          booking: { id: "booking_1", status: "confirmed" },
          paymentHold: "second_payment",
          success: true,
        }),
    });
    expect(result).toMatchObject({ alreadyConfirmed: true, ok: true });
  });
});
