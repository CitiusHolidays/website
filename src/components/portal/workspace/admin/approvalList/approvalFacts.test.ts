import { describe, expect, test } from "bun:test";
import { purposeOf } from "./approvalFacts";

describe("What an approval is for", () => {
  test.each([
    ["Transport expense for 2,120", 2120, "INR", "Transport expense"],
    ["Transport expense for INR 1,25,000", 125_000, "INR", "Transport expense"],
    ["Tips expense for USD 12.50", 12.5, "USD", "Tips expense"],
    // An expense that is gone leaves an amount without its currency.
    ["Tips expense for 198", 198, null, "Tips expense"],
  ])("%s beside its own amount", (summary, amount, currency, said) => {
    expect(purposeOf({ amount, currency, summary })).toBe(said);
  });

  test.each([
    ["Transport expense for 2,120", 2150, "INR"],
    ["Transport expense for USD 500", 500, "INR"],
    ["Transport expense for USD 500", 500, null],
    ["Transport expense for 2,120", 0, "INR"],
    ["Transport expense for 2,120", null, "INR"],
    ["Discount for 40 guests", 40, "INR"],
    ["Hotel expense", 40, "INR"],
  ])("%s stays whole beside %p %p", (summary, amount, currency) => {
    expect(purposeOf({ amount, currency, summary })).toBe(summary);
  });

  test("No text is no text", () => {
    expect(purposeOf({ amount: 5 })).toBe("");
  });
});
