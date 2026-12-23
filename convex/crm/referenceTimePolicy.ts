import { ConvexError } from "convex/values";

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function assertReferenceNow(referenceNow: number) {
  if (!(Number.isFinite(referenceNow) && referenceNow >= 0 && Number.isSafeInteger(referenceNow))) {
    throw new ConvexError("A valid reference time is required");
  }
  return referenceNow;
}

/** A real calendar day written as YYYY-MM-DD, the only stored form that also sorts by date. */
export function isCalendarDate(value: string) {
  const match = DATE_ONLY_PATTERN.exec(value);
  if (!match) {
    return false;
  }
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function assertReferenceDate(referenceDate: string) {
  if (!isCalendarDate(referenceDate)) {
    throw new ConvexError("A valid reference date is required");
  }
  return referenceDate;
}

export const IST_OFFSET_MS = 330 * 60 * 1000;

/** The calendar day in India, where the work is done, written as YYYY-MM-DD. */
export function indiaCalendarDate(timestamp: number) {
  return new Date(timestamp + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Moves a valid YYYY-MM-DD day by whole days. */
export function shiftCalendarDate(date: string, days: number) {
  const shifted = new Date(`${date}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}
