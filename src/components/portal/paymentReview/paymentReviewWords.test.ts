import { expect, test } from "bun:test";
import type { Id } from "@convex/_generated/dataModel";
import {
  dayAndTime,
  dayOf,
  emptyWords,
  KIND_NAMES,
  money,
  type PaymentRow,
  paymentWords,
  shownPayments,
  stateWords,
} from "./paymentReviewWords";

const row = (over: Partial<PaymentRow>): PaymentRow => ({
  amountMinor: 5000,
  canCheck: true,
  checked: null,
  currency: "INR",
  expectedMinor: 6000,
  id: "one",
  invoiceId: null,
  kind: "unknown_payment",
  paymentId: "cf-1",
  refundedMinor: 0,
  since: 1,
  subject: null,
  ...over,
});
const LOOSE_END = /undefined|null|\u2014/u;
// SAFETY: these are the keys of a table that must name every kind.
const KINDS = Object.keys(KIND_NAMES) as PaymentRow["kind"][];

test("every kind says what happened, with its amount, and what to do", () => {
  for (const kind of KINDS) {
    const { advice, what } = paymentWords(row({ kind }));
    expect(what).toContain("INR 50");
    expect(advice.length).toBeGreaterThan(20);
    expect(what + advice).not.toMatch(LOOSE_END);
  }
});

test("a payment not in rupees says what is left of it, and to look at Received before adding it", () => {
  const paid = { currency: "USD", kind: "other_currency", subject: "INV-7" } as const;
  expect(paymentWords(row(paid))).toEqual({
    advice:
      "If Received on INV-7 already includes it, mark this as checked. If not, refund it in Cashfree, or add its value in rupees to Received and mark this as checked.",
    what: "USD 50 came in on a payment link of INV-7. Only rupees are added automatically, so this was not.",
  });
  const part = paymentWords(row({ ...paid, refundedMinor: 2000 }));
  expect(part.what).toContain("INV-7, and USD 20 was refunded.");
  // Received can hold the whole payment too, so nothing tells them to add more to it.
  expect(part.advice).toBe(
    "If Received on INV-7 includes this payment, make sure it counts only the USD 30 left, then mark this as checked. If not, refund the rest in Cashfree, or add its value in rupees to Received and mark this as checked."
  );
});

test("an amount shows its paise only when it has some", () => {
  expect([money(12_500_000, "INR"), money(1_249_990, "INR"), money(9900, "USD")]).toEqual([
    "INR 1,25,000",
    "INR 12,499.90",
    "USD 99",
  ]);
});

test("the list holds what waits until the filter asks for the checked ones", () => {
  // SAFETY: only shown words are tested, and no database is asked for this id.
  const checkId = "check" as Id<"paymentReviewChecks">;
  const checked = row({ checked: { at: 1, by: "Asha", checkId, reason: "Done" }, id: "two" });
  const rows = [row({ subject: "INV-7" }), checked];
  const ids = (filters: { kind: string; status: string }, search = "") =>
    shownPayments(rows, filters, search).map(({ id }) => id);
  expect(ids({ kind: "", status: "" })).toEqual(["one"]);
  expect(ids({ kind: "", status: "checked" })).toEqual(["two"]);
  expect(ids({ kind: "invoice_gone", status: "" })).toEqual([]);
  expect(ids({ kind: "", status: "" }, " inv-7 ")).toEqual(["one"]);
  expect(ids({ kind: "", status: "" }, "CF-1")).toEqual(["one"]);
});

test("all is well only after everything was looked at, and only as far as this person sees", () => {
  const all = { checked: false, marked: 0, unclear: false, wholeCompany: true };
  for (const state of ["failed", "looking", "stopped"] as const) {
    expect(emptyWords(state, all)).not.toContain("matches");
    expect(stateWords(state)).toContain("not complete");
  }
  expect(stateWords("done")).toBeNull();
  expect(emptyWords("done", all)).toBe("Every payment on record matches.");
  expect(emptyWords("done", { ...all, wholeCompany: false })).toContain(
    "on the invoices you can open"
  );
  expect(emptyWords("done", { ...all, checked: true })).toBe("Nothing is marked as checked.");
});

test("a date is the day in India, as on Payment links", () => {
  expect(dayAndTime(Date.parse("2026-12-30T20:00:00Z"))).toContain("31/12/2026");
});

test("payments that somebody marked do not match, so an empty list says how many there are", () => {
  const words = (marked: number, wholeCompany = true) =>
    emptyWords("done", { checked: false, marked, unclear: false, wholeCompany });
  expect(words(3)).toBe("Nothing left to check. 3 are marked as checked.");
  expect(words(1)).toBe("Nothing left to check. 1 is marked as checked.");
  expect(words(2, false)).toBe(
    "Nothing left to check on the invoices you can open. 2 are marked as checked."
  );
});

test("who is not shown a payment that could not be worked out does not read that all is well", () => {
  const words = emptyWords("done", {
    checked: false,
    marked: 0,
    unclear: true,
    wholeCompany: false,
  });
  expect(words).toContain("could not be worked out");
  expect(words).not.toContain("matches");
});

test("a payment without a booking is found by its order, and says whether a booking exists", () => {
  const lost = row({ kind: "booking_not_saved", orderId: "cit_bk_1", paymentId: "cf-9" });
  expect(shownPayments([lost], { kind: "", status: "" }, "CIT_BK_1")).toEqual([lost]);
  expect(paymentWords(lost).what).toBe(
    "INR 50 came in for a website order, and no booking was found for it."
  );
  expect(paymentWords(row({ kind: "booking_without_payment" })).what).toContain(
    "does not show this payment"
  );
});

test("a record without a time has no made-up day", () => {
  expect([dayOf(0), dayAndTime(0)]).toEqual(["Unknown", "Unknown"]);
});
