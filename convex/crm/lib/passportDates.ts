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

export interface PassportDatePair {
  expiryDate: string;
  issueDate: string;
}
interface PassportDateProblems {
  expiryDate?: string;
  issueDate?: string;
}

/**
 * What is wrong with each of the two days somebody types from a passport, or nothing where it can be
 * saved. No day stands in a sentence, because a refusal is logged. `stored` is what is saved now: an
 * issue date that nobody knows may stay unknown, and one that is saved is never emptied.
 */
export function passportDatesProblems(
  { expiryDate, issueDate }: PassportDatePair,
  stored: Partial<PassportDatePair>,
  today: string
): PassportDateProblems {
  const problems: PassportDateProblems = {};
  const [ends, issued] = [dayOf(expiryDate), dayOf(issueDate)];
  if (!ends) {
    problems.expiryDate = expiryDate
      ? "The expiry date is not a real date. Type it as DD/MM/YYYY."
      : "Type the expiry date.";
  } else if (looksWrong({ expiryDate: ends }, today)) {
    problems.expiryDate = "This is still more than twenty years ago. Check the year.";
  }
  if (issueDate && !issued) {
    problems.issueDate = "The issue date is not a real date. Type it as DD/MM/YYYY.";
  } else if (!issueDate && stored.issueDate) {
    problems.issueDate = "Type the issue date. It is saved already, so it cannot be left empty.";
  } else if (issued && issued > today) {
    problems.issueDate = "The issue date cannot be in the future. Check the year.";
  } else if (ends && issued && ends <= issued && !problems.expiryDate) {
    problems.expiryDate = "The passport must end after its issue date. Check both dates.";
  }
  return problems;
}
