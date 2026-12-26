/**
 * Reads the passport fields other than the name from the OCR text of a passport scan.
 *
 * The number, nationality, date of birth, sex and expiry date come from line two of the
 * machine-readable zone (ICAO 9303 TD3). The issue date, place of issue and place of birth are
 * printed only, so they come from the labels, which Indian passports print in Hindi and English
 * with the values on the next line.
 *
 * Nothing is repaired: no letter is read as a digit or a digit as a letter. A field that fails its
 * check digit, or that two sources on the page contradict with no check digit to settle it, is
 * absent. A field only one source supports, where that source can hide a misreading, comes with a
 * warning that names it. What a check digit can hide:
 *
 * - Characters whose ICAO values differ by a multiple of ten weigh the same (8, I and S; 5, F, P
 *   and Z), so a letter in the document number needs the printed number to confirm it.
 * - The composite digit covers neither the nationality nor the sex. The issuing state on line one
 *   (or the printed word) confirms the nationality, and the printed letter confirms the sex.
 * - An Indian passport expires a day short of ten years after issue (five for a minor), which
 *   confirms the printed issue date. The two places have nothing to confirm them.
 */

import {
  type PassportDetailField,
  type PassportDetailWarning,
  type PassportFields,
  passportFieldNames,
} from "./passportFields";
import {
  compactMrzLine,
  MAX_MRZ_CANDIDATE_LENGTH,
  mrzCheckDigit,
  mrzLineOneStart,
  TD3_LINE_LENGTH,
} from "./passportNameExtraction";
import { type PrintedPassportFields, readPrintedPassportFields } from "./passportPrintedFields";

export interface PassportDetailsReading {
  fields: PassportFields;
  /** The fields present in `fields`, in one fixed order: safe to store and show. */
  fieldsRead: PassportDetailField[];
  warnings: PassportDetailWarning[];
}

const LINE_BREAK = /\r?\n/;
const MRZ_CHARS = /^[A-Z0-9<]+$/;
const SIX_DIGITS = /^\d{6}$/;
const ONE_DIGIT = /^\d$/;
// Up to nine characters, padded on the right only. A filler inside a number is a misreading.
const DOCUMENT_NUMBER = /^[A-Z0-9]{5,9}<{0,4}$/;
const INDIAN_NUMBER = /^[A-Z]{1,2}\d{6,7}$/;
const COUNTRY_CODE = /^(?:[A-Z]{3}|[A-Z]{2}<|[A-Z]<<)$/;
const FILLER = /</g;
// Between the expiry check digit and the last character: optional data that weighs nothing.
const EMPTY_OPTIONAL_DATA = /^[<0]*$/;
/** Line two up to and including the expiry check digit. */
const LINE_TWO_CHECKED_LENGTH = 28;
const LINE_TWO_MIN_LENGTH = 30;
/** Line two sits right under line one; OCR may leave one stray line between them. */
const LINE_TWO_REACH = 2;
const EXPIRY_WINDOW_YEARS = 20;
const OLDEST_HOLDER_YEARS = 120;
const MINOR_VALIDITY_YEARS = 5;
const ADULT_VALIDITY_YEARS = 10;
const ADULT_AGE = 18;
/** From this age an Indian minor may hold a ten-year passport. */
const TEN_YEAR_PASSPORT_AGE = 15;
const DAY_MS = 24 * 60 * 60 * 1000;

interface CheckedText {
  /** The field's own check digit, exactly as printed. */
  digit: string;
  passes: boolean;
  text: string;
}

interface LineTwo {
  birth: CheckedText;
  compositePasses: boolean;
  expiry: CheckedText;
  index: number;
  nationality: string;
  number: CheckedText;
  sex: string;
  /** Everything a check digit or a cross-check uses; the same passport read twice is equal. */
  signature: string;
}

function checked(text: string, digit: string, pattern: RegExp): CheckedText {
  return {
    digit,
    passes: pattern.test(text) && ONE_DIGIT.test(digit) && mrzCheckDigit(text) === Number(digit),
    text,
  };
}

/** The composite digit. Fillers weigh nothing, so an all-filler run may have any length. */
function compositePasses(line: string) {
  const digit = line.slice(-1);
  const optional = line.slice(LINE_TWO_CHECKED_LENGTH, -1);
  if (!(line.length === TD3_LINE_LENGTH || EMPTY_OPTIONAL_DATA.test(optional))) {
    return false;
  }
  const covered = line.slice(0, 10) + line.slice(13, 20) + line.slice(21, 28) + optional;
  return ONE_DIGIT.test(digit) && mrzCheckDigit(covered) === Number(digit);
}

/**
 * Line two at the start of `line`, or null. Two of its three own check digits must pass, which one
 * misread field still allows and a line shifted by a lost character does not.
 */
function parseLineTwo(line: string, index: number): LineTwo | null {
  if (line.length < LINE_TWO_MIN_LENGTH || !MRZ_CHARS.test(line)) {
    return null;
  }
  const number = checked(line.slice(0, 9), line[9], DOCUMENT_NUMBER);
  const birth = checked(line.slice(13, 19), line[19], SIX_DIGITS);
  const expiry = checked(line.slice(21, 27), line[27], SIX_DIGITS);
  if ([number, birth, expiry].filter((field) => field.passes).length < 2) {
    return null;
  }
  return {
    birth,
    compositePasses: compositePasses(line),
    expiry,
    index,
    nationality: line.slice(10, 13),
    number,
    sex: line[20],
    signature: line.slice(0, LINE_TWO_CHECKED_LENGTH),
  };
}

interface MrzReading {
  /** Issuing state on line one, fillers removed; null when line one is unreadable. */
  issuingState: string | null;
  lineTwo: LineTwo | null;
  /** The text may hold more than one passport, so nothing on it is safe to combine. */
  several: boolean;
}

function readMrz(text: string, printed: PrintedPassportFields): MrzReading {
  const lines = text
    .split(LINE_BREAK)
    .map(compactMrzLine)
    .filter((line) => line.length > 0)
    .map((line) => (line.length <= MAX_MRZ_CANDIDATE_LENGTH ? line : ""));
  const ones: { index: number; text: string }[] = [];
  const twos: LineTwo[] = [];
  for (const [index, line] of lines.entries()) {
    const start = mrzLineOneStart(line);
    if (start >= 0) {
      ones.push({ index, text: line.slice(start, start + TD3_LINE_LENGTH) });
    }
    // OCR sometimes joins both lines into one.
    const joined = start >= 0 ? line.slice(start + TD3_LINE_LENGTH) : line;
    const two = parseLineTwo(joined, index);
    if (two) {
      twos.push(two);
    }
  }
  const [one] = ones;
  const [lineTwo = null] = twos;
  const samePassport = new Set(twos.map((two) => two.signature)).size <= 1;
  const distinctOnes = new Set(ones.map((line) => line.text)).size;
  const apart =
    one !== undefined &&
    lineTwo !== null &&
    (lineTwo.index < one.index || lineTwo.index - one.index > LINE_TWO_REACH);
  return {
    issuingState: one ? one.text.slice(2, 5).replace(FILLER, "") : null,
    lineTwo,
    several:
      !samePassport ||
      apart ||
      (distinctOnes > 1 && twos.length < ones.length) ||
      printed.surnameLabels > Math.max(1, twos.length),
  };
}

function isoFromParts(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date.toISOString().slice(0, 10)
    : null;
}

function shiftYears(iso: string, years: number, days = 0) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year + years, month - 1, day) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/** The real dates a YYMMDD can stand for between two days, latest first. */
function datesWithin(yymmdd: string, from: string, to: string) {
  const [year, month, day] = [0, 2, 4].map((at) => Number(yymmdd.slice(at, at + 2)));
  return [2000, 1900]
    .map((century) => isoFromParts(century + year, month, day))
    .filter((date): date is string => date !== null && date >= from && date <= to);
}

function mrzDate(iso: string) {
  return iso.slice(2).replaceAll("-", "");
}

/** Collects the fields and the warnings that name them. */
class Reading {
  readonly fields: PassportFields = {};
  readonly warnings: PassportDetailWarning[] = [];

  warn(warning: PassportDetailWarning) {
    this.warnings.push(warning);
  }

  /**
   * Takes a machine-read value that passed its check digit, against the printed one. When they
   * differ, the check digit decides: a printed value it rejects was misread. One it accepts too
   * leaves nothing to choose by, so the field stays absent.
   */
  takeChecked(input: {
    confirmed: boolean;
    field: "dateOfBirth" | "expiryDate" | "number";
    printed: { agrees: boolean; passesSameDigit: boolean } | null;
    value: string;
  }) {
    const { confirmed, field, printed, value } = input;
    if (printed && !printed.agrees) {
      this.warn(`${field}_mismatch`);
      if (printed.passesSameDigit) {
        return;
      }
    } else if (!(printed || confirmed)) {
      this.warn(`${field}_unconfirmed`);
    }
    this.fields[field] = value;
  }
}

function readNumber(reading: Reading, two: LineTwo, state: string | null, printed: string | null) {
  const value = two.number.text.replace(FILLER, "");
  if (!two.number.passes || (state === "IND" && !INDIAN_NUMBER.test(value))) {
    return;
  }
  reading.takeChecked({
    // Swaps like P for Z pass every check digit, so only the printed number confirms this one.
    confirmed: false,
    field: "number",
    printed: printed
      ? {
          agrees: printed === value,
          passesSameDigit: mrzCheckDigit(printed) === Number(two.number.digit),
        }
      : null,
    value,
  });
}

function printedDate(iso: string | null, two: CheckedText) {
  return iso
    ? {
        agrees: mrzDate(iso) === two.text,
        passesSameDigit: mrzCheckDigit(mrzDate(iso)) === Number(two.digit),
      }
    : null;
}

function readBirth(reading: Reading, two: LineTwo, printed: string | null, today: string) {
  const dates = two.birth.passes
    ? datesWithin(two.birth.text, shiftYears(today, -OLDEST_HOLDER_YEARS), today)
    : [];
  if (dates.length === 0) {
    return;
  }
  const sameDay = dates.find((date) => date === printed);
  if (dates.length > 1 && !sameDay) {
    // Both centuries are possible: the later one, and staff are told it was not on the page.
    reading.warn("dateOfBirth_century");
  }
  reading.takeChecked({
    confirmed: two.compositePasses,
    field: "dateOfBirth",
    printed: printedDate(printed, two.birth),
    value: sameDay ?? dates[0],
  });
}

function readExpiry(reading: Reading, two: LineTwo, printed: string | null, today: string) {
  const [value] = two.expiry.passes
    ? datesWithin(
        two.expiry.text,
        shiftYears(today, -EXPIRY_WINDOW_YEARS),
        shiftYears(today, EXPIRY_WINDOW_YEARS)
      )
    : [];
  if (value) {
    reading.takeChecked({
      confirmed: two.compositePasses,
      field: "expiryDate",
      printed: printedDate(printed, two.expiry),
      value,
    });
  }
}

function readNationality(
  reading: Reading,
  two: LineTwo,
  state: string | null,
  printed: string | null
) {
  if (!(two.compositePasses && COUNTRY_CODE.test(two.nationality))) {
    return;
  }
  const value = two.nationality.replace(FILLER, "");
  const others = [printed, state].filter((other) => other !== null);
  if (others.length === 0) {
    reading.fields.nationality = value;
    reading.warn("nationality_unconfirmed");
    return;
  }
  // The printed nationality outranks the issuing state, which can rightly differ.
  if ((printed ?? state) === value) {
    reading.fields.nationality = value;
  } else {
    reading.warn("nationality_mismatch");
  }
}

function readSex(reading: Reading, two: LineTwo, printed: string | null) {
  const value = { "<": "X", F: "F", M: "M" }[two.sex];
  if (!(two.compositePasses && value)) {
    return;
  }
  if (printed && printed !== value) {
    reading.warn("sex_mismatch");
    return;
  }
  if (!printed) {
    reading.warn("sex_unconfirmed");
  }
  reading.fields.sex = value;
}

/** Whether the Indian validity rule ties this issue date to the check-digited dates. */
function indianValidityConfirms(issue: string, birth: string, expiry: string) {
  const expiresAfter = (years: number) => shiftYears(issue, years, -1) === expiry;
  return (
    (expiresAfter(ADULT_VALIDITY_YEARS) && shiftYears(birth, TEN_YEAR_PASSPORT_AGE) <= issue) ||
    (expiresAfter(MINOR_VALIDITY_YEARS) && shiftYears(birth, ADULT_AGE) > issue)
  );
}

function readIssueDate(
  reading: Reading,
  printed: string | null,
  state: string | null,
  today: string
) {
  if (!printed) {
    return;
  }
  const { dateOfBirth, expiryDate } = reading.fields;
  if (
    printed > today ||
    (dateOfBirth && printed <= dateOfBirth) ||
    (expiryDate && printed >= expiryDate)
  ) {
    reading.warn("issueDate_mismatch");
    return;
  }
  const confirmed =
    state === "IND" &&
    dateOfBirth &&
    expiryDate &&
    indianValidityConfirms(printed, dateOfBirth, expiryDate);
  if (!confirmed) {
    reading.warn("issueDate_unconfirmed");
  }
  reading.fields.issueDate = printed;
}

const SEVERAL_PASSPORTS: PassportDetailsReading = {
  fields: {},
  fieldsRead: [],
  warnings: ["several_passports"],
};

const IDENTITY_MISMATCHES: ReadonlySet<PassportDetailWarning> = new Set([
  "dateOfBirth_mismatch",
  "expiryDate_mismatch",
  "number_mismatch",
]);

/** Reads every field the page supports. `today` is the current day as YYYY-MM-DD. */
export function extractPassportDetails(ocrText: string, today: string): PassportDetailsReading {
  const printed = readPrintedPassportFields(ocrText);
  const { issuingState, lineTwo, several } = readMrz(ocrText, printed);
  if (several) {
    return SEVERAL_PASSPORTS;
  }
  const reading = new Reading();
  const state = issuingState ?? printed.nationality;
  if (lineTwo) {
    readNumber(reading, lineTwo, issuingState, printed.number);
    readNationality(reading, lineTwo, issuingState, printed.nationality);
    readBirth(reading, lineTwo, printed.dateOfBirth, today);
    readSex(reading, lineTwo, printed.sex);
    readExpiry(reading, lineTwo, printed.expiryDate, today);
  }
  if (reading.warnings.filter((warning) => IDENTITY_MISMATCHES.has(warning)).length > 1) {
    // The labels and the machine-readable lines describe different passports.
    return SEVERAL_PASSPORTS;
  }
  readIssueDate(reading, printed.issueDate, state, today);
  if (printed.placeOfIssue) {
    reading.fields.placeOfIssue = printed.placeOfIssue;
  }
  if (printed.placeOfBirth) {
    reading.fields.placeOfBirth = printed.placeOfBirth;
  }
  return {
    fields: reading.fields,
    fieldsRead: passportFieldNames(reading.fields),
    warnings: reading.warnings,
  };
}
