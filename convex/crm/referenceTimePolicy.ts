import { ConvexError } from "convex/values";

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATE_VALUE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(.*)$/;
const NUMERIC_YMD_VALUE_PATTERN = /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})(.*)$/;
const NUMERIC_DMY_VALUE_PATTERN = /^(\d{1,2})[./-](\d{1,2})[./-](\d+)(.*)$/;
// Horizontal whitespace only (ASCII space/tab, NBSP, OGHAM, EN QUAD..HAIR SPACE, NARROW NBSP,
// MEDIUM MATH SPACE, IDEOGRAPHIC SPACE); line breaks stay rejected inside named dates.
const HORIZONTAL_WHITESPACE_CLASS = String.raw` \t\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000`;
const NAMED_DAY_FIRST_DATE_PATTERN = new RegExp(
  String.raw`^(\d{1,2})[${HORIZONTAL_WHITESPACE_CLASS}./-]+([A-Za-z]+)[${HORIZONTAL_WHITESPACE_CLASS}./-]+(\d+)(.*)$`
);
const NAMED_MONTH_FIRST_DATE_PATTERN = new RegExp(
  String.raw`^([A-Za-z]+)[${HORIZONTAL_WHITESPACE_CLASS},./-]+(\d{1,2})[${HORIZONTAL_WHITESPACE_CLASS},./-]+(\d+)(.*)$`
);
const TIME_SUFFIX_PATTERN =
  /^[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:Z|([+-])(\d{2}):?(\d{2}))?$/;
const INSTANT_ZONE_PATTERN = /T.*(?:Z|[+-]\d{2}:?\d{2})$/;
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export interface CalendarDateMatch {
  date: string | null;
  matched: boolean;
}

function calendarDate(year: number, month: number, day: number): string | null {
  const value = [
    String(year).padStart(4, "0"),
    String(month).padStart(2, "0"),
    String(day).padStart(2, "0"),
  ].join("-");
  return isCalendarDate(value) ? value : null;
}

function validTimeSuffix(suffix: string): boolean {
  if (!suffix) {
    return true;
  }
  const match = TIME_SUFFIX_PATTERN.exec(suffix);
  if (!match) {
    return false;
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = match[3] === undefined ? 0 : Number(match[3]);
  if (hour > 23 || minute > 59 || second > 59) {
    return false;
  }
  if (match[6] !== undefined) {
    const offsetHour = Number(match[6]);
    const offsetMinute = Number(match[7]);
    if (offsetHour > 14 || offsetMinute > 59 || (offsetHour === 14 && offsetMinute > 0)) {
      return false;
    }
  }
  return true;
}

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

/**
 * Reads an exact ISO calendar date or ISO timestamp with an optional time zone
 * (`2031-02-28T10:30:00.000Z`) without a local-time guess. `matched` is true for
 * any text starting like an ISO date, so malformed suffixes or extra digits can be
 * rejected instead of rolled over or truncated.
 */
export function parseIsoCalendarDate(value: string): CalendarDateMatch {
  const match = ISO_DATE_VALUE_PATTERN.exec(value);
  if (!match) {
    return { date: null, matched: false };
  }
  const [, year, month, day, suffix] = match;
  const date = validTimeSuffix(suffix)
    ? calendarDate(Number(year), Number(month), Number(day))
    : null;
  return { date, matched: true };
}

/** Reads `YYYY[./-]M{1,2}[./-]D{1,2}` with an optional valid time suffix. */
export function parseNumericYmdCalendarDate(value: string): CalendarDateMatch {
  const match = NUMERIC_YMD_VALUE_PATTERN.exec(value);
  if (!match) {
    return { date: null, matched: false };
  }
  const [, year, month, day, suffix] = match;
  const date = validTimeSuffix(suffix)
    ? calendarDate(Number(year), Number(month), Number(day))
    : null;
  return { date, matched: true };
}

/**
 * Reads spreadsheet day-first numbers (`12/06/2031`, `12/06/67`, `05-01-31`) with an
 * optional valid time suffix. Only exact two-digit (20xx policy) or four-digit years
 * are accepted; one-, three- and five-digit years are matched and rejected. A birth date goes
 * through `birthDateAsWritten` of `src/lib/portal/birthDate.ts` as well.
 */
export function parseNumericDmyCalendarDate(value: string): CalendarDateMatch {
  const match = NUMERIC_DMY_VALUE_PATTERN.exec(value);
  if (!match) {
    return { date: null, matched: false };
  }
  const [, day, month, yearText, suffix] = match;
  if (!validTimeSuffix(suffix)) {
    return { date: null, matched: true };
  }
  let year: number;
  if (yearText.length === 2) {
    year = 2000 + Number(yearText);
  } else if (yearText.length === 4) {
    year = Number(yearText);
  } else {
    return { date: null, matched: true };
  }
  return { date: calendarDate(year, Number(month), Number(day)), matched: true };
}

function namedMonthNumber(monthName: string): number | null {
  const lower = monthName.toLowerCase();
  if (lower.length < 3 || lower.length > 9) {
    return null;
  }
  const index = MONTH_NAMES.findIndex((name) => name.toLowerCase().startsWith(lower));
  return index >= 0 ? index + 1 : null;
}

function namedYear(yearText: string): number | null {
  if (yearText.length === 4) {
    return Number(yearText);
  }
  if (yearText.length !== 2) {
    return null;
  }
  const value = Number(yearText);
  return value >= 50 ? 1900 + value : 2000 + value;
}

function namedCalendarDate(
  dayText: string,
  monthText: string,
  yearText: string,
  suffix: string
): string | null {
  if (!validTimeSuffix(suffix)) {
    return null;
  }
  const year = namedYear(yearText);
  const month = namedMonthNumber(monthText);
  if (year === null || month === null) {
    return null;
  }
  return calendarDate(year, month, Number(dayText));
}

/**
 * Reads the supported English named-month date shapes without a time zone:
 * day first (`12-Jun-2031`, `12 June 67`) or month first (`June 12, 2031`),
 * with a 3-letter abbreviation or full month name, a 2- or 4-digit year and an
 * optional valid time suffix. `matched` is true whenever the text has a
 * named-month date shape, so a malformed year, garbage suffix or impossible day
 * can be rejected instead of rolled over.
 */
export function parseNamedCalendarDate(value: string): CalendarDateMatch {
  const dayFirst = NAMED_DAY_FIRST_DATE_PATTERN.exec(value);
  if (dayFirst) {
    const [, day, monthName, year, suffix] = dayFirst;
    return { date: namedCalendarDate(day, monthName, year, suffix), matched: true };
  }
  const monthFirst = NAMED_MONTH_FIRST_DATE_PATTERN.exec(value);
  if (monthFirst) {
    const [, monthName, day, year, suffix] = monthFirst;
    return { date: namedCalendarDate(day, monthName, year, suffix), matched: true };
  }
  return { date: null, matched: false };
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

/** Midnight UTC of a real YYYY-MM-DD day, for counting days between two; null for anything else. */
export function calendarDayMs(date: string) {
  return isCalendarDate(date) ? Date.parse(`${date}T00:00:00.000Z`) : null;
}

/** The instant of a stored ISO time with its zone (`2031-02-28T10:30:00.000Z`), or null. */
export function instantMs(text: string) {
  const isWhole = parseIsoCalendarDate(text).date !== null && INSTANT_ZONE_PATTERN.test(text);
  const value = isWhole ? Date.parse(text) : Number.NaN;
  return Number.isNaN(value) ? null : value;
}

/** Moves a valid YYYY-MM-DD day by whole days. */
export function shiftCalendarDate(date: string, days: number) {
  const shifted = new Date(`${date}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}
