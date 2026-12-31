import { describe, expect, test } from "bun:test";
import { accountHref, accountPaymentsHref, readAccountAddress } from "./accountAddress";
import { tripKeyFor, withTripKeys } from "./tripKey.server";

const BOOKING_ID = "k57abcdefghijklmnopqrstuvwxyz123";

describe("Account addresses", () => {
  test("Each tab and trip reads back from its own address", () => {
    const tripKey = tripKeyFor(BOOKING_ID);
    for (const tab of ["journeys", "profile", "settings"]) {
      const { search } = new URL(accountHref({ tab }), "https://site.test");
      expect(readAccountAddress(search)).toEqual({ hasTrip: false, tab, tripKey: null });
    }
    const { search } = new URL(accountHref({ tripKey }), "https://site.test");
    expect(readAccountAddress(search)).toEqual({ hasTrip: true, tab: "journeys", tripKey });
  });

  test("Falls back to the list for an unknown tab, and knows a broken trip link", () => {
    expect(readAccountAddress("?tab=admin").tab).toBe("journeys");
    expect(readAccountAddress(`?trip=${BOOKING_ID}`)).toEqual({
      hasTrip: true,
      tab: "journeys",
      tripKey: null,
    });
    expect(readAccountAddress("?tab=settings&trip=x").tab).toBe("settings");
  });

  test("The payments of a trip go by the trip's own key, and come back by the payment", () => {
    const tripKey = tripKeyFor(BOOKING_ID);
    expect(accountPaymentsHref({ tripKey })).toBe(`/account/payments?trip=${tripKey}`);
    expect(accountPaymentsHref({ paymentId: "a b", tripKey })).toBe(
      "/account/payments?payment=a%20b"
    );
    expect(accountPaymentsHref()).toBe("/account/payments");
  });

  test("A trip's address never holds its booking id, and stays the same", () => {
    const { summaries } = withTripKeys({ summaries: [{ booking: { id: BOOKING_ID } }] });
    const href = accountHref({ tripKey: summaries[0].tripKey });
    expect(href).not.toContain(BOOKING_ID);
    expect(summaries[0].tripKey).toBe(tripKeyFor(BOOKING_ID));
    expect(tripKeyFor("another")).not.toBe(tripKeyFor(BOOKING_ID));
    expect(withTripKeys([]).summaries).toEqual([]);
  });
});
