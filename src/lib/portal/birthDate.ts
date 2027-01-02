import { indiaCalendarDate, isCalendarDate } from "@convex/crm/referenceTimePolicy";

const FULL_YEAR_RE = /\d{4}/;

/**
 * The one reading of a birth date, from the day that any date written so is read as: nobody is born in
 * the future. So a date with a two-figure year that is after today in India is a hundred years earlier:
 * "12/06/67" is 1967, and "12/06/25" stays 2025. A year written in full is never changed.
 */
export function birthDateAsWritten(
  written: string,
  date: string,
  today = indiaCalendarDate(Date.now())
) {
  return isCalendarDate(date) && date > today && !FULL_YEAR_RE.test(written)
    ? `${Number(date.slice(0, 4)) - 100}${date.slice(4)}`
    : date;
}
