import { isRuntimeNumber, isRuntimeString } from "../../../convex/lib/runtimeValues";

/**
 * Cashfree speaks rupees with at most two decimals; bookings and payment links are stored in paise.
 * Fifteen digits is the most a JavaScript number carries with every paisa distinct, so anything
 * larger is refused instead of rounded.
 */
const MAX_MINOR = 999_999_999_999_999;
const RUPEES = /^(0|[1-9]\d{0,12})(?:\.(\d{1,2}))?$/;

export function minorToRupees(minor: number): number {
  if (!(Number.isSafeInteger(minor) && minor >= 0 && minor <= MAX_MINOR)) {
    throw new RangeError("Amount is not a whole number of paise");
  }
  return minor / 100;
}

/** Exact paise for a rupee number or decimal string; null for anything it cannot carry exactly. */
export function rupeesToMinor<Value>(value: Value): number | null {
  if (!(isRuntimeNumber(value) || isRuntimeString(value))) {
    return null;
  }
  const match = RUPEES.exec(String(value));
  return match ? Number(`${match[1]}${(match[2] ?? "").padEnd(2, "0")}`) : null;
}
