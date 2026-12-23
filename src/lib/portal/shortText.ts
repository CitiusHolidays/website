import { formatDisplayDate } from "../formatDate";

/** What a list shows, and the whole value it stands for. */
export interface ShortTextValue {
  full: string;
  short: string;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
/** A trip that starts later than this many months from today is written with its year. */
const MONTHS_WITHOUT_YEAR = 11;
const CALENDAR_DAY = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/;

interface CalendarDay {
  day: number;
  month: number;
  year: number;
}

/** Days in a month, where month 1 is January. */
function monthLength(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The day a stored date names, or null for another format and for a day that does not exist. */
function calendarDay(value: string): CalendarDay | null {
  const match = CALENDAR_DAY.exec(value);
  if (!match) {
    return null;
  }
  const [year = 0, month = 0, day = 0] = match.slice(1).map(Number);
  const real = month >= 1 && month <= 12 && day >= 1 && day <= monthLength(year, month);
  return real ? { day, month, year } : null;
}

/** A number that grows with the calendar, so two days compare without a clock or a time zone. */
const dayOrder = ({ day, month, year }: CalendarDay) => year * 10_000 + month * 100 + day;

/** The same day some months on, or the last day of a shorter month. */
function monthsLater({ day, month, year }: CalendarDay, months: number): CalendarDay {
  const index = month - 1 + months;
  const next = { month: (index % 12) + 1, year: year + Math.floor(index / 12) };
  return { ...next, day: Math.min(day, monthLength(next.year, next.month)) };
}

function shortRange(start: CalendarDay, end: CalendarDay, withYear: boolean) {
  const sameYear = start.year === end.year;
  const sameMonth = sameYear && start.month === end.month;
  const endText = `${end.day} ${MONTHS[end.month - 1]}${withYear ? ` ${end.year}` : ""}`;
  if (sameMonth && start.day === end.day) {
    return endText;
  }
  const startMonth = sameMonth ? "" : ` ${MONTHS[start.month - 1]}`;
  const startYear = withYear && !sameYear ? ` ${start.year}` : "";
  return `${start.day}${startMonth}${startYear} – ${endText}`;
}

/**
 * Travel dates for a list: "20 – 25 Feb". The year is added when the trip is over or more than eleven
 * months away. `today` is the viewer's own date. Everything is a YYYY-MM-DD calendar day, so no time
 * zone can move it. A date in another format, and an end before its start, stay as they are stored:
 * a mistake should be seen.
 */
export function shortTravelDates(
  start: string | null | undefined,
  end: string | null | undefined,
  today: string
): ShortTextValue | null {
  const startText = start?.trim();
  if (!startText) {
    return null;
  }
  const endText = end?.trim();
  const first = calendarDay(startText);
  const last = endText ? calendarDay(endText) : first;
  const full = [
    first ? formatDisplayDate(startText) : startText,
    endText && last ? formatDisplayDate(endText) : endText,
  ]
    .filter(Boolean)
    .join(" – ");
  if (!(first && last) || dayOrder(last) < dayOrder(first)) {
    return { full, short: full };
  }
  const now = calendarDay(today);
  const withYear =
    !now ||
    dayOrder(last) < dayOrder(now) ||
    dayOrder(first) > dayOrder(monthsLater(now, MONTHS_WITHOUT_YEAR)) ||
    // Without its years, "20 Feb – 20 Feb" would read as one day.
    dayOrder(last) > dayOrder(monthsLater(first, MONTHS_WITHOUT_YEAR));
  return { full, short: shortRange(first, last, withYear) };
}

/** Names that hold an "&" themselves. A longer name stands before the shorter one inside it. */
const JOINED_NAMES = [
  "Andaman & Nicobar",
  "Antigua & Barbuda",
  "Bosnia & Herzegovina",
  "Dadra & Nagar Haveli & Daman & Diu",
  "Dadra & Nagar Haveli",
  "Daman & Diu",
  "Jammu & Kashmir",
  "Lahaul & Spiti",
  "Saint Kitts & Nevis",
  "St Kitts & Nevis",
  "St. Kitts & Nevis",
  "Sao Tome & Principe",
  "São Tomé & Príncipe",
  "Trinidad & Tobago",
  "Turks & Caicos",
];
const JOINED_NAME = new RegExp(
  JOINED_NAMES.map((name) =>
    name.replaceAll(".", "\\.").replaceAll(" & ", "(?:\\s*&\\s*|\\s+and\\s+)")
  ).join("|"),
  "gi"
);
/** Stands in for the "&" or "and" inside a joined name while the text is cut into places. */
const HELD_AMPERSAND = "\uE000";
const HELD_AND = "\uE001";
const PLACE_BREAK = /\s*(?:,|&|\sand\s)\s*/i;
const BRACKETS = /\s*\([^)]*(?:\)|$)/g;
const EDGE_COMMAS = /^[\s,]+|[\s,]+$/g;

/** Indian states and union territories. Delhi, Goa, Chandigarh and Puducherry are left out: people travel there. */
const INDIAN_STATES = new Set(
  "andaman & nicobar|andaman & nicobar islands|andhra pradesh|arunachal pradesh|assam|bihar|chhattisgarh|dadra & nagar haveli|dadra & nagar haveli & daman & diu|daman & diu|gujarat|haryana|himachal pradesh|jammu & kashmir|jharkhand|karnataka|kerala|ladakh|lakshadweep|madhya pradesh|maharashtra|manipur|meghalaya|mizoram|nagaland|odisha|orissa|punjab|rajasthan|sikkim|tamil nadu|telangana|tripura|uttar pradesh|uttarakhand|west bengal".split(
    "|"
  )
);
const JOINING_WORD = /\s*(?:&|\band\b)\s*/g;
const isState = (place: string) =>
  INDIAN_STATES.has(place.toLowerCase().replace(JOINING_WORD, " & "));

const oneSpace = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();

/** "Kochi, Munnar & Kumarakom, Kerala": the "&" closes the list, so the state after it says where. */
const LIST_THEN_REGION = /(?:&|\sand\s).*,(?!.*(?:&|\sand\s))[^,]*$/i;

/**
 * A destination for a list. One or two places are as written, more are the first and a count: "Kochi +2".
 * Only an Indian state that closes a list of places is left out of the count; anything else may be a
 * place of its own, so it counts.
 */
export function shortDestination(value: string | null | undefined): ShortTextValue {
  const full = oneSpace(value).replace(EDGE_COMMAS, "");
  const text = full
    .replace(BRACKETS, "")
    .replace(JOINED_NAME, (name) =>
      name.replaceAll("&", HELD_AMPERSAND).replace(/\band\b/gi, HELD_AND)
    )
    .replace(EDGE_COMMAS, "");
  const places = text
    .split(PLACE_BREAK)
    .filter(Boolean)
    .map((place) => place.replaceAll(HELD_AMPERSAND, "&").replaceAll(HELD_AND, "and"));
  if (places.length < 3) {
    return { full, short: full };
  }
  const states = places.filter(isState);
  const region =
    LIST_THEN_REGION.test(text) && states.length === 1 && states[0] === places.at(-1) ? 1 : 0;
  return { full, short: `${places[0]} +${places.length - 1 - region}` };
}

const NAME_TITLES = new Set(
  "adv|capt|col|dr|er|lt|maj|miss|mr|mrs|ms|prof|shri|smt|sri".split("|")
);
const NAME_ENDINGS = new Set(["ii", "iii", "jr", "sr"]);
const nameKey = (part: string) => part.toLowerCase().replace(/[.,]/g, "");
/** "R.", "K.R." or "KR": initials that stand before the name people use. */
const INITIALS = /^(?:\p{L}(?:\.\p{L})*\.?|\p{Lu}{2})$/u;
const FIRST_LETTER = /\p{L}/u;

/** The words of a name without its title, its ending and what stands in brackets. */
function nameWords(name: string) {
  const parts = name.replace(BRACKETS, "").trim().split(" ");
  while (parts.length > 1 && NAME_TITLES.has(nameKey(parts[0] ?? ""))) {
    parts.shift();
  }
  while (parts.length > 1 && NAME_ENDINGS.has(nameKey(parts.at(-1) ?? ""))) {
    parts.pop();
  }
  return parts;
}

/** A staff name for a list: "Ananya B.". A name that starts with initials stays whole. */
export function shortPersonName(name: string | null | undefined): ShortTextValue {
  const full = oneSpace(name);
  const parts = nameWords(full);
  const [first = ""] = parts;
  const initial = FIRST_LETTER.exec(parts.at(-1) ?? "")?.[0];
  if (parts.length < 2 || !initial || INITIALS.test(first)) {
    return { full, short: full };
  }
  const short = `${first} ${initial.toUpperCase()}.`;
  return { full, short: short.length < full.length ? short : full };
}

/** "AB" for Ananya Bhattacharjee, Dr. Ananya Bhattacharjee and Ananya Bhattacharjee (Sales). */
export function personInitials(name: string | null | undefined): string {
  const words = nameWords(oneSpace(name));
  return [words[0], words.length > 1 ? words.at(-1) : ""]
    .map((word) => FIRST_LETTER.exec(word ?? "")?.[0] ?? "")
    .join("")
    .toUpperCase();
}
