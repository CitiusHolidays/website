/** Date layout for the Sales Queries travel calendar. Days are `YYYY-MM-DD`, months `YYYY-MM`. */

const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
/** The server reads travel dates of these years only (`convex/crm/queryReads.ts`). */
const CALENDAR_MONTH = /^20\d{2}-(?:0[1-9]|1[0-2])$/;
/** Bars above the "N more" line. A week that needs exactly one line extra shows it instead. */
const LANES_ABOVE_MORE = 3;

export interface DatedTrip {
  firstDay: string;
  id: string;
  lastDay: string;
  queryCode: string;
}

export interface TripBar<Trip> {
  /** 0 is Monday. */
  column: number;
  continuesAfter: boolean;
  continuesBefore: boolean;
  lane: number;
  span: number;
  trip: Trip;
}

export interface CalendarDay<Trip> {
  day: string;
  /** Trips of this day that have no bar. */
  hidden: number;
  inMonth: boolean;
  trips: Trip[];
}

export interface CalendarWeek<Trip> {
  bars: TripBar<Trip>[];
  days: CalendarDay<Trip>[];
}

export function isCalendarMonth(value: string) {
  return CALENDAR_MONTH.test(value);
}

export function monthOfDay(day: string) {
  return day.slice(0, 7);
}

export function shiftCalendarDay(day: string, days: number) {
  return new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);
}

export function shiftCalendarMonth(month: string, months: number) {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + months, 1)).toISOString().slice(0, 7);
}

/** 0 is Monday. */
export function weekdayIndex(day: string) {
  return (new Date(day).getUTCDay() + 6) % WEEK_DAYS;
}

/** The first and last day of a month. */
export function monthBounds(month: string) {
  return {
    firstDay: `${month}-01`,
    lastDay: shiftCalendarDay(`${shiftCalendarMonth(month, 1)}-01`, -1),
  };
}

/** The whole weeks that hold a month: at most 42 days. */
export function calendarRange(month: string) {
  const { firstDay, lastDay } = monthBounds(month);
  return {
    from: shiftCalendarDay(firstDay, -weekdayIndex(firstDay)),
    to: shiftCalendarDay(lastDay, WEEK_DAYS - 1 - weekdayIndex(lastDay)),
  };
}

const covers = (trip: DatedTrip, day: string) => trip.firstDay <= day && trip.lastDay >= day;

/** Earlier starts first; on one day the longer trip first, so long bars stay on top. */
function compareTrips(left: DatedTrip, right: DatedTrip) {
  return (
    left.firstDay.localeCompare(right.firstDay) ||
    right.lastDay.localeCompare(left.lastDay) ||
    left.queryCode.localeCompare(right.queryCode)
  );
}

function layoutWeek<Trip extends DatedTrip>(
  month: string,
  monday: string,
  sorted: readonly Trip[]
): CalendarWeek<Trip> {
  const days = Array.from({ length: WEEK_DAYS }, (_, index) => shiftCalendarDay(monday, index));
  const sunday = days[WEEK_DAYS - 1];
  /** Last day taken in each lane. */
  const lanes: string[] = [];
  const placed: TripBar<Trip>[] = [];
  for (const trip of sorted) {
    if (trip.firstDay > sunday || trip.lastDay < monday) {
      continue;
    }
    const start = trip.firstDay < monday ? monday : trip.firstDay;
    const end = trip.lastDay > sunday ? sunday : trip.lastDay;
    const free = lanes.findIndex((takenUntil) => takenUntil < start);
    const lane = free === -1 ? lanes.length : free;
    lanes[lane] = end;
    const column = weekdayIndex(start);
    placed.push({
      column,
      continuesAfter: trip.lastDay > sunday,
      continuesBefore: trip.firstDay < monday,
      lane,
      span: weekdayIndex(end) - column + 1,
      trip,
    });
  }
  const shownLanes = lanes.length > LANES_ABOVE_MORE + 1 ? LANES_ABOVE_MORE : lanes.length;
  const hiddenBars = placed.filter((bar) => bar.lane >= shownLanes);
  return {
    bars: placed.filter((bar) => bar.lane < shownLanes),
    days: days.map((day) => ({
      day,
      hidden: hiddenBars.filter((bar) => covers(bar.trip, day)).length,
      inMonth: monthOfDay(day) === month,
      trips: sorted.filter((trip) => covers(trip, day)),
    })),
  };
}

export function layoutMonth<Trip extends DatedTrip>(
  month: string,
  trips: readonly Trip[]
): CalendarWeek<Trip>[] {
  const sorted = [...trips].sort(compareTrips);
  const { from, to } = calendarRange(month);
  const weeks: CalendarWeek<Trip>[] = [];
  for (let monday = from; monday <= to; monday = shiftCalendarDay(monday, WEEK_DAYS)) {
    weeks.push(layoutWeek(month, monday, sorted));
  }
  return weeks;
}

/** Trips with at least one day inside the month, in display order. */
export function tripsInMonth<Trip extends DatedTrip>(month: string, trips: readonly Trip[]) {
  const { firstDay, lastDay } = monthBounds(month);
  return trips
    .filter((trip) => trip.firstDay <= lastDay && trip.lastDay >= firstDay)
    .sort(compareTrips);
}

export interface AgendaGroup<Trip> {
  /** Null holds the trips that began before the month. */
  day: string | null;
  trips: Trip[];
}

/** The month as a list, each trip once, under the day it starts. */
export function monthAgenda<Trip extends DatedTrip>(
  month: string,
  trips: readonly Trip[]
): AgendaGroup<Trip>[] {
  const { firstDay } = monthBounds(month);
  const groups: AgendaGroup<Trip>[] = [];
  for (const trip of tripsInMonth(month, trips)) {
    const day = trip.firstDay < firstDay ? null : trip.firstDay;
    const last = groups.at(-1);
    if (last && last.day === day) {
      last.trips.push(trip);
    } else {
      groups.push({ day, trips: [trip] });
    }
  }
  return groups;
}

/** The first trip of the month that starts today or later. */
export function nextTrip<Trip extends DatedTrip>(
  month: string,
  trips: readonly Trip[],
  today: string
) {
  return tripsInMonth(month, trips).find(
    (trip) => trip.firstDay >= today && monthOfDay(trip.firstDay) === month
  );
}
