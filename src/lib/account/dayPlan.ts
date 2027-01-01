import type { PackDay, PackStop } from "./arrivalPack";

/**
 * How a day plan is read, once for the Arrival Pack and for the Account's own page: the stops in a
 * day's words, its number, and on the page which day is today.
 */

/** Longer than this, a title is a sentence and is set as one. */
const TITLE_LENGTH = 48;
/** Indian scripts hang from a line that tight letters break, and need taller lines than Latin. */
const INDIAN_SCRIPT = /[\u0900-\u0DFF]/;

export const titleTraits = (title: string) => ({
  isIndian: INDIAN_SCRIPT.test(title),
  isLong: title.length > TITLE_LENGTH,
});

/** The office writes a day's stops in one line: "09:00 Old city. 14:30 Fort." */
const NEXT_STOP = /(?<=[.;!?।])\s+(?=\d{1,2}:\d{2}(?:\s|[-–]\d))|\n+/;
const STOP = /^(\d{1,2}:\d{2}(?:\s*(?:[-–]|to)\s*\d{1,2}:\d{2})?)\s+(\S.*)$/;
const RANGE = /\s*(?:[-\u2013]|to)\s*/;

function stopsIn(text: string): PackStop[] {
  return text
    .split(NEXT_STOP)
    .filter((line) => line.trim())
    .map((line) => {
      const [, time, place] = STOP.exec(line.trim()) ?? [];
      return time && place
        ? { text: place, time: time.replace(RANGE, "\u2013") }
        : { text: line, time: null };
    });
}

export const stopsOf = ({ stops, text }: PackDay) => stops ?? stopsIn(text);

const DAY_NUMBER = /^(days?\s*)(\d.*)$/i;
const DASH = /\s*[-\u2013]\s*/;

/** "Day 2" is a large 2, read aloud in full. A day with a name has no `number`. */
export function dayLabel(day: string) {
  const [, word = "", number = ""] = DAY_NUMBER.exec(day) ?? [];
  return {
    isWide: !number || number.length > 2,
    number: number.replace(DASH, "\u2013"),
    word,
  };
}

/** On a phone a date, a time or a long day label needs the row's width, and then every day has it. */
export const needsWidth = (day: PackDay) =>
  Boolean(day.date || dayLabel(day.day).isWide || stopsOf(day).some(({ time }) => time));

const DAY_MS = 86_400_000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;
const WRITTEN_DATE = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*\.?,?(?:\s+(\d{4}))?$/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const NUMBERS = /\d+/g;

interface TripDates {
  endDate: string;
  startDate: string;
}
interface DaySpan {
  first: number;
  last: number;
}

/** A date as a count of days, or null. */
function dayCount(value: string) {
  const time = Date.parse(`${ISO_DATE.exec(value)?.[0]}T00:00:00Z`);
  return Number.isNaN(time) ? null : time / DAY_MS;
}

/** The date printed under a day: "9 February 2027", or "9 Feb" in the year the trip is there. */
function writtenDate(text: string, { endDate, startDate }: TripDates) {
  const [, day, month = "", year] = WRITTEN_DATE.exec(text.trim()) ?? [];
  const monthIndex = MONTHS.indexOf(month.toLowerCase());
  if (!day || monthIndex < 0) {
    return null;
  }
  const inYear = (value: number) => Date.UTC(value, monthIndex, Number(day)) / DAY_MS;
  if (year) {
    return inYear(Number(year));
  }
  const [start, end] = [dayCount(startDate), dayCount(endDate)];
  if (start === null || end === null) {
    return null;
  }
  const years = [startDate, endDate].map((date) => inYear(Number(date.slice(0, 4))));
  return years.find((date) => date >= start && date <= end) ?? null;
}

/** The first and last number of "Day 3 to 5", or of "Day 3" twice. */
function dayNumbers(day: string) {
  const [first, last] = (dayLabel(day).number.match(NUMBERS) ?? []).map(Number);
  return first === undefined ? null : { first, last: last ?? first };
}

/**
 * When each day is. The dates written beside the days decide. Without any, days are counted from the
 * trip's first day, but only when they run from 1 to exactly its last, so that nothing is guessed.
 */
function daySpans(days: readonly PackDay[], trip: TripDates): (DaySpan | null)[] {
  const numbers = days.map(({ day }) => dayNumbers(day));
  if (days.some(({ date }) => date)) {
    return days.map(({ date }, index) => {
      const first = writtenDate(date, trip);
      const run = numbers[index];
      return first === null ? null : { first, last: first + (run ? run.last - run.first : 0) };
    });
  }
  const [start, end] = [dayCount(trip.startDate), dayCount(trip.endDate)];
  const fits =
    start !== null &&
    end !== null &&
    numbers.every(Boolean) &&
    numbers[0]?.first === 1 &&
    numbers.at(-1)?.last === end - start + 1;
  return numbers.map((run) =>
    fits && run ? { first: start + run.first - 1, last: start + run.last - 1 } : null
  );
}

const START_TIME = /^(\d{1,2}):(\d{2})/;
const minutes = (time: string | null) => {
  const [, hour, minute] = START_TIME.exec(time ?? "") ?? [];
  return hour ? Number(hour) * 60 + Number(minute) : null;
};

/**
 * Where a reader is in the plan. `clock` is their own date and time, as "2027-02-09T14:05". `earlier`
 * days are over and stay empty unless later ones are still to come; `today` and `nextStop` are
 * places in `coming` and in that day's stops, or -1.
 */
export function planAt(days: readonly PackDay[], trip: TripDates, clock: string) {
  const now = dayCount(clock);
  const spans = daySpans(days, trip);
  const firstLeft = now === null ? 0 : spans.findIndex((each) => !each || each.last >= now);
  const split = Math.max(firstLeft, 0);
  const coming = days.slice(split);
  const today =
    now === null
      ? -1
      : spans.slice(split).findIndex((each) => each && each.first <= now && each.last >= now);
  const span = spans[split + today];
  const current = coming[today];
  // A run of days in one entry does not say on which of them a stop is.
  const nextStop =
    current && span && span.first === span.last
      ? stopsOf(current).findIndex(
          ({ time }) => (minutes(time) ?? -1) > (minutes(clock.slice(11)) ?? 1440)
        )
      : -1;
  return { coming, earlier: days.slice(0, split), nextStop, today };
}
