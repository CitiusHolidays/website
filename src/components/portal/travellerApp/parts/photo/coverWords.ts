/** The words on a trip's cover, as the traveller's app writes them. */

export interface TripDates {
  end: string;
  start: string;
}

const DAY_MS = 86_400_000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const inUtc = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
const DAY = inUtc({ day: "numeric" });
const DAY_AND_MONTH = inUtc({ day: "numeric", month: "short" });
const WHOLE = inUtc({ day: "numeric", month: "short", year: "numeric" });
const MONTH = inUtc({ month: "short", year: "numeric" });
const YEAR = inUtc({ year: "numeric" });

const dayOf = (date: string) => (ISO_DATE.test(date) ? new Date(date) : null);
const daysBetween = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / DAY_MS);
const NO_DATES = "Dates to be confirmed";

/** "14 Jan 2027 – 18 Jan 2027 · 4 nights" */
export function coverDates({ end, start }: TripDates) {
  const [from, to] = [dayOf(start), dayOf(end)];
  if (!from) {
    return NO_DATES;
  }
  const nights = to ? daysBetween(from, to) : 0;
  return to && nights > 0
    ? `${WHOLE.format(from)} – ${WHOLE.format(to)} · ${nights} ${nights === 1 ? "night" : "nights"}`
    : WHOLE.format(from);
}

/** "In 23 days", "Day 2 of 5"; nothing without dates. */
export function coverTag({ end, start }: TripDates, today: string) {
  const [from, now] = [dayOf(start), dayOf(today)];
  if (!(from && now)) {
    return;
  }
  const to = dayOf(end) ?? from;
  const left = daysBetween(now, from);
  if (left > 1) {
    return `In ${left} days`;
  }
  if (left === 1) {
    return "Tomorrow";
  }
  return now > to ? "Completed" : `Day ${1 - left} of ${daysBetween(from, to) + 1}`;
}

/** The first day, without what the last day says for both. */
function startOf(from: Date, to: Date) {
  if (MONTH.format(from) === MONTH.format(to)) {
    return DAY.format(from);
  }
  return (YEAR.format(from) === YEAR.format(to) ? DAY_AND_MONTH : WHOLE).format(from);
}

/** "14 to 18 Jan 2027 · In 23 days", under a trip in the list. */
export function listLine(dates: TripDates, today: string) {
  const [from, to] = [dayOf(dates.start), dayOf(dates.end)];
  if (!from) {
    return NO_DATES;
  }
  const range =
    to && to > from ? `${startOf(from, to)} to ${WHOLE.format(to)}` : WHOLE.format(from);
  return [range, coverTag(dates, today)].filter(Boolean).join(" · ");
}
