import { describe, expect, test } from "bun:test";
import { isBookingOrderId } from "../../../convex/lib/bookingProviderIds";
import type { JsonValue } from "../jsonValue";
import { newBookingOrderId, readBookingOrderId } from "./bookingOrderId";
import { type BookingOrderInput, createBookingOrder, fetchCapturedPayments } from "./bookingOrders";
import type { CashfreeConfig } from "./client";

const config: CashfreeConfig = {
  clientId: "fake-client-id",
  clientSecret: "fake-client-secret",
  environment: "sandbox",
};
const CASHFREE_ORDER_ID = /^[A-Za-z0-9_-]{3,45}$/;
const ORDER = "cit_bk_0123456789abcdef";

const input: BookingOrderInput = {
  amountMinor: 12_500_050,
  currency: "INR",
  customer: {
    email: "aria.sen@example.invalid",
    id: "account_0123456789abcdef0123456789abcdef",
    name: "Aria Sen",
    phone: "+919999900001",
  },
  orderId: ORDER,
  tags: { travelers: "2", tripName: "Fixture Yatra" },
};

/** Answers each path with a fixed reply and keeps what was sent. */
function provider(replies: Record<string, JsonValue>) {
  const bodies: JsonValue[] = [];
  const fetchImpl = Object.assign(
    (url: RequestInfo | URL, init: RequestInit = {}) => {
      if (init.body) {
        bodies.push(JSON.parse(String(init.body)));
      }
      const path = String(url).replace("https://sandbox.cashfree.com/pg", "");
      return Promise.resolve(Response.json(replies[path]));
    },
    { preconnect: () => undefined }
  );
  return { bodies, options: { config, fetchImpl } };
}

const createdOrder = {
  cf_order_id: "2149460581",
  order_amount: 125_000.5,
  order_currency: "INR",
  order_id: ORDER,
  order_status: "ACTIVE",
  payment_session_id: "session_fake",
};

const successfulPayment = {
  cf_payment_id: "5114912345",
  is_captured: true,
  order_amount: 125_000.5,
  order_currency: "INR",
  order_id: ORDER,
  payment_amount: 125_120.75,
  payment_currency: "INR",
  payment_status: "SUCCESS",
};

describe("booking order ids", () => {
  test("are new each time and recognised in both directions", () => {
    const ids = Array.from({ length: 50 }, newBookingOrderId);
    expect(new Set(ids).size).toBe(50);
    for (const id of ids) {
      expect(id).toMatch(CASHFREE_ORDER_ID);
      expect(isBookingOrderId(id)).toBe(true);
      expect(readBookingOrderId(id)).toBe(id);
    }
    expect(isBookingOrderId("CFPay_U1mgll3c0e9g_ehdcjjbtckf")).toBe(false);
    expect(readBookingOrderId("cit_bk_../payments")).toBeNull();
  });
});

describe("createBookingOrder", () => {
  test("asks for exactly the booking's amount in rupees", async () => {
    const { bodies, options } = provider({ "/orders": createdOrder });
    expect(await createBookingOrder(input, options)).toEqual({
      amountMinor: 12_500_050,
      currency: "INR",
      orderId: ORDER,
      paymentSessionId: "session_fake",
    });
    expect(bodies).toEqual([
      {
        customer_details: {
          customer_email: "aria.sen@example.invalid",
          customer_id: "account0123456789abcdef0123456789abcdef",
          customer_name: "Aria Sen",
          customer_phone: "+919999900001",
        },
        order_amount: 125_000.5,
        order_currency: "INR",
        order_id: ORDER,
        order_tags: { travelers: "2", tripName: "Fixture Yatra" },
      },
    ]);
  });

  test("leaves out a name Cashfree would refuse", async () => {
    const { bodies, options } = provider({ "/orders": createdOrder });
    const customer = { ...input.customer, email: " ", name: "Bo" };
    await createBookingOrder({ ...input, customer }, options);
    expect(bodies[0]).toMatchObject({ customer_details: { customer_phone: "+919999900001" } });
    expect(JSON.stringify(bodies[0])).not.toContain("customer_name");
    expect(JSON.stringify(bodies[0])).not.toContain("customer_email");
  });

  test.each([
    { order_amount: 125_000.05 },
    { order_currency: "USD" },
    { order_id: "cit_bk_someoneelse" },
    { payment_session_id: "" },
    { payment_session_id: null },
  ])("refuses an answer with %p", async (difference) => {
    const { options } = provider({ "/orders": { ...createdOrder, ...difference } });
    await expect(createBookingOrder(input, options)).rejects.toThrow("does not match the request");
  });
});

describe("fetchCapturedPayments", () => {
  const lookup = (payments: JsonValue, order: JsonValue = createdOrder, refunds: JsonValue = []) =>
    fetchCapturedPayments(
      ORDER,
      provider({
        [`/orders/${ORDER}`]: order,
        [`/orders/${ORDER}/payments`]: payments,
        [`/orders/${ORDER}/refunds`]: refunds,
      }).options
    );
  const refund = {
    cf_payment_id: "5114912345",
    cf_refund_id: "11325632",
    order_id: ORDER,
    refund_amount: 100.25,
    refund_currency: "INR",
    refund_status: "SUCCESS",
    refund_type: "MERCHANT_INITIATED",
  };

  test("returns only payments that went through, for the order's own amount", async () => {
    expect(
      await lookup([
        { ...successfulPayment, cf_payment_id: "1", payment_status: "FAILED" },
        { ...successfulPayment, cf_payment_id: "2", payment_status: "PENDING" },
        { ...successfulPayment, cf_payment_id: "3", is_captured: false },
        { ...successfulPayment, cf_payment_id: "4", is_captured: undefined },
        successfulPayment,
      ])
    ).toEqual([
      {
        amountMinor: 12_500_050,
        currency: "INR",
        paymentId: "5114912345",
        refundedMinor: 0,
        refundPendingMinor: 0,
      },
    ]);
  });

  test("adds up what went back and what is on its way apart, without refunds given up on", async () => {
    const refunds = [
      refund,
      ...["PENDING", "PENDING_APPROVAL", "ONHOLD", "SOMETHING_NEW"].map((refund_status) => ({
        ...refund,
        refund_status,
      })),
      { ...refund, refund_status: "CANCELLED" },
      { ...refund, refund_status: "REJECTED" },
      { ...refund, cf_payment_id: "9" },
    ];
    const second = { ...successfulPayment, cf_payment_id: "2" };
    const found = await lookup([successfulPayment, second], createdOrder, refunds);
    expect(found).toMatchObject([
      { refundedMinor: 10_025, refundPendingMinor: 4 * 10_025 },
      { refundedMinor: 0, refundPendingMinor: 0 },
    ]);
  });

  test("does not ask for refunds while nothing was paid", async () => {
    // Without a list of refunds, asking would fail.
    expect(await lookup([], createdOrder, { code: "not_a_list" })).toEqual([]);
  });

  test.each<[string, JsonValue]>([
    ["is no list", { refunds: [] }],
    ["names no payment", [{ ...refund, cf_payment_id: null }]],
    ["has no amount", [{ ...refund, refund_amount: null }]],
    ["belongs to another order", [{ ...refund, order_id: "cit_bk_someoneelse" }]],
  ])("confirms nothing when the refund answer %s", async (_label, refunds) => {
    await expect(lookup([successfulPayment], createdOrder, refunds)).rejects.toThrow(
      "does not match the request"
    );
  });

  test.each([
    { order_amount: 1 },
    { order_currency: "USD" },
    { order_id: "cit_bk_someoneelse" },
    { cf_payment_id: null },
  ])("trusts nothing when a successful payment says %p", async (difference) => {
    await expect(lookup([{ ...successfulPayment, ...difference }])).rejects.toThrow(
      "does not match the request"
    );
  });

  test("trusts nothing from an answer for another order or without a list", async () => {
    await expect(lookup([], { ...createdOrder, order_id: "other" })).rejects.toThrow();
    await expect(lookup({ payments: [] })).rejects.toThrow();
  });
});
