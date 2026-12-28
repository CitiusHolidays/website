import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { ConvexError } from "convex/values";
import type { JsonObject } from "../jsonValue";
import {
  CashfreeWebhookConfigurationError,
  type CashfreeWebhookDeps,
  CashfreeWebhookPayloadError,
  processCashfreeWebhook,
} from "./webhook";
import { isCashfreeWebhookSignature } from "./webhookSignature";

/** Bodies follow Cashfree's documented samples (API version 2026-01-01), with made-up values. */

const BOOKING_ORDER = "cit_bk_0123456789abcdef";
const LINK_ORDER = "CFPay_fake_ehdcjjbtckf";

function event(type: string, data: JsonObject) {
  return JSON.stringify({ data, event_time: "2026-12-26T10:00:00+05:30", type });
}

function payment(orderId: string, overrides: { order?: JsonObject; payment?: JsonObject } = {}) {
  return {
    customer_details: { customer_phone: "9999900001" },
    order: {
      order_amount: 200.12,
      order_currency: "INR",
      order_id: orderId,
      order_tags: null,
      ...overrides.order,
    },
    payment: {
      cf_payment_id: 5_114_912_345,
      payment_amount: 205.5,
      payment_currency: "INR",
      payment_status: "SUCCESS",
      ...overrides.payment,
    },
  };
}

function refund(overrides: JsonObject = {}) {
  return {
    cf_payment_id: 5_114_912_345,
    cf_refund_id: 11_325_632,
    order_id: BOOKING_ORDER,
    refund_amount: 55,
    refund_currency: "INR",
    refund_id: "staff-refund-1",
    refund_status: "SUCCESS",
    ...overrides,
  };
}

function linkEvent(overrides: JsonObject = {}) {
  return event("PAYMENT_LINK_EVENT", {
    cf_link_id: 1_576_977,
    link_amount: "200.12",
    link_amount_paid: "55.00",
    link_id: "cit_pl_1",
    link_status: "PARTIALLY_PAID",
    order: {
      order_amount: "22.00",
      order_id: LINK_ORDER,
      transaction_id: 1_021_206,
      transaction_status: "SUCCESS",
    },
    ...overrides,
  });
}

function fakeDeps(overrides: Partial<CashfreeWebhookDeps> = {}) {
  const calls: [string, unknown][] = [];
  const record =
    <Args, Result>(name: string, result: Result) =>
    (args: Args) => {
      calls.push([name, args]);
      return Promise.resolve(result);
    };
  const deps: CashfreeWebhookDeps = {
    confirmBookingByOrderId: record("confirm", {}),
    getServerSecret: () => "server-secret",
    markPaymentFailedByOrderId: record("failed", {}),
    markRefundedByPaymentId: record("refund", {}),
    recordLinkEvent: record("link", { outcome: "applied" }),
    ...overrides,
  };
  return { calls, deps };
}

let errors: string[] = [];
let errorLog: ReturnType<typeof spyOn>;

beforeEach(() => {
  errors = [];
  errorLog = spyOn(console, "error").mockImplementation((message) => {
    errors.push(String(message));
  });
});

afterEach(() => {
  errorLog.mockRestore();
});

describe("the signature", () => {
  const body = new TextEncoder().encode('{"amount":  200.10, "name":"आर्या"}');
  // Computed outside this code: printf '%s%s' 1746427759733 "$body" | openssl dgst -sha256
  // -hmac fake-client-secret -binary | base64
  const signature = "9iUi0p9CJIg2Eql9zZzzUhbCxsDr7+wxrfcGWZVdtbc=";
  const signed = {
    body,
    clientSecret: "fake-client-secret",
    signature,
    timestamp: "1746427759733",
  };

  test("matches one made by another tool over the timestamp and the exact body", () => {
    expect(isCashfreeWebhookSignature(signed)).toBe(true);
  });

  test.each([
    { signature: null },
    { signature: "" },
    { signature: `${signature} ` },
    { signature: signature.toLowerCase() },
    { timestamp: null },
    { timestamp: "1746427759734" },
    { clientSecret: "another-secret" },
    { body: new TextEncoder().encode('{"amount":200.1,"name":"आर्या"}') },
  ])("does not match with %p", (difference) => {
    expect(isCashfreeWebhookSignature({ ...signed, ...difference })).toBe(false);
  });
});

describe("booking events", () => {
  test("a successful payment confirms for the order amount, not what the card was charged", async () => {
    const { calls, deps } = fakeDeps();
    const text = event("PAYMENT_SUCCESS_WEBHOOK", payment(BOOKING_ORDER));
    expect(await processCashfreeWebhook(text, deps)).toEqual({
      action: "booking.payment",
      received: true,
    });
    expect(calls).toEqual([
      [
        "confirm",
        {
          orderId: BOOKING_ORDER,
          paidAmount: 20_012,
          paidCurrency: "INR",
          paymentId: "5114912345",
          providerEventId: "cashfree:payment_success:5114912345",
          reason: "Cashfree PAYMENT_SUCCESS_WEBHOOK",
          serverSecret: "server-secret",
        },
      ],
    ]);
  });

  test("a failed payment is a failure; a dropped one is only acknowledged", async () => {
    const { calls, deps } = fakeDeps();
    const failed = payment(BOOKING_ORDER, { payment: { payment_status: "FAILED" } });
    await processCashfreeWebhook(event("PAYMENT_FAILED_WEBHOOK", failed), deps);
    await processCashfreeWebhook(event("PAYMENT_USER_DROPPED_WEBHOOK", failed), deps);
    expect(calls).toEqual([
      [
        "failed",
        {
          orderId: BOOKING_ORDER,
          paymentId: "5114912345",
          providerEventId: "cashfree:payment_failed:5114912345",
          reason: "Cashfree PAYMENT_FAILED_WEBHOOK",
          serverSecret: "server-secret",
        },
      ],
    ]);
  });

  test("a refund says the same thing whichever event brings it and however its ids are written", async () => {
    const { calls, deps } = fakeDeps();
    await processCashfreeWebhook(event("REFUND_STATUS_WEBHOOK", { refund: refund() }), deps);
    const asText = refund({
      cf_payment_id: "5114912345",
      cf_refund_id: "11325632",
      refund_amount: "55.00",
      refund_id: undefined,
    });
    await processCashfreeWebhook(
      event("AUTO_REFUND_STATUS_WEBHOOK", { auto_refund: asText }),
      deps
    );
    const expected = {
      orderId: BOOKING_ORDER,
      paymentId: "5114912345",
      refundAmount: 5500,
      refundId: "11325632",
      serverSecret: "server-secret",
    };
    expect(calls).toEqual([
      ["refund", { ...expected, reason: "Cashfree REFUND_STATUS_WEBHOOK" }],
      ["refund", { ...expected, reason: "Cashfree AUTO_REFUND_STATUS_WEBHOOK" }],
    ]);
  });

  test.each(["CANCELLED", "PENDING", "ONHOLD", undefined])(
    "a refund with status %p moved no money",
    async (status) => {
      const { calls, deps } = fakeDeps();
      const text = event("REFUND_STATUS_WEBHOOK", { refund: refund({ refund_status: status }) });
      expect((await processCashfreeWebhook(text, deps)).action).toBe("ignored");
      expect(calls).toEqual([]);
    }
  );

  test.each([
    [{ paymentMismatch: true }, "booking.amount_mismatch", 1],
    [{ paymentHold: "seats_unavailable" }, "booking.held", 1],
    [{ paymentRefunded: true }, "booking.already_refunded", 0],
    [{ message: "Booking not found for this payment event" }, "booking.payment", 1],
  ])("acknowledges %p, and staff can find it in the log", async (result, action, logged) => {
    const { deps } = fakeDeps({ confirmBookingByOrderId: () => Promise.resolve(result) });
    const text = event("PAYMENT_SUCCESS_WEBHOOK", payment(BOOKING_ORDER));
    expect((await processCashfreeWebhook(text, deps)).action).toBe(action);
    expect(errors).toHaveLength(logged);
    for (const line of errors) {
      expect(line).toContain("5114912345");
      expect(line).not.toContain("9999900001");
    }
  });
});

describe("payment-link events", () => {
  test("a payment on any other order goes to the links, with its link when named", async () => {
    const { calls, deps } = fakeDeps();
    const tagged = payment(LINK_ORDER, {
      order: { order_tags: { cf_link_id: "1576977", link_id: "cit_pl_1" } },
      payment: { cf_payment_id: "5114912346" },
    });
    await processCashfreeWebhook(event("PAYMENT_SUCCESS_WEBHOOK", tagged), deps);
    await processCashfreeWebhook(event("PAYMENT_SUCCESS_WEBHOOK", payment(LINK_ORDER)), deps);
    await processCashfreeWebhook(event("PAYMENT_FAILED_WEBHOOK", payment(LINK_ORDER)), deps);
    const paid = { amountMinor: 20_012, currency: "INR", kind: "payment", orderId: LINK_ORDER };
    expect(calls).toEqual([
      [
        "link",
        {
          event: { ...paid, linkId: "cit_pl_1", paymentId: "5114912346" },
          serverSecret: "server-secret",
        },
      ],
      ["link", { event: { ...paid, paymentId: "5114912345" }, serverSecret: "server-secret" }],
    ]);
  });

  test("a link event reports its paid order and its ending", async () => {
    const { calls, deps } = fakeDeps();
    await processCashfreeWebhook(linkEvent(), deps);
    await processCashfreeWebhook(linkEvent({ link_status: "EXPIRED", order: null }), deps);
    await processCashfreeWebhook(linkEvent({ link_status: "CANCELLED" }), deps);
    const order = {
      amountMinor: 2200,
      kind: "link_order",
      linkId: "cit_pl_1",
      orderId: LINK_ORDER,
    };
    const ended = (status: string) => ({ kind: "link_status", linkId: "cit_pl_1", status });
    expect(calls.map(([, args]) => args)).toEqual(
      [order, ended("expired"), order, ended("cancelled")].map((sent) => ({
        event: sent,
        serverSecret: "server-secret",
      }))
    );
  });

  test("a link event without a successful order or an ending changes nothing", async () => {
    const { calls, deps } = fakeDeps();
    const failed = { order_amount: "22.00", order_id: LINK_ORDER, transaction_status: "FAILED" };
    await processCashfreeWebhook(linkEvent({ order: failed }), deps);
    await processCashfreeWebhook(linkEvent({ link_status: "PAID", order: null }), deps);
    expect(calls).toEqual([]);
  });

  test("a refund on a link's order goes straight to the links", async () => {
    const { calls, deps } = fakeDeps();
    const sent = refund({ cf_payment_id: undefined, order_id: LINK_ORDER });
    await processCashfreeWebhook(event("REFUND_STATUS_WEBHOOK", { refund: sent }), deps);
    expect(calls).toEqual([
      [
        "link",
        {
          event: {
            amountMinor: 5500,
            automatic: false,
            kind: "refund",
            orderId: LINK_ORDER,
            refundId: "11325632",
          },
          serverSecret: "server-secret",
        },
      ],
    ]);
  });

  test("a refund without an order asks the bookings first, and the links only when no booking has it", async () => {
    const text = event("AUTO_REFUND_STATUS_WEBHOOK", {
      auto_refund: refund({ order_id: undefined }),
    });
    const known = fakeDeps();
    await processCashfreeWebhook(text, known.deps);
    expect(known.calls.map(([name]) => name)).toEqual(["refund"]);

    const unknown = fakeDeps({
      markRefundedByPaymentId: () => Promise.resolve({ message: "Booking not found" }),
    });
    await processCashfreeWebhook(text, unknown.deps);
    expect(unknown.calls).toEqual([
      [
        "link",
        {
          event: {
            amountMinor: 5500,
            automatic: true,
            kind: "refund",
            paymentId: "5114912345",
            refundId: "11325632",
          },
          serverSecret: "server-secret",
        },
      ],
    ]);
  });

  test("money that matches no link is acknowledged and logged by id", async () => {
    const { deps } = fakeDeps({
      recordLinkEvent: () => Promise.resolve({ outcome: "unmatched" as const }),
    });
    await processCashfreeWebhook(event("PAYMENT_SUCCESS_WEBHOOK", payment(LINK_ORDER)), deps);
    expect(errors).toEqual([`Cashfree payment matched no payment link: ${LINK_ORDER} 5114912345`]);
  });
});

describe("ids and amounts", () => {
  test("an id longer than a JavaScript number keeps every digit", async () => {
    const { calls, deps } = fakeDeps();
    const text = event("PAYMENT_SUCCESS_WEBHOOK", payment(BOOKING_ORDER)).replace(
      "5114912345",
      "12376123987612398761"
    );
    await processCashfreeWebhook(text, deps);
    expect(calls[0]?.[1]).toMatchObject({ paymentId: "12376123987612398761" });
  });

  const unreadable = (type: string, data: JsonObject, label: string): [string, string] => [
    label,
    event(type, data),
  ];

  test.each([
    ["not JSON", "link_id=cit_pl_1&link_status=PAID"],
    ["JSON but no object", "[]"],
    ["no type", JSON.stringify({ data: payment(BOOKING_ORDER) })],
    ["no data", JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK" })],
    ...[
      { order: { order_amount: "200.123" } },
      { order: { order_amount: -200 } },
      { order: { order_amount: 0 } },
      { order: { order_amount: null } },
      { order: { order_currency: "" } },
      { order: { order_id: " " } },
      { order: { order_id: 12.5 } },
      { payment: { cf_payment_id: null } },
      { payment: { payment_status: "PENDING" } },
    ].map((difference) =>
      unreadable(
        "PAYMENT_SUCCESS_WEBHOOK",
        payment(BOOKING_ORDER, difference),
        `a success with ${JSON.stringify(difference)}`
      )
    ),
    ...["refund_amount", "cf_refund_id", "cf_payment_id"].map((field) =>
      unreadable(
        "REFUND_STATUS_WEBHOOK",
        { refund: refund({ [field]: undefined }) },
        `a booking refund without ${field}`
      )
    ),
  ])("refuses %s before touching any money", async (_label, text) => {
    const { calls, deps } = fakeDeps();
    await expect(processCashfreeWebhook(text, deps)).rejects.toBeInstanceOf(
      CashfreeWebhookPayloadError
    );
    expect(calls).toEqual([]);
  });

  const failureText = async (text: string) => {
    try {
      await processCashfreeWebhook(text, fakeDeps().deps);
    } catch (cause) {
      return cause instanceof Error ? cause.message : "";
    }
    return "";
  };

  test("an unreadable event is named by its type and provider ids", async () => {
    const wrongAmount = payment(BOOKING_ORDER, { order: { order_amount: "200.123" } });
    expect(await failureText(event("PAYMENT_SUCCESS_WEBHOOK", wrongAmount))).toBe(
      `Invalid Cashfree webhook payload: order_amount is not an amount (PAYMENT_SUCCESS_WEBHOOK, cf_payment_id 5114912345, order_id ${BOOKING_ORDER})`
    );
    expect(
      await failureText(
        event("REFUND_STATUS_WEBHOOK", { refund: refund({ refund_amount: undefined }) })
      )
    ).toContain("(REFUND_STATUS_WEBHOOK, cf_payment_id 5114912345, cf_refund_id 11325632");
  });

  test("an unreadable event never puts text about a person in the log", async () => {
    const person = "Aria Sen";
    const phone = "9999900001";
    const message = await failureText(
      JSON.stringify({
        data: {
          customer_details: { customer_email: "aria@example.invalid", customer_phone: phone },
          link_id: "aria@example.invalid",
          order: { order_amount: person, order_id: phone },
          payment: { cf_payment_id: person, payment_status: "SUCCESS" },
        },
        type: `Payment for ${person}`,
      })
    );
    expect(message).toBe("Invalid Cashfree webhook payload: type is missing (no type)");
  });

  test.each(["PAYMENT_CHARGES_WEBHOOK", "SOMETHING_NEW", "WEBHOOK", "PAYMENT_V2_WEBHOOK"])(
    "acknowledges %s without a secret or a mutation",
    async (type) => {
      const { calls, deps } = fakeDeps({ getServerSecret: () => null });
      const text = event(type, { test_object: {} });
      expect(await processCashfreeWebhook(text, deps)).toEqual({
        action: "ignored",
        received: true,
      });
      expect(calls).toEqual([]);
    }
  );
});

describe("the payment mutation secret", () => {
  const text = event("PAYMENT_SUCCESS_WEBHOOK", payment(BOOKING_ORDER));

  test.each([null, "", "  "])("%p applies nothing", async (secret) => {
    const { calls, deps } = fakeDeps({ getServerSecret: () => secret });
    await expect(processCashfreeWebhook(text, deps)).rejects.toBeInstanceOf(
      CashfreeWebhookConfigurationError
    );
    expect(calls).toEqual([]);
  });

  test("refused by Convex is a configuration fault; any other failure stays itself", async () => {
    const refused = fakeDeps({
      confirmBookingByOrderId: () =>
        Promise.reject(new ConvexError("Invalid payment mutation secret")),
    });
    await expect(processCashfreeWebhook(text, refused.deps)).rejects.toBeInstanceOf(
      CashfreeWebhookConfigurationError
    );
    const down = fakeDeps({
      confirmBookingByOrderId: () => Promise.reject(new Error("Convex unavailable")),
    });
    await expect(processCashfreeWebhook(text, down.deps)).rejects.toThrow("Convex unavailable");
  });
});
