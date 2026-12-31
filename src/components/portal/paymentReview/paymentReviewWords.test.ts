import { expect, test } from "bun:test";
import type { Id } from "@convex/_generated/dataModel";
import {
  dayAndTime,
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
  for (const state of ["failed", "looking", "stopped"] as const) {
    expect(emptyWords(state, true, false)).not.toContain("matches");
    expect(stateWords(state)).toContain("not complete");
  }
  expect(stateWords("done")).toBeNull();
  expect(emptyWords("done", true, false)).toBe("Every payment on record matches.");
  expect(emptyWords("done", false, false)).toContain("on the invoices you can open");
  expect(emptyWords("done", true, true)).toBe("Nothing is marked as checked.");
});

test("a date is the day in India, as on Payment links", () => {
  expect(dayAndTime(Date.parse("2026-12-30T20:00:00Z"))).toContain("31/12/2026");
});
