import { isCalendarDate } from "../referenceTimePolicy";

/** No passport that ended longer ago than this is carried on a trip: its date was written down wrong. */
const LONGEST_ENDED_YEARS = 20;

const dayOf = (value: string | null | undefined) =>
  value && isCalendarDate(value) ? value : undefined;

/**
 * Whether the day a passport ends cannot be right: before the day it was issued, or more than twenty
 * years ago. Nothing guesses the right one; somebody looks at the passport. `today` is the office date.
 */
export function looksWrong(
  passport: { expiryDate?: string | null; issueDate?: string | null },
  today: string
) {
  const [ends, issued] = [dayOf(passport.expiryDate), dayOf(passport.issueDate)];
  if (!ends) {
    return false;
  }
  const oldest = `${String(Number(today.slice(0, 4)) - LONGEST_ENDED_YEARS).padStart(4, "0")}${today.slice(4)}`;
  return ends < oldest || (issued !== undefined && ends < issued);
}
