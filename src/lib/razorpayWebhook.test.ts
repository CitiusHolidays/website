import { describe, expect, spyOn, test } from "bun:test";
import {
  mapRazorpayWebhookProcessingError,
  parseRazorpayWebhookPayload,
  processRazorpayWebhookEvent,
  RazorpayWebhookConfigurationError,
  RazorpayWebhookMutationError,
  RazorpayWebhookPayloadError,
} from "./razorpayWebhook";

describe("ProcessRazorpayWebhookEvent", () => {
  test("Confirms captured payments with the configured server secret", async () => {
    const calls: unknown[] = [];

    const result = await processRazorpayWebhookEvent(
      {
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              amount: 25_000,
              currency: "INR",
              id: "pay_1",
              order_id: "order_1",
            },
          },
        },
      },
      {
        confirmBookingByOrderId: (args) => {
          calls.push(args);
          return Promise.resolve({ booking: { id: "booking_1" }, success: true });
        },
        getServerSecret: () => "server-secret",
        markPaymentFailedByOrderId: () => Promise.resolve({ id: "booking_1" }),
        markRefundedByPaymentId: () => Promise.resolve({}),
        recordPaymentAuthorized: () => Promise.resolve({}),
      }
    );

    expect(result).toEqual({ action: "payment.captured", received: true });
    expect(calls).toEqual([
      {
        orderId: "order_1",
        paidAmount: 25_000,
        paidCurrency: "INR",
        paymentId: "pay_1",
        providerEventId: "razorpay:payment.captured:pay_1",
        reason: "Razorpay payment.captured webhook",
        serverSecret: "server-secret",
      },
    ]);
  });

  test("Acknowledges a capture that does not match the booking without confirming it", async () => {
    const calls: unknown[] = [];
    const result = await processRazorpayWebhookEvent(
      {
        event: "payment.captured",
        payload: {
          payment: { entity: { amount: 100, currency: "INR", id: "pay_1", order_id: "order_1" } },
        },
      },
      {
        confirmBookingByOrderId: (args) => {
          calls.push(args);
          return Promise.resolve({ ignored: true, paymentMismatch: true, success: false });
        },
        getServerSecret: () => "server-secret",
        markPaymentFailedByOrderId: () => Promise.resolve({ id: "booking_1" }),
        markRefundedByPaymentId: () => Promise.resolve({}),
        recordPaymentAuthorized: () => Promise.resolve({}),
      }
    );

    expect(result).toEqual({ action: "payment.amount_mismatch", received: true });
    expect(calls).toEqual([
      expect.objectContaining({ paidAmount: 100, paidCurrency: "INR", paymentId: "pay_1" }),
    ]);
  });

  for (const [label, outcome, action] of [
    ["is held for staff", { paymentHold: "seats_unavailable", success: false }, "payment.held"],
    ["was already refunded", { paymentRefunded: true, success: false }, "payment.already_refunded"],
  ] as const) {
    test(`Acknowledges a recorded capture that ${label}, so Razorpay stops retrying`, async () => {
      const result = await processRazorpayWebhookEvent(
        {
          event: "payment.captured",
          payload: {
            payment: {
              entity: { amount: 25_000, currency: "INR", id: "pay_1", order_id: "order_1" },
            },
          },
        },
        {
          confirmBookingByOrderId: () => Promise.resolve(outcome),
          getServerSecret: () => "server-secret",
          markPaymentFailedByOrderId: () => Promise.resolve({}),
          markRefundedByPaymentId: () => Promise.resolve({}),
          recordPaymentAuthorized: () => Promise.resolve({}),
        }
      );
      expect(result).toEqual({ action, received: true });
    });
  }

  for (const [event, payload, line] of [
    [
      "payment.captured",
      {
        payment: {
          entity: {
            amount: 25_000,
            currency: "INR",
            email: "aria.sen@example.invalid",
            id: "pay_1",
            order_id: "order_1",
          },
        },
      },
      "Razorpay payment.captured matched no booking: pay_1 order_1",
    ],
    [
      "payment.authorized",
      { payment: { entity: { id: "pay_1", order_id: "order_1" } } },
      "Razorpay payment.authorized matched no booking: pay_1 order_1",
    ],
    [
      "payment.failed",
      { payment: { entity: { id: "pay_1", order_id: "order_1" } } },
      "Razorpay payment.failed matched no booking: pay_1 order_1",
    ],
    [
      "refund.created",
      { refund: { entity: { amount: 25_000, id: "rfnd_1", payment_id: "pay_1" } } },
      "Razorpay refund.created matched no booking: pay_1 rfnd_1",
    ],
  ] as const) {
    test(`Logs a ${event} that matches no booking, with provider ids only`, async () => {
      const logged: unknown[][] = [];
      const log = spyOn(console, "error").mockImplementation((...parts) => {
        logged.push(parts);
      });
      const unmatched = () =>
        Promise.resolve({
          message: "Booking not found for this payment event",
          success: false,
        });
      try {
        const result = await processRazorpayWebhookEvent(
          parseRazorpayWebhookPayload({ event, payload }),
          {
            confirmBookingByOrderId: unmatched,
            getServerSecret: () => "server-secret",
            markPaymentFailedByOrderId: unmatched,
            markRefundedByPaymentId: unmatched,
            recordPaymentAuthorized: unmatched,
          }
        );
        // Acknowledged: a payment that is not a booking would otherwise be retried for a day.
        expect(result).toEqual({ action: event, received: true });
        expect(logged).toEqual([[line]]);
      } finally {
        log.mockRestore();
      }
    });
  }

  for (const [label, paymentId, orderId] of [
    ["names the order Razorpay sends with it", "pay_1", "order_1"],
    ["ignores an order that belongs to another payment", "pay_other", undefined],
  ] as const) {
    test(`A refund ${label}`, async () => {
      const calls: Array<{ orderId?: string }> = [];
      await processRazorpayWebhookEvent(
        parseRazorpayWebhookPayload({
          event: "refund.created",
          payload: {
            payment: { entity: { amount: 25_000, id: paymentId, order_id: "order_1" } },
            refund: { entity: { amount: 25_000, id: "rfnd_1", payment_id: "pay_1" } },
          },
        }),
        {
          confirmBookingByOrderId: () => Promise.resolve({}),
          getServerSecret: () => "server-secret",
          markPaymentFailedByOrderId: () => Promise.resolve({}),
          markRefundedByPaymentId: (args) => {
            calls.push(args);
            return Promise.resolve({});
          },
          recordPaymentAuthorized: () => Promise.resolve({}),
        }
      );
      expect(calls.map((call) => call.orderId)).toEqual([orderId]);
    });
  }

  test("Rejects a capture without a paid amount or currency instead of confirming it", async () => {
    let called = false;
    const deps = {
      confirmBookingByOrderId: () => {
        called = true;
        return Promise.resolve({ success: true });
      },
      getServerSecret: () => "server-secret",
      markPaymentFailedByOrderId: () => Promise.resolve({ id: "booking_1" }),
      markRefundedByPaymentId: () => Promise.resolve({}),
      recordPaymentAuthorized: () => Promise.resolve({}),
    };
    const captured = (entity: Record<string, number | string>) => ({
      event: "payment.captured",
      payload: { payment: { entity: { id: "pay_1", order_id: "order_1", ...entity } } },
    });

    await expect(processRazorpayWebhookEvent(captured({ currency: "INR" }), deps)).rejects.toThrow(
      "payment.captured requires payment.entity.amount"
    );
    await expect(
      processRazorpayWebhookEvent(captured({ amount: 12.5, currency: "INR" }), deps)
    ).rejects.toThrow("payment.captured requires payment.entity.amount");
    await expect(
      processRazorpayWebhookEvent(captured({ amount: 25_000 }), deps)
    ).rejects.toBeInstanceOf(RazorpayWebhookPayloadError);
    expect(called).toBe(false);
  });

  test("Fails closed when the server secret is missing", async () => {
    let called = false;

    await expect(
      processRazorpayWebhookEvent(
        {
          event: "payment.failed",
          payload: {
            payment: {
              entity: {
                id: "pay_1",
                order_id: "order_1",
              },
            },
          },
        },
        {
          confirmBookingByOrderId: () => Promise.resolve({ success: true }),
          getServerSecret: () => null,
          markPaymentFailedByOrderId: () => {
            called = true;
            return Promise.resolve({ id: "booking_1" });
          },
          markRefundedByPaymentId: () => Promise.resolve({}),
          recordPaymentAuthorized: () => Promise.resolve({}),
        }
      )
    ).rejects.toBeInstanceOf(RazorpayWebhookConfigurationError);

    expect(called).toBe(false);
  });

  test("Acknowledges unknown provider events without calling payment mutations or reading secrets", async () => {
    let called = false;
    let secretReads = 0;

    const result = await processRazorpayWebhookEvent(
      { event: "subscription.charged", payload: {} },
      {
        confirmBookingByOrderId: () => {
          called = true;
          return Promise.resolve({ success: true });
        },
        getServerSecret: () => {
          secretReads += 1;
          return null;
        },
        markPaymentFailedByOrderId: () => Promise.resolve({ id: "booking_1" }),
        markRefundedByPaymentId: () => Promise.resolve({}),
        recordPaymentAuthorized: () => Promise.resolve({}),
      }
    );

    expect(result).toEqual({ action: "ignored", event: "subscription.charged", received: true });
    expect(called).toBe(false);
    expect(secretReads).toBe(0);
  });

  test("Rejects incomplete provider payloads without attempting a mutation", async () => {
    let called = false;

    await expect(
      processRazorpayWebhookEvent(
        { event: "payment.captured", payload: { payment: { entity: { id: "pay_1" } } } },
        {
          confirmBookingByOrderId: () => {
            called = true;
            return Promise.resolve({ success: true });
          },
          getServerSecret: () => "server-secret",
          markPaymentFailedByOrderId: () => Promise.resolve({ id: "booking_1" }),
          markRefundedByPaymentId: () => Promise.resolve({}),
          recordPaymentAuthorized: () => Promise.resolve({}),
        }
      )
    ).rejects.toThrow("payment.captured requires payment.entity.order_id");

    expect(called).toBe(false);
  });

  test("Rejects a missing event name before inspecting provider entities", async () => {
    await expect(
      processRazorpayWebhookEvent(
        { payload: {} },
        {
          confirmBookingByOrderId: () => Promise.resolve({ success: true }),
          getServerSecret: () => "server-secret",
          markPaymentFailedByOrderId: () => Promise.resolve({ id: "booking_1" }),
          markRefundedByPaymentId: () => Promise.resolve({}),
          recordPaymentAuthorized: () => Promise.resolve({}),
        }
      )
    ).rejects.toThrow("event is required");
  });

  test("Rejects a null webhook body as an invalid provider payload", async () => {
    await expect(
      processRazorpayWebhookEvent(null, {
        confirmBookingByOrderId: () => Promise.resolve({ success: true }),
        getServerSecret: () => "server-secret",
        markPaymentFailedByOrderId: () => Promise.resolve({ id: "booking_1" }),
        markRefundedByPaymentId: () => Promise.resolve({}),
        recordPaymentAuthorized: () => Promise.resolve({}),
      })
    ).rejects.toThrow("event is required");
  });
});

describe("ParseRazorpayWebhookPayload", () => {
  test("Keeps only the string identities the handlers read", () => {
    expect(
      parseRazorpayWebhookPayload({
        event: "refund.created",
        payload: {
          payment: { entity: { id: 42, order_id: "order_1" } },
          refund: { entity: { amount: 500, id: "rfnd_1", payment_id: ["pay_1"] } },
        },
      })
    ).toEqual({
      event: "refund.created",
      payload: {
        payment: {
          entity: {
            amount: undefined,
            currency: undefined,
            error_description: undefined,
            id: undefined,
            order_id: "order_1",
          },
        },
        refund: { entity: { amount: 500, id: "rfnd_1", payment_id: undefined } },
      },
    });
  });

  test("Turns non-object bodies and containers into absent fields", () => {
    expect(parseRazorpayWebhookPayload(null)).toEqual({});
    expect(parseRazorpayWebhookPayload(["payment.captured"])).toEqual({});
    expect(parseRazorpayWebhookPayload({ event: "payment.captured", payload: "x" })).toEqual({
      event: "payment.captured",
      payload: { payment: { entity: undefined }, refund: { entity: undefined } },
    });
  });

  test("Rejects a signed null body as an invalid payload instead of a property-access crash", async () => {
    await expect(
      processRazorpayWebhookEvent(parseRazorpayWebhookPayload(null), {
        confirmBookingByOrderId: () => Promise.resolve({ success: true }),
        getServerSecret: () => "server-secret",
        markPaymentFailedByOrderId: () => Promise.resolve({ id: "booking_1" }),
        markRefundedByPaymentId: () => Promise.resolve({}),
        recordPaymentAuthorized: () => Promise.resolve({}),
      })
    ).rejects.toBeInstanceOf(RazorpayWebhookPayloadError);
  });
});

describe("MapRazorpayWebhookProcessingError", () => {
  test("Returns 400 for malformed JSON after signature verification", () => {
    const result = mapRazorpayWebhookProcessingError(new SyntaxError("Unexpected token"));

    expect(result).toEqual({
      body: { error: "Invalid webhook payload" },
      status: 400,
    });
  });

  test("Returns retryable 500 for unhandled processing failures", () => {
    const result = mapRazorpayWebhookProcessingError(new Error("Convex unavailable"));

    expect(result).toEqual({
      body: { error: "Webhook processing failed" },
      status: 500,
    });
  });

  test("Maps missing webhook configuration to a non-success response", () => {
    const result = mapRazorpayWebhookProcessingError(new RazorpayWebhookConfigurationError());

    expect(result).toEqual({
      body: { error: "Webhook not configured" },
      status: 500,
    });
  });

  test("Maps malformed supported provider payloads to a non-success response", () => {
    const result = mapRazorpayWebhookProcessingError(
      new RazorpayWebhookPayloadError(
        "Invalid Razorpay webhook payload: payment.captured requires payment.entity.id"
      )
    );

    expect(result).toEqual({
      body: {
        error: "Invalid Razorpay webhook payload: payment.captured requires payment.entity.id",
      },
      status: 400,
    });
  });

  test("Maps a structured Convex payment-secret rejection to a configuration response", async () => {
    const payload = {
      event: "payment.captured",
      payload: {
        payment: { entity: { amount: 25_000, currency: "INR", id: "pay_1", order_id: "order_1" } },
      },
    };
    const promise = processRazorpayWebhookEvent(payload, {
      confirmBookingByOrderId: () => Promise.reject({ data: "Invalid payment mutation secret" }),
      getServerSecret: () => "configured-but-mismatched",
      markPaymentFailedByOrderId: () => Promise.resolve({ id: "booking_1" }),
      markRefundedByPaymentId: () => Promise.resolve({}),
      recordPaymentAuthorized: () => Promise.resolve({}),
    });

    await expect(promise).rejects.toBeInstanceOf(RazorpayWebhookConfigurationError);
    let failure: unknown;
    try {
      await promise;
    } catch (error) {
      failure = error;
    }
    const result = mapRazorpayWebhookProcessingError(failure);

    expect(result).toEqual({
      body: { error: "Webhook not configured" },
      status: 500,
    });
  });

  test("Keeps ordinary mutation transport failures distinct from configuration", () => {
    const result = mapRazorpayWebhookProcessingError(
      new RazorpayWebhookMutationError("confirm Razorpay booking", new Error("unavailable"))
    );

    expect(result).toEqual({
      body: { error: "Webhook processing failed" },
      status: 500,
    });
  });
});
