import type { DayPlanDay, DayPlanStop } from "@convex/lib/dayPlan";

/** The day plan as it is written: every change gives a new plan and leaves the old one as it was. */

export interface PlanDay extends DayPlanDay {
  /** Names the day on screen. The server keeps days by their order alone. */
  key: string;
}

export interface Plan {
  days: readonly PlanDay[];
  title: string;
}

export type StopPatch = Partial<Omit<DayPlanStop, "id">>;

/** The server's own limits: more would be refused with everything else that was typed. */
const MAX_PLAN_DAYS = 60;
const STOP_LIMITS = { mapPlace: 160, meetingPoint: 160, note: 500, place: 160 } as const;
export const DAY_TITLE_LIMIT = 120;

const DAY_MS = 86_400_000;
const CLOCK_WORDS = /^(\d{1,2})(?:[\s:.h]?(\d{2}))?\s*(am|pm)?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const newKey = () => crypto.randomUUID();

const utcTime = (date: string) => Date.parse(`${date}T00:00:00Z`);
const daysLater = (date: string, days: number) =>
  new Date(utcTime(date) + days * DAY_MS).toISOString().slice(0, 10);
const nextDate = (date: string) => daysLater(date, 1);

export function planFromDays({
  days,
  title,
}: {
  days: readonly DayPlanDay[];
  title: string;
}): Plan {
  const taken = new Set<string>();
  return {
    days: days.map((day, index) => {
      // The same plan read again gives the same keys, so the open day stays open.
      const key = day.date && !taken.has(day.date) ? day.date : `day-${index}`;
      taken.add(key);
      return { ...day, key };
    }),
    title,
  };
}

/** One empty day for each date of travel. Without dates there is nothing to start from. */
export function planFromDates(start: string | null, end: string | null): Plan {
  const days: PlanDay[] = [];
  if (start && ISO_DATE.test(start)) {
    const last = end && ISO_DATE.test(end) && end > start ? end : start;
    for (let date = start; date <= last && days.length < MAX_PLAN_DAYS; date = nextDate(date)) {
      days.push({ date, key: date, stops: [], title: null });
    }
  }
  return { days, title: "" };
}

/** The same days for people who travel on other dates: the first one on `start`, the rest as far apart. */
export function moveToStart(plan: Plan, start: string | null): Plan {
  const first = plan.days.find(({ date }) => date)?.date;
  if (!(first && start && ISO_DATE.test(start)) || first === start) {
    return plan;
  }
  const shift = Math.round((utcTime(start) - utcTime(first)) / DAY_MS);
  return {
    ...plan,
    days: plan.days.map((day) => ({ ...day, date: day.date && daysLater(day.date, shift) })),
  };
}

/**
 * A time as people type it, as the plan keeps it: "8", "830", "8.30" and "8:30 am" are 08:30 or 08:00.
 * Empty gives "", and anything that is not a time gives null.
 */
export function clockText(typed: string | null) {
  const words = (typed ?? "").trim().toLowerCase();
  if (!words) {
    return "";
  }
  const [, hourText, minutes = "00", half] = words.match(CLOCK_WORDS) ?? [];
  if (!hourText || (half && (Number(hourText) < 1 || Number(hourText) > 12))) {
    return null;
  }
  const hour = half ? (Number(hourText) % 12) + (half === "pm" ? 12 : 0) : Number(hourText);
  return hour > 23 || Number(minutes) > 59 ? null : `${String(hour).padStart(2, "0")}:${minutes}`;
}

type TextField = keyof typeof STOP_LIMITS;
const TEXT_FIELDS = ["place", "note", "meetingPoint", "mapPlace"] as const satisfies TextField[];

export interface StopProblem {
  field: TextField | "endTime" | "time";
  message: string;
  stopId: string;
}

/** What the server would refuse, by the field to put right. Everything waits for it, so nothing is dropped. */
export function planProblems(plan: Plan): StopProblem[] {
  return plan.days.flatMap(({ stops }) =>
    stops.flatMap((stop) => {
      const starts = clockText(stop.time);
      const ends = clockText(stop.endTime);
      const found: StopProblem[] = [];
      if (starts === null) {
        found.push({ field: "time", message: "Write the time as 09:30", stopId: stop.id });
      }
      if (ends === null) {
        found.push({ field: "endTime", message: "Write the time as 13:00", stopId: stop.id });
      } else if (ends && starts === "") {
        found.push({ field: "time", message: "Add a start time as well", stopId: stop.id });
      }
      for (const field of TEXT_FIELDS) {
        if ((stop[field] ?? "").trim().length > STOP_LIMITS[field]) {
          const message = `Keep this under ${STOP_LIMITS[field]} characters`;
          found.push({ field, message, stopId: stop.id });
        }
      }
      return found;
    })
  );
}

/** The days as they are sent. */
export function planDays(plan: Plan): DayPlanDay[] {
  return plan.days.map(({ date, stops, title }) => ({
    date,
    stops: stops.map((stop) => ({
      ...stop,
      endTime: clockText(stop.endTime) || null,
      time: clockText(stop.time) || null,
    })),
    title,
  }));
}

export function findStop(plan: Plan, stopId: string | null) {
  for (const day of plan.days) {
    const index = day.stops.findIndex(({ id }) => id === stopId);
    if (index >= 0) {
      return { day, index, stop: day.stops[index] };
    }
  }
  return null;
}

function withStops(plan: Plan, dayKey: string, change: (stops: DayPlanStop[]) => DayPlanStop[]) {
  return {
    ...plan,
    days: plan.days.map((day) => (day.key === dayKey ? { ...day, stops: change(day.stops) } : day)),
  };
}

/** Where a stop goes among others by its time: after what starts no later, or last without a time. */
export function indexByTime(
  stops: readonly Pick<DayPlanStop, "time">[],
  stop: Pick<DayPlanStop, "time">
) {
  const time = clockText(stop.time);
  const later = time ? stops.findIndex((other) => (clockText(other.time) || "") > time) : -1;
  return later < 0 ? stops.length : later;
}

const insertAt = (stops: readonly DayPlanStop[], index: number, stop: DayPlanStop) => [
  ...stops.slice(0, index),
  stop,
  ...stops.slice(index),
];

const without = (stops: readonly DayPlanStop[], stopId: string) =>
  stops.filter(({ id }) => id !== stopId);

export function addStop(plan: Plan, dayKey: string) {
  const stop: DayPlanStop = {
    endTime: null,
    id: newKey(),
    mapPlace: null,
    meetingPoint: null,
    note: null,
    place: "",
    time: null,
  };
  return { plan: withStops(plan, dayKey, (stops) => [...stops, stop]), stopId: stop.id };
}

export function changeStop(plan: Plan, stopId: string, patch: StopPatch): Plan {
  const found = findStop(plan, stopId);
  return found
    ? withStops(plan, found.day.key, (stops) =>
        stops.map((stop) => (stop.id === stopId ? { ...stop, ...patch } : stop))
      )
    : plan;
}

export function removeStop(plan: Plan, stopId: string): Plan {
  const found = findStop(plan, stopId);
  return found ? withStops(plan, found.day.key, (stops) => without(stops, stopId)) : plan;
}

/**
 * Moves a stop within its day or to another. `index` counts the other stops of that day, and the stop
 * keeps its time there; without it the stop goes where its time puts it.
 */
export function moveStop(plan: Plan, stopId: string, dayKey: string, index?: number): Plan {
  const found = findStop(plan, stopId);
  if (!(found && plan.days.some(({ key }) => key === dayKey))) {
    return plan;
  }
  if (found.day.key === dayKey && (index === undefined || index === found.index)) {
    return plan;
  }
  const lifted = withStops(plan, found.day.key, (stops) => without(stops, stopId));
  return withStops(lifted, dayKey, (stops) =>
    insertAt(stops, index ?? indexByTime(stops, found.stop), found.stop)
  );
}

export function copyStop(plan: Plan, stopId: string, dayKey: string) {
  const found = findStop(plan, stopId);
  if (!(found && plan.days.some(({ key }) => key === dayKey))) {
    return { plan, stopId };
  }
  const copy = { ...found.stop, id: newKey() };
  return {
    plan: withStops(plan, dayKey, (stops) => insertAt(stops, indexByTime(stops, copy), copy)),
    stopId: copy.id,
  };
}

/** The stops that break the order of times: as few as explain it, so one misplaced stop is one. */
export function outOfOrder(stops: readonly DayPlanStop[]): ReadonlySet<string> {
  const timed = stops.flatMap((stop) => {
    const time = clockText(stop.time);
    return time ? [{ id: stop.id, time }] : [];
  });
  // The longest run that never goes back in time; what is not in it is out of order.
  const runs: { ids: string[]; time: string }[] = [];
  let longest: string[] = [];
  for (const { id, time } of timed) {
    let before: string[] = [];
    for (const run of runs) {
      if (run.time <= time && run.ids.length > before.length) {
        before = run.ids;
      }
    }
    const ids = [...before, id];
    runs.push({ ids, time });
    if (ids.length > longest.length) {
      longest = ids;
    }
  }
  const kept = new Set(longest);
  return new Set(timed.filter(({ id }) => !kept.has(id)).map(({ id }) => id));
}

/** Puts a day in the order of its times. A stop without one stays behind the stop it followed. */
export function sortDay(plan: Plan, dayKey: string): Plan {
  return withStops(plan, dayKey, (stops) => {
    const groups: { stops: DayPlanStop[]; time: string }[] = [];
    for (const stop of stops) {
      const time = clockText(stop.time) || "";
      const last = groups.at(-1);
      if (time || !last) {
        groups.push({ stops: [stop], time });
      } else {
        last.stops.push(stop);
      }
    }
    return groups.sort((a, b) => a.time.localeCompare(b.time)).flatMap((group) => group.stops);
  });
}

/**
 * Once the person is done with a stop whose time they changed, it takes the place its time gives it.
 * A day whose other stops are already out of order was put that way on purpose and stays.
 */
export function settleStop(plan: Plan, stopId: string): Plan {
  const found = findStop(plan, stopId);
  if (!(found && outOfOrder(found.day.stops).size > 0)) {
    return plan;
  }
  const others = without(found.day.stops, stopId);
  return outOfOrder(others).size > 0
    ? plan
    : withStops(plan, found.day.key, () =>
        insertAt(others, indexByTime(others, found.stop), found.stop)
      );
}

/** Dated days in the order of their dates, then the ones that still need a date. */
function inDateOrder(days: readonly PlanDay[]) {
  return [...days].sort((a, b) => {
    if (a.date && b.date) {
      return a.date.localeCompare(b.date);
    }
    return Number(!a.date) - Number(!b.date);
  });
}

/** A new day after the last one, on the next date. */
export function addDay(plan: Plan) {
  const last = plan.days.filter(({ date }) => date).at(-1)?.date;
  const day: PlanDay = {
    date: last ? nextDate(last) : null,
    key: newKey(),
    stops: [],
    title: null,
  };
  return { dayKey: day.key, plan: { ...plan, days: inDateOrder([...plan.days, day]) } };
}

export function changeDay(
  plan: Plan,
  dayKey: string,
  patch: Partial<Pick<PlanDay, "date" | "title">>
): Plan {
  return {
    ...plan,
    days: inDateOrder(plan.days.map((day) => (day.key === dayKey ? { ...day, ...patch } : day))),
  };
}

export function removeDay(plan: Plan, dayKey: string): Plan {
  return { ...plan, days: plan.days.filter(({ key }) => key !== dayKey) };
}

export function countStops(days: readonly DayPlanDay[]) {
  return days.reduce((sum, { stops }) => sum + stops.length, 0);
}
