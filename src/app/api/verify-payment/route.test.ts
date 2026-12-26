import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { JsonObject, JsonValue } from "@/lib/jsonValue";

const ORDER = "cit_bk_0123456789abcdef";
const SETTINGS = {
  CASHFREE_CLIENT_ID: "fake-client-id",
  CASHFREE_CLIENT_SECRET: "fake-client-secret",
  CASHFREE_ENVIRONMENT: "sandbox",
  PAYMENT_MUTATION_SECRET: "fake-server-secret",
};

let mutations: JsonObject[] = [];
let ownBooking: { id: string; status: string } | null = null;

mock.module("@/lib/auth-server", () => ({
  fetchAuthMutation: <Mutation>(_mutation: Mutation, args: JsonObject) => {
    mutations.push(args);
    return Promise.resolve({
      booking: { confirmedAt: 1, id: "booking_1", status: "confirmed", userEmail: "a@b.invalid" },
      success: true,
    });
  },
  fetchAuthQuery: () => Promise.resolve(ownBooking),
}));

const { POST } = await import("./route");

const original = Object.fromEntries(Object.keys(SETTINGS).map((name) => [name, process.env[name]]));
let fetchSpy: ReturnType<typeof spyOn>;

beforeEach(() => {
  mutations = [];
  ownBooking = { id: "booking_1", status: "pending" };
  Object.assign(process.env, SETTINGS);
  const replies = new Map<string, JsonValue>([
    [`/pg/orders/${ORDER}`, { order_amount: 250, order_currency: "INR", order_id: ORDER }],
    [
      `/pg/orders/${ORDER}/payments`,
      [
        {
          cf_payment_id: "5114912345",
          is_captured: true,
          order_amount: 250,
          order_currency: "INR",
          order_id: ORDER,
          payment_status: "SUCCESS",
        },
      ],
    ],
  ]);
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (url: RequestInfo | URL) =>
        Promise.resolve(Response.json(replies.get(new URL(String(url)).pathname))),
      { preconnect: () => undefined }
    )
  );
});

afterEach(() => {
  fetchSpy.mockRestore();
  for (const [name, value] of Object.entries(original)) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
});

function post(headers: Record<string, string> = {}) {
  return POST(
    new Request("http://localhost/api/verify-payment", {
      body: JSON.stringify({ amount: 1, orderId: ORDER }),
      headers: { "Content-Type": "application/json", ...headers },
      method: "POST",
    })
  );
}

describe("Verify-payment route", () => {
  test("refuses a cross-site browser request before verifying or confirming", async () => {
    const response = await post({ "Content-Type": "text/plain", "Sec-Fetch-Site": "cross-site" });
    expect(response.status).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mutations).toEqual([]);
  });

  test("confirms with what Cashfree says was paid and returns only the booking's state", async () => {
    const response = await post();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      booking: { confirmedAt: 1, id: "booking_1", status: "confirmed" },
      message: "Payment verified and booking confirmed",
      success: true,
    });
    expect(mutations).toEqual([
      expect.objectContaining({
        orderId: ORDER,
        paidAmount: 25_000,
        paidCurrency: "INR",
        paymentId: "5114912345",
        serverSecret: "fake-server-secret",
      }),
    ]);
  });

  test("does not ask Cashfree about an order that is not the customer's", async () => {
    ownBooking = null;
    const response = await post();
    expect(response.status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mutations).toEqual([]);
  });
});
