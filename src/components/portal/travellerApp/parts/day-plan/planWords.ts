import type { DayPlanStop } from "@convex/lib/dayPlan";
import type { DayPlanChange, PlacedDay, PlacedStop, StopField } from "@convex/lib/dayPlanChanges";
import { formatDisplayDate } from "@/lib/formatDate";
import type { ServerPlan } from "./planDesk";
import { clockText } from "./planEdits";

/** Day plans in the words this part uses. Dates are calendar days, so no time zone moves them. */

const asDate = (date: string) => new Date(`${date}T00:00:00Z`);
const inUtc = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
const WEEKDAY = inUtc({ weekday: "short" });
const DAY_OF_MONTH = inUtc({ day: "2-digit" });
const DAY_AND_MONTH = inUtc({ day: "2-digit", month: "2-digit" });
const APP_DAY = inUtc({ day: "numeric", month: "short" });

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** "Sat 16/01/2027" */
export const fullDate = (date: string | null) =>
  date ? `${WEEKDAY.format(asDate(date))} ${formatDisplayDate(date)}` : "No date yet";
/** "Sat 16/01" */
export const shortDate = (date: string | null) =>
  date ? `${WEEKDAY.format(asDate(date))} ${DAY_AND_MONTH.format(asDate(date))}` : "No date";
/** "Sat 16" */
export const chipDate = (date: string | null) =>
  date ? `${WEEKDAY.format(asDate(date))} ${DAY_OF_MONTH.format(asDate(date))}` : "No date";
/** "Sat, 16 Jan", as the app writes it. */
export const appDate = (date: string | null) =>
  date ? `${WEEKDAY.format(asDate(date))}, ${APP_DAY.format(asDate(date))}` : "";

/** "09:30–13:00", or what was typed so far. */
export function stopClock({ endTime, time }: Pick<DayPlanStop, "endTime" | "time">) {
  const starts = clockText(time) || time || "";
  const ends = clockText(endTime) || endTime || "";
  return ends ? `${starts}–${ends}` : starts;
}

const SENTENCE_END = /[.!?]$/;

/** What a closed stop says under its name. */
export function stopDetails({ endTime, mapPlace, meetingPoint, note }: DayPlanStop) {
  const sentence = (text: string) => (SENTENCE_END.test(text) ? text : `${text}.`);
  return [
    endTime ? sentence(`Until ${clockText(endTime) || endTime}`) : "",
    note?.trim() ? sentence(note.trim()) : "",
    meetingPoint?.trim() ? sentence(`Meet at ${meetingPoint.trim()}`) : "",
    mapPlace?.trim() ? sentence(`Map: ${mapPlace.trim()}`) : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Against what a plan is compared, and so how its marks read. */
export type Compared = "published" | "trip";

function changeMark(change: Extract<DayPlanChange, { of: "stop" }>, compared: Compared) {
  const { after, before } = change;
  if (!(before && after)) {
    return compared === "trip" ? "Only here" : "New";
  }
  const was = compared === "trip" ? "Trip" : "Was";
  if (change.fields.includes("time") && before.stop.time) {
    return `${was} ${before.stop.time}`;
  }
  if (change.kind === "moved") {
    return before.day === after.day ? "Moved" : `${was} day ${before.day}`;
  }
  return compared === "trip" ? "Differs" : "Changed";
}

/** A group that travels on other dates has the trip's days on its own; that is no difference to mark. */
const isDateOnly = (change: DayPlanChange) =>
  change.of === "day" && change.kind === "changed" && !change.fields.includes("title");

const placedChanges = (changes: readonly DayPlanChange[], compared: Compared) =>
  changes
    .filter((change) => change.of !== "title")
    .filter((change) => compared === "published" || !isDateOnly(change));

/** The word beside each stop that differs, and how many things differ on each day of the plan. */
export function planMarks(changes: readonly DayPlanChange[], compared: Compared) {
  const days = new Map<number, number>();
  const stops = new Map<string, string>();
  for (const change of placedChanges(changes, compared)) {
    const day = (change.after ?? change.before)?.day;
    if (day !== undefined) {
      days.set(day, (days.get(day) ?? 0) + 1);
    }
    if (change.of === "stop" && change.after) {
      stops.set(change.after.stop.id, changeMark(change, compared));
    } else if (change.of === "day" && change.kind === "added") {
      for (const { id } of change.after.stops) {
        stops.set(id, compared === "trip" ? "Only here" : "New");
      }
    }
  }
  return { days, stops };
}

export type PlanMarks = ReturnType<typeof planMarks>;

/** One change as a line of a list: where it is, what was there and what is there now. */
export interface ChangeWords {
  /** Null when it was not in the plan. */
  before: string | null;
  id: string;
  /** Null when it is no longer in the plan. */
  now: string | null;
  what: string;
  where: string;
}

const DETAILS = [
  { empty: "No end time", field: "endTime", word: "Until" },
  { empty: "No meeting point", field: "meetingPoint", word: "Meet at" },
  { empty: "No place on the map", field: "mapPlace", word: "Map:" },
  { empty: "No note", field: "note", word: "Note:" },
] as const satisfies readonly { empty: string; field: StopField; word: string }[];

const placeOf = ({ date, day }: Pick<PlacedDay, "date" | "day">) =>
  `Day ${day}, ${shortDate(date)}`;
const stopName = (stop: DayPlanStop) => stop.place || "A stop with no name";

/** A stop as one side of a change: its time and, of the rest, only what changed. */
function side({ date, day, stop }: PlacedStop, fields: readonly StopField[], moved: boolean) {
  const words = [
    moved ? placeOf({ date, day }) : "",
    fields.includes("time") || moved || fields.length === 0 ? stopClock(stop) || "No time" : "",
    fields.includes("place") ? stopName(stop) : "",
  ];
  for (const { empty, field, word } of DETAILS) {
    // The clock already shows both ends.
    if (fields.includes(field) && !(field === "endTime" && fields.includes("time"))) {
      words.push(stop[field] ? `${word} ${stop[field]}` : empty);
    }
  }
  return words.filter(Boolean).join(", ");
}

const dayWords = ({ stops, title }: PlacedDay) =>
  `${title || "No title"}, ${stops.length === 0 ? "no stops" : plural(stops.length, "stop")}`;

export function changeWords(change: DayPlanChange, index: number): ChangeWords {
  const id = String(index);
  if (change.of === "title") {
    return {
      before: change.before || null,
      id,
      now: change.after || null,
      what: "Title of the plan",
      where: "",
    };
  }
  if (change.of === "day") {
    const { after, before } = change;
    const placed = after ?? before;
    if (!(before && after)) {
      return {
        before: before && dayWords(before),
        id,
        now: after && dayWords(after),
        what: "The whole day",
        where: placeOf(placed),
      };
    }
    const words = (day: PlacedDay) =>
      [
        change.fields.includes("date") ? fullDate(day.date) : "",
        change.fields.includes("title") ? day.title || "No title" : "",
      ]
        .filter(Boolean)
        .join(", ");
    return { before: words(before), id, now: words(after), what: "The day", where: placeOf(after) };
  }
  const { after, before } = change;
  if (!(before && after)) {
    const placed = after ?? before;
    const clock = stopClock(placed.stop) || "No time";
    return {
      before: before && clock,
      id,
      now: after && clock,
      what: stopName(placed.stop),
      where: placeOf(placed),
    };
  }
  const elsewhere = before.day !== after.day;
  const within = change.kind === "moved" && !elsewhere;
  return {
    before: side(before, change.fields, elsewhere),
    id,
    now: `${side(after, change.fields, elsewhere)}${within ? ", at another place in the day" : ""}`,
    what: stopName(after.stop),
    where: placeOf(after),
  };
}

/** "SRI-A", "SRI-A and SRI-B", "SRI-A, SRI-B and SRI-C", or how many there are of more. */
export function listNames(names: readonly string[]) {
  if (names.length > 4) {
    return `${names.length} groups`;
  }
  return names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

const groupCodes = (plans: readonly ServerPlan[]) => plans.map(({ groupCode }) => groupCode ?? "");
export const people = (count: number | null) =>
  count === null ? "Everyone" : plural(count, "person", "people");

/** Who reads this plan, or will once it is published. Nobody is guessed when the trip is too big to count. */
export function readersOf(plan: ServerPlan, plans: readonly ServerPlan[]) {
  if (plan.travelBatchId) {
    return `${people(plan.travellerCount)} in ${plan.groupCode}`;
  }
  const groups = plans.filter(({ travelBatchId }) => travelBatchId);
  const own = groups.filter(({ published }) => published);
  if (own.length === 0) {
    return people(plan.readerCount);
  }
  const rest = groups.filter(({ published }) => !published);
  const inRest = rest.reduce((sum, { travellerCount }) => sum + (travellerCount ?? 0), 0);
  // Someone without a group reads the trip's plan too; then the groups alone would be the wrong name.
  return rest.length > 0 && inRest === plan.readerCount
    ? `${people(plan.readerCount)} in ${listNames(groupCodes(rest))}`
    : `${people(plan.readerCount)} not in ${listNames(groupCodes(own))}`;
}

/** "92 people in SRI-A read this one" */
export function peopleWho(plan: ServerPlan, plans: readonly ServerPlan[], what: string) {
  const count = plan.travelBatchId ? plan.travellerCount : plan.readerCount;
  return count === 0
    ? `nobody reads ${what}`
    : `${readersOf(plan, plans)} ${count === 1 ? "reads" : "read"} ${what}`;
}

/** The groups a new version of the trip's plan does not reach. */
export function keepTheirOwn(plan: ServerPlan, plans: readonly ServerPlan[]) {
  if (plan.travelBatchId) {
    return `Changes to the trip's plan do not reach ${plan.groupCode}.`;
  }
  const own = plans.filter(({ published, travelBatchId }) => travelBatchId && published);
  if (own.length === 0) {
    return "";
  }
  return `${listNames(groupCodes(own))} ${own.length === 1 ? "keeps its" : "keep their"} own plan.`;
}

/** "version 3 of 20/12/2026 and a draft" */
export function versionOf({ published }: ServerPlan, hasDraft: boolean) {
  if (!published) {
    return "not published yet";
  }
  return `version ${published.version} of ${formatDisplayDate(published.updatedAt)}${hasDraft ? " and a draft" : ""}`;
}

export const planName = (plan: ServerPlan) => plan.groupCode ?? "Whole trip";
