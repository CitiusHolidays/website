import { isCalendarDate } from "../referenceTimePolicy";
import {
  canBePassportNumber,
  normalizePassportNumber,
  type PassportFields,
} from "./passportFields";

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

const PRINTED_NUMBER = /^[A-Z0-9]{5,20}$/;

/** Why a text cannot be the number of a passport that is checked or new, or nothing. */
export function passportNumberProblem(number: string) {
  if (!PRINTED_NUMBER.test(number)) {
    return "The passport number must be 5 to 20 letters and digits, with no spaces.";
  }
  return canBePassportNumber(number)
    ? undefined
    : "Enter the number printed on the passport, not a note in its place.";
}

export interface NewPassport extends PassportDatePair {
  number: string;
}

/** A new passport as it is saved and compared: the number in capitals, and nothing around a value. */
export const typedPassport = ({ expiryDate, issueDate, number }: NewPassport): NewPassport => ({
  expiryDate: expiryDate.trim(),
  issueDate: issueDate.trim(),
  number: number.trim().toUpperCase(),
});

/** Whether both texts are one number, however they are spaced. */
export const isSameNumber = (left: string, right: string) =>
  normalizePassportNumber(left) === normalizePassportNumber(right);

/**
 * The same over a passport that a colleague saved meanwhile, and that the person has read. It can be the
 * very one they hold, with another date: then only its dates are corrected. `oldNumber` stood there when
 * they began, and is never the new one, whoever saved it since.
 */
export function newPassportOverNewerProblems(
  typed: NewPassport,
  newer: NewPassport & Pick<PassportFields, "dateOfBirth">,
  oldNumber: string,
  today: string
) {
  const { expiryDate, issueDate, number } = typedPassport(typed);
  const problems = newPassportProblems(
    typed,
    { dateOfBirth: newer.dateOfBirth, number: oldNumber },
    today
  );
  if (
    !isSameNumber(oldNumber, number) &&
    isSameNumber(newer.number, number) &&
    newer.expiryDate === expiryDate &&
    newer.issueDate === issueDate
  ) {
    problems.number = "This passport is saved already, with this number and these dates.";
  }
  return problems;
}

/**
 * What is wrong with each field of a new passport, or nothing where it can be saved. `stored` is the
 * passport before it: the new one has another number, and its holder was born before it was issued. No
 * number and no day stands in a sentence, because a refusal is logged.
 */
export function newPassportProblems(typed: NewPassport, stored: PassportFields, today: string) {
  const { expiryDate, issueDate, number } = typedPassport(typed);
  const problems: PassportDateProblems & { number?: string } = passportDatesProblems(
    { expiryDate, issueDate },
    {},
    today
  );
  const [born, issued] = [dayOf(stored.dateOfBirth), dayOf(issueDate)];
  if (!issueDate) {
    problems.issueDate = "Type the issue date.";
  } else if (born && issued && issued <= born) {
    problems.issueDate = "The issue date must be after the date of birth.";
  }
  const numberProblem = number ? passportNumberProblem(number) : "Type the passport number.";
  if (numberProblem) {
    problems.number = numberProblem;
  } else if (isSameNumber(stored.number ?? "", number)) {
    problems.number = "This number is saved already. Type the number of the new passport.";
  }
  return problems;
}
