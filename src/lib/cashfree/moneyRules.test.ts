import { expect, test } from "bun:test";
import { assert as assertRule, integer, maxSafeInteger, oneof, property } from "fast-check";
import { formatMoney } from "../../../convex/lib/money";
import { amountInField, readAmount } from "../portal/paymentLinkPresentation";
import { minorToRupees, rupeesToMinor } from "./money";

/**
 * What must hold for every amount, not only for the ones somebody thought of. A failure prints a
 * seed and a path; FC_SEED repeats it. See docs/BAD_INPUT.md.
 */
const settings = {
  numRuns: Number(process.env.FC_RUNS ?? 2000),
  seed: Number(process.env.FC_SEED ?? 20_261_231),
};
const paise = oneof(
  integer({ max: 10_000_000, min: 0 }),
  integer({ max: 999_999_999_999_999, min: 0 })
);

test("Paise go to rupees and back without losing one", () => {
  assertRule(
    property(paise, (minor) => rupeesToMinor(minorToRupees(minor)) === minor),
    settings
  );
});

test("What the amount field shows is read back as the same amount", () => {
  assertRule(
    property(paise, (minor) => readAmount(amountInField(minor)) === minor),
    settings
  );
});

test("Commas are read as the same amount, or refused, but never as another one", () => {
  assertRule(
    property(paise, integer({ max: 16, min: 0 }), (minor, at) => {
      const plain = String(minorToRupees(minor));
      const typed = `${plain.slice(0, at)},${plain.slice(at)}`;
      const answer = readAmount(typed);
      return answer === null || answer === minor;
    }),
    settings
  );
});

test("An amount is shown with its own digits, whatever its currency", () => {
  assertRule(
    property(maxSafeInteger(), (amount) => {
      const shown = formatMoney(amount, "USD");
      return shown.startsWith("USD ") && Number(shown.slice(4).replaceAll(",", "")) === amount;
    }),
    settings
  );
});

test("Too large, broken or negative amounts are refused, never rounded", () => {
  for (const wrong of [-1, 0.5, 1e15, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(() => minorToRupees(wrong)).toThrow(RangeError);
  }
  for (const wrong of [
    "1,50",
    "1.234",
    "1e3",
    "-5",
    "TBA",
    "",
    " ",
    "\u0967",
    "9".repeat(100_000),
  ]) {
    expect(readAmount(wrong)).toBeNull();
  }
});
