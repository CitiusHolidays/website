import { ConvexError, type Infer, v } from "convex/values";
import { calendarDayMs } from "../crm/referenceTimePolicy";

/**
 * A trip's day plan: days, and the stops of each day. Operations write it on the Job Card; the
 * customer app, Citius Connect and the website read the published one.
 *
 * `dayPlanText` writes the same plan as the text the installed apps already read, one line per day.
 * It avoids what their reader would take for something else: a full stop or a line break inside a
 * stop starts a new stop there.
 */

const MAX_DAYS = 60;
const MAX_STOPS = 400;
const DAY_MS = 86_400_000;
const TEXT_LIMITS = {
  changeNote: 300,
  mapPlace: 160,
  meetingPoint: 160,
  note: 500,
  place: 160,
  title: 120,
} as const;
const TEXT_LABELS = {
  changeNote: "The note about what changed",
  mapPlace: "A place on the map",
  meetingPoint: "A meeting point",
  note: "A stop's note",
  place: "A place",
  title: "A title",
} satisfies Record<TextField, string>;
type TextField = keyof typeof TEXT_LIMITS;

const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const STOP_ID = /^[A-Za-z0-9_-]{1,64}$/;
const WHITESPACE = /\s+/g;
/** A full stop followed by a new sentence. "St. Mary's" and "approx. 3 hours" are not that. */
const SENTENCE_END = /(?<!\b(?:approx|dr|mr|mrs|ms|mt|no|opp|rd|st|vs))[.!?]+\s+/gi;
const TRAILING_STOPS = /[\s,;:.]+$/;

const nullableString = v.union(v.string(), v.null());

export const dayPlanStopValidator = v.object({
  endTime: nullableString,
  /** Stays the same across versions while the stop does. */
  id: v.string(),
  /** Words for a maps search; null offers no map. */
  mapPlace: nullableString,
  meetingPoint: nullableString,
  note: nullableString,
  place: v.string(),
  time: nullableString,
});

/** A day as it is stored; the apps also get its number. */
export const dayPlanDayValidator = v.object({
  date: nullableString,
  stops: v.array(dayPlanStopValidator),
  title: nullableString,
});

export type DayPlanDay = Infer<typeof dayPlanDayValidator>;
export type DayPlanStop = Infer<typeof dayPlanStopValidator>;

function cleanText(value: string, field: TextField) {
  const text = value.replace(WHITESPACE, " ").trim();
  if (text.length > TEXT_LIMITS[field]) {
    throw new ConvexError(`${TEXT_LABELS[field]} can have up to ${TEXT_LIMITS[field]} characters`);
  }
  return text;
}

function optionalText(value: string | null, field: TextField) {
  return value === null ? null : cleanText(value, field) || null;
}

export const cleanPlanTitle = (value: string) => cleanText(value, "title");
export const cleanChangeNote = (value: string | undefined) => cleanText(value ?? "", "changeNote");

function utcTime(date: string) {
  return calendarDayMs(date);
}

function cleanClock(value: string | null) {
  const time = value?.trim();
  if (!time) {
    return null;
  }
  if (!CLOCK.test(time)) {
    throw new ConvexError("Write times as 09:30");
  }
  return time;
}

function cleanStop(stop: DayPlanStop): DayPlanStop {
  const time = cleanClock(stop.time);
  const endTime = cleanClock(stop.endTime);
  if (endTime && !time) {
    throw new ConvexError("Add a start time before an end time");
  }
  return {
    endTime,
    id: stop.id,
    mapPlace: optionalText(stop.mapPlace, "mapPlace"),
    meetingPoint: optionalText(stop.meetingPoint, "meetingPoint"),
    note: optionalText(stop.note, "note"),
    place: cleanText(stop.place, "place"),
    time,
  };
}

/** The days as they may be stored. A draft may still have gaps; see `assertPublishable`. */
export function cleanDays(days: readonly DayPlanDay[]): DayPlanDay[] {
  const ids = days.flatMap((day) => day.stops.map((stop) => stop.id));
  if (days.length > MAX_DAYS || ids.length > MAX_STOPS) {
    throw new ConvexError(`A plan holds up to ${MAX_DAYS} days and ${MAX_STOPS} stops`);
  }
  if (new Set(ids).size !== ids.length || !ids.every((id) => STOP_ID.test(id))) {
    throw new ConvexError("This plan has two stops with the same id. Reload it and try again.");
  }
  return days.map((day) => {
    const date = day.date?.trim() || null;
    if (date && utcTime(date) === null) {
      throw new ConvexError("Choose a valid date for each day");
    }
    return { date, stops: day.stops.map(cleanStop), title: optionalText(day.title, "title") };
  });
}

/** What keeps a draft from being published, in words for the person writing it. */
export function assertPublishable(days: readonly DayPlanDay[]) {
  if (days.length === 0) {
    throw new ConvexError("Add at least one day before publishing");
  }
  const undated = days.findIndex((day) => !day.date);
  if (undated >= 0) {
    throw new ConvexError(`Day ${undated + 1} has no date`);
  }
  if (days.some((day, index) => index > 0 && (day.date ?? "") <= (days[index - 1]?.date ?? ""))) {
    throw new ConvexError("Put the days in date order, one entry for each date");
  }
  for (const { day, stops, title } of numberedDays(days)) {
    if (stops.some((stop) => !stop.place)) {
      throw new ConvexError(`Day ${day} has a stop with no place`);
    }
    if (stops.length === 0 && !title) {
      throw new ConvexError(`Day ${day} is empty. Add a stop, or a title such as "Free day".`);
    }
  }
}

/** The days with their numbers. A date left out of the plan still counts: 11, then 13 December is day 1, then day 3. */
export function numberedDays<Day extends Pick<DayPlanDay, "date">>(days: readonly Day[]) {
  const first = days[0]?.date ? utcTime(days[0].date) : null;
  return days.map((day, index) => {
    const time = day.date ? utcTime(day.date) : null;
    return {
      ...day,
      day: first === null || time === null ? index + 1 : Math.round((time - first) / DAY_MS) + 1,
    };
  });
}

/** Text that stays one stop for the installed apps' reader. */
function oneSentence(text: string) {
  return text.replace(SENTENCE_END, ", ").replace(TRAILING_STOPS, "");
}

function capitalised(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const titleLine = (title: string) => `${capitalised(oneSentence(title))}\n`;

/** `who` stands between the time and the place, so a reader that splits the line at its times keeps it. */
function stopText({ endTime, meetingPoint, note, place, time }: PlanStop, who = "") {
  const clock = time ? `${time}${endTime ? `–${endTime}` : ""} ` : "";
  const details = [
    note ? oneSentence(note) : "",
    meetingPoint ? `meet at ${oneSentence(meetingPoint)}` : "",
  ].filter(Boolean);
  const said = capitalised(oneSentence(place));
  return `${clock}${who}${said}${details.length > 0 ? `: ${details.join(", ")}` : ""}.`;
}

type PlanStop = Omit<DayPlanStop, "id" | "mapPlace">;

/** A Travel Batch's own plan, named by its code beside the trip's. */
interface GroupDays {
  code: string;
  days: readonly DayPlanDay[];
}

/** After every timed stop: a line that opens with a time is the one Citius Connect lists by stop. */
const NO_TIMED_STOPS = "24:00";

/**
 * A day's stops with the time each belongs to: its own, or that of the stop it follows. A day's
 * title is its only words when it has no stops; with stops an app would show it as one.
 */
function placedStops({ stops, title }: DayPlanDay) {
  let at = stops.length > 0 ? "" : NO_TIMED_STOPS;
  const all: PlanStop[] =
    stops.length > 0
      ? [...stops]
      : [{ endTime: null, meetingPoint: null, note: null, place: title ?? "", time: null }];
  return all.map((stop) => {
    at = stop.time && stop.time > at ? stop.time : at;
    return { at, stop };
  });
}

/**
 * One day of the trip's plan and of the groups' own. What all of them say stands once and bare;
 * any other stop says whose it is, or whose it is not: "08:30 Not B02: Coaches leave. 09:30 B02:
 * Coaches leave."
 */
function dayWords(
  trip: DayPlanDay | undefined,
  groups: readonly (GroupDays & { date: string | null })[]
) {
  const plans = [
    { code: null, day: trip },
    ...groups.map(({ code, date, days }) => ({ code, day: days.find((day) => day.date === date) })),
  ];
  const said = new Map<string, { at: string; by: Set<string | null>; stop: PlanStop }>();
  for (const { code, day } of plans) {
    let previous = "";
    for (const { at, stop } of day ? placedStops(day) : []) {
      // A stop without a time is the same one only after the same stop.
      let key = stop.time ? stopText(stop) : `${previous}${stopText(stop)}`;
      while (said.get(key)?.by.has(code)) {
        key += "+";
      }
      previous = key;
      const known = said.get(key);
      if (known) {
        known.by.add(code);
      } else {
        said.set(key, { at, by: new Set([code]), stop });
      }
    }
  }
  return [...said.values()]
    .sort((a, b) => Number(a.at > b.at) - Number(a.at < b.at))
    .map(({ by, stop }) => {
      if (!by.has(null)) {
        return stopText(stop, `${[...by].join(", ")}: `);
      }
      return stopText(stop, notFor(groups.filter(({ code }) => !by.has(code))));
    })
    .join(" ");
}

const byDate = (a: { date: string | null }, b: { date: string | null }) =>
  (a.date ?? "").localeCompare(b.date ?? "");

function notFor(groups: readonly { code: string }[]) {
  return groups.length > 0 ? `Not ${groups.map(({ code }) => code).join(", ")}: ` : "";
}

/**
 * The plan as the text installed apps read: `Day 3 (2026-12-11): 08:30 Coaches leave Srinagar.`
 * With `groups`, also where their own plans differ from it, matched by date. A day only a group has
 * is counted from the trip's first day, or by the group's own number when it comes before that.
 * `withTitles` is for the Travel Account, never for the apps: a day's title stands on its own line
 * before its stops.
 */
export function dayPlanText(
  days: readonly DayPlanDay[],
  groups: readonly GroupDays[] = [],
  { withTitles = false } = {}
) {
  const tripDates = new Set(days.map(({ date }) => date));
  const groupsOnly = new Map(
    groups
      .flatMap((group) => numberedDays(group.days))
      .filter(({ date }) => !tripDates.has(date))
      .map((day) => [day.date, { date: day.date, ownNumber: day.day }])
  );
  const numbered = numberedDays([
    ...days.map((trip) => ({ date: trip.date, ownNumber: 1, trip })),
    ...[...groupsOnly.values()].sort(byDate).map((day) => ({ ...day, trip: undefined })),
  ]);
  return numbered
    .sort(byDate)
    .map(({ date, day, ownNumber, trip }) => {
      const words = dayWords(
        trip,
        groups.map((group) => ({ ...group, date }))
      );
      const title = withTitles && trip?.title && trip.stops.length > 0 ? titleLine(trip.title) : "";
      return `Day ${day > 0 ? day : ownNumber}${date ? ` (${date})` : ""}: ${title}${words}`;
    })
    .join("\n");
}

/**
 * The days as the Arrival Pack sets them, in the order and with the words of the text above. Each stop's
 * time stands apart, so nobody has to find days or times in the words again.
 */
export function dayPlanForPack(days: readonly DayPlanDay[]) {
  return numberedDays(days)
    .sort(byDate)
    .map(({ date, day, stops, title }) => ({
      date,
      day,
      stops: stops.map((stop) => ({
        text: stopText({ ...stop, endTime: null, time: null }),
        time: stop.time && `${stop.time}${stop.endTime ? `\u2013${stop.endTime}` : ""}`,
      })),
      title: title && capitalised(oneSentence(title)),
    }));
}

/** Where the installed apps' reader starts a day: "Day 2:", "Day 4-5 (7 Dec) -", "Day 1 arrival". */
const DAY_OPENING =
  /^([-•*·\s]*day\s*\d{1,3}(?:\s*[-–]\s*\d{1,3}(?!\d|[:.]\d))?(?:\s*[([][^)\]]*[)\]])?)\s*[:.)\-–—]?\s*/i;
/** And where it finds one inside a line: "Day 1: Arrive. Day 2: Fort." */
const NEXT_DAY = /([.;!?])\s+(?=day\s*\d{1,3}\s*(?:[([]|[:\-–—)]))/gi;

const LINE_END = /(?<=.)$/gm;

/** Free text from before day plans, each of its days saying whose it is not. */
function textNotFor(text: string, groups: readonly { code: string }[]) {
  const who = notFor(groups);
  return text
    .trim()
    .replace(NEXT_DAY, "$1\n")
    .split("\n")
    .map((line, index) => {
      const opening = DAY_OPENING.exec(line);
      if (opening) {
        return `${opening[1]}: ${who}${line.slice(opening[0].length)}`;
      }
      return index === 0 && line ? `${who}${line}` : line;
    })
    .join("\n");
}

/** A published plan; one from before day plans is text without days. */
interface WrittenPlan {
  content: string;
  days?: readonly DayPlanDay[];
}

/**
 * The trip's plan for someone who looks after groups with plans of their own, so that no group is
 * given the trip's times as its own. Plans that are only text cannot be compared: the trip's then
 * stands apart from the groups' days, and a group's is with the office.
 */
export function planTextWithGroups(
  trip: WrittenPlan,
  groups: readonly (WrittenPlan & { code: string })[]
) {
  const own = groups.filter(({ content }) => content !== trip.content);
  if (own.length === 0) {
    return trip.content;
  }
  const withOffice = own.flatMap(({ code, days }) =>
    days ? [] : [`${code} has its own plan: ask the office for it.`]
  );
  if (trip.days) {
    const compared = own.map(({ code, days }) => ({ code, days: days ?? [] }));
    return [...withOffice, dayPlanText(trip.days, compared)].join("\n");
  }
  const tripText = textNotFor(trip.content, own);
  // Connect's Today shows one line for a date, the group's: it points everyone else to the text.
  const elsewhere = tripText && ` ${notFor(own)}see the trip's text.`;
  const groupDays = dayPlanText(
    [],
    own.flatMap(({ code, days }) => (days ? [{ code, days }] : []))
  ).replace(LINE_END, elsewhere);
  // Words before the first day would join a day above them; days are found from the top.
  const parts = DAY_OPENING.test(tripText) ? [groupDays, tripText] : [tripText, groupDays];
  return [...withOffice, ...parts].filter(Boolean).join("\n");
}
