import { describe, expect, test } from "bun:test";
import {
  executeCashfreeNewOrderOrchestration,
  prepareCashfreeNewOrderBoundary,
} from "./majorCapabilityPreparation";

type NewOrderInput = Parameters<typeof prepareCashfreeNewOrderBoundary>[0];

const input: NewOrderInput = {
  checkout: {
    totalAmount: 125_050,
    trip: { id: "trip-1", name: "Kailash" },
    user: {
      email: "traveller@example.invalid",
      id: "user-1",
      name: "Test Traveller",
      phoneNumber: " 9999999999 ",
    },
  },
  currency: "INR",
  orderId: "cit_bk_0123456789abcdef",
  travelers: 2,
};
const withUser = (user: Partial<NewOrderInput["checkout"]["user"]>): NewOrderInput => ({
  ...input,
  checkout: { ...input.checkout, user: { ...input.checkout.user, ...user } },
});
const withAmount = (totalAmount: number): NewOrderInput => ({
  ...input,
  checkout: { ...input.checkout, totalAmount },
});

describe("Cashfree new-order boundary", () => {
  test("hands the provider the exact paise, our order id and the customer", () => {
    expect(prepareCashfreeNewOrderBoundary(input)).toEqual({
      amountMinor: 125_050,
      currency: "INR",
      customer: {
        email: "traveller@example.invalid",
        id: "user-1",
        name: "Test Traveller",
        phone: "9999999999",
      },
      orderId: "cit_bk_0123456789abcdef",
      tags: { travelers: "2", tripId: "trip-1", tripName: "Kailash" },
    });
  });

  test.each([
    ["an amount below one rupee", withAmount(99)],
    ["a fraction of a paisa", withAmount(125_050.5)],
    ["an amount that is not a number", withAmount(Number.NaN)],
    ["a currency we do not sell in", { ...input, currency: "EUR" }],
    ["an order id without our prefix", { ...input, orderId: "order_0123456789" }],
    ["an order id over 45 characters", { ...input, orderId: `cit_bk_${"a".repeat(39)}` }],
    ["no travelers", { ...input, travelers: 0 }],
    ["no phone number", withUser({ phoneNumber: null })],
    ["a blank phone number", withUser({ phoneNumber: "  " })],
    ["no email", withUser({ email: "" })],
  ])("refuses %s before any provider call", async (_label, invalid) => {
    const calls: string[] = [];
    await expect(
      executeCashfreeNewOrderOrchestration(invalid, {
        createPendingBooking: () => Promise.resolve(calls.push("booking")),
        createProviderOrder: () => Promise.resolve(calls.push("provider")),
      })
    ).rejects.toThrow("CASHFREE_NEW_ORDER_BOUNDARY_INVALID");
    expect(calls).toEqual([]);
  });
});
