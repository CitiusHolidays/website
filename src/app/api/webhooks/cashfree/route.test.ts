import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createHmac } from "node:crypto";
import { ConvexError } from "convex/values";
import type { CashfreeWebhookDeps } from "@/lib/cashfree/webhook";
import { handleCashfreeWebhook } from "./route";

const SETTINGS = {
  CASHFREE_CLIENT_ID: "fake-client-id",
  CASHFREE_CLIENT_SECRET: "fake-client-secret",
  CASHFREE_ENVIRONMENT: "sandbox",
};
const TIMESTAMP = "1746427759733";
const JSON_BODY = "application/json";

const captured = JSON.stringify({
  data: {
    customer_details: { customer_phone: "9999900001" },
    order: { order_amount: 250, order_currency: "INR", order_id: "cit_bk_0123456789abcdef" },
    payment: { cf_payment_id: 5_114_912_345, payment_amount: 250, payment_status: "SUCCESS" },
  },
  event_time: "2026-12-26T10:00:00+05:30",
  type: "PAYMENT_SUCCESS_WEBHOOK",
});

const original = Object.fromEntries(Object.keys(SETTINGS).map((name) => [name, process.env[name]]));
let logs: string[] = [];
let spies: ReturnType<typeof spyOn>[] = [];

beforeEach(() => {
  Object.assign(process.env, SETTINGS);
  logs = [];
  const keep = (message: string) => {
    logs.push(String(message));
  };
  spies = [
    spyOn(console, "error").mockImplementation(keep),
    spyOn(console, "log").mockImplementation(keep),
  ];
});

afterEach(() => {
  for (const spy of spies) {
    spy.mockRestore();
  }
  for (const [name, value] of Object.entries(original)) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
});

function sign(text: string, separator = "") {
  return createHmac("sha256", SETTINGS.CASHFREE_CLIENT_SECRET)
    .update(`${TIMESTAMP}${separator}${text}`)
    .digest("base64");
}

function delivery(text: string, signature: string | null = sign(text), contentType = JSON_BODY) {
  const headers = new Headers({ "content-type": contentType, "x-webhook-timestamp": TIMESTAMP });
  if (signature !== null) {
    headers.set("x-webhook-signature", signature);
  }
  return new Request("http://localhost/api/webhooks/cashfree", {
    body: text,
    headers,
    method: "POST",
  });
}

function routeDeps(overrides: Partial<CashfreeWebhookDeps> = {}) {
  let calls = 0;
  const count =
    <Result>(result: Result) =>
    () => {
      calls += 1;
      return Promise.resolve(result);
    };
  const deps: CashfreeWebhookDeps = {
    confirmBookingByOrderId: count({}),
    getServerSecret: () => "fake-server-secret",
    markPaymentFailedByOrderId: count({}),
    markRefundedByPaymentId: count({}),
    recordLinkEvent: count({ outcome: "applied" as const }),
    ...overrides,
  };
  return { calls: () => calls, deps };
}

describe("Signed Cashfree webhook route", () => {
  test("applies a signed event, and the same event again, with 200", async () => {
    const { calls, deps } = routeDeps();
    const first = await handleCashfreeWebhook(delivery(captured), deps);
    const again = await handleCashfreeWebhook(delivery(captured), deps);
    expect([first.status, again.status]).toEqual([200, 200]);
    expect(await first.json()).toEqual({ action: "booking.payment", received: true });
    expect(calls()).toBe(2);
  });

  test("accepts a signature when the secret was stored with a line break after it", async () => {
    process.env.CASHFREE_CLIENT_SECRET = `${SETTINGS.CASHFREE_CLIENT_SECRET}\n`;
    const response = await handleCashfreeWebhook(delivery(captured), routeDeps().deps);
    expect(response.status).toBe(200);
  });

  test.each([
    ["no signature", captured, null],
    ["an empty signature", captured, ""],
    ["a signature over another body", captured, sign(`${captured} `)],
    ["a signature with a dot between timestamp and body", captured, sign(captured, ".")],
    ["an unsigned body that is not JSON", "{", null],
  ])("answers 401 to %s without reading the event", async (_label, text, signature) => {
    const { calls, deps } = routeDeps();
    const response = await handleCashfreeWebhook(delivery(text, signature), deps);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Invalid signature" });
    expect(calls()).toBe(0);
  });

  test.each(Object.keys(SETTINGS))("answers 503 while %s is missing", async (name) => {
    delete process.env[name];
    const { calls, deps } = routeDeps();
    const response = await handleCashfreeWebhook(delivery(captured), deps);
    expect(response.status).toBe(503);
    expect(calls()).toBe(0);
  });

  test("answers 400 to a signed body it cannot read, and says when it came as form data", async () => {
    const { calls, deps } = routeDeps();
    const broken = await handleCashfreeWebhook(delivery("{"), deps);
    expect(broken.status).toBe(400);
    const form = "type=PAYMENT_LINK_EVENT&link_id=cit_pl_1";
    const response = await handleCashfreeWebhook(
      delivery(form, sign(form), "application/x-www-form-urlencoded"),
      deps
    );
    expect(response.status).toBe(400);
    expect(calls()).toBe(0);
    expect(logs).toEqual([
      "Invalid Cashfree webhook payload: the body is not a JSON object",
      "Invalid Cashfree webhook payload: the body is not a JSON object (sent as form data; only JSON is read)",
    ]);
  });

  test("answers 500 to a failed write so Cashfree retries, without repeating the cause", async () => {
    const { deps } = routeDeps({
      confirmBookingByOrderId: () =>
        Promise.reject(new Error("failed with { serverSecret: 'fake-server-secret' }")),
    });
    const response = await handleCashfreeWebhook(delivery(captured), deps);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Webhook processing failed" });
    expect(logs).toEqual(["Cashfree webhook not applied, Cashfree will retry: Error"]);
  });

  test("answers 503 while the payment mutation secret is missing or refused", async () => {
    const missing = await handleCashfreeWebhook(
      delivery(captured),
      routeDeps({ getServerSecret: () => null }).deps
    );
    const refused = await handleCashfreeWebhook(
      delivery(captured),
      routeDeps({
        confirmBookingByOrderId: () =>
          Promise.reject(new ConvexError("Invalid payment mutation secret")),
      }).deps
    );
    expect([missing.status, refused.status]).toEqual([503, 503]);
  });

  test("acknowledges a type it does not know", async () => {
    const { calls, deps } = routeDeps({ getServerSecret: () => null });
    const text = JSON.stringify({ data: { any: 1 }, type: "PAYMENT_CHARGES_WEBHOOK" });
    const response = await handleCashfreeWebhook(delivery(text), deps);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ action: "ignored", received: true });
    expect(calls()).toBe(0);
  });

  test("a failed link write after an unknown booking refund is retried and reaches the links", async () => {
    const refund = JSON.stringify({
      data: {
        refund: {
          cf_payment_id: 5_114_912_345,
          cf_refund_id: 11_325_632,
          refund_amount: 55,
          refund_status: "SUCCESS",
        },
      },
      type: "REFUND_STATUS_WEBHOOK",
    });
    const sent: unknown[] = [];
    const { deps } = routeDeps({
      markRefundedByPaymentId: () =>
        Promise.resolve({ message: "Booking not found for this payment event" }),
      recordLinkEvent: ({ event }) => {
        sent.push(event);
        return sent.length === 1
          ? Promise.reject(new Error("Convex unavailable"))
          : Promise.resolve({ outcome: "applied" });
      },
    });
    expect((await handleCashfreeWebhook(delivery(refund), deps)).status).toBe(500);
    expect((await handleCashfreeWebhook(delivery(refund), deps)).status).toBe(200);
    expect(sent[1]).toEqual(sent[0]);
  });
});
