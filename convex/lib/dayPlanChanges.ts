import { type DayPlanDay, type DayPlanStop, numberedDays } from "./dayPlan";

/**
 * What one day plan changes against another: a draft against the published plan, or a Travel
 * Batch's plan against the trip's. Each entry is one thing a person would name, so the length is
 * the number of changes. A stop is the same stop while its id is; a day has no id, so it is matched
 * by its date or, when that explains the plan in fewer changes, by its stops.
 */

export interface ComparedPlan {
  days: readonly DayPlanDay[];
  /** As travellers read it; see `publishedPlanTitle` for a draft that has none. */
  title: string;
}

export type StopField = Exclude<keyof DayPlanStop, "id">;
export type DayField = "date" | "title";

/** A stop and the day it is on. */
export interface PlacedStop {
  date: string | null;
  /** The day's number in its own plan. */
  day: number;
  stop: DayPlanStop;
}

export interface PlacedDay {
  date: string | null;
  day: number;
  /** For a day that was added or removed, the stops that came or went with it; otherwise empty. */
  stops: DayPlanStop[];
  title: string | null;
}

export type DayPlanChange =
  | { after: string; before: string; kind: "changed"; of: "title" }
  | { after: PlacedDay; before: null; kind: "added"; of: "day" }
  | { after: null; before: PlacedDay; kind: "removed"; of: "day" }
  | { after: PlacedDay; before: PlacedDay; fields: DayField[]; kind: "changed"; of: "day" }
  | { after: PlacedStop; before: null; kind: "added"; of: "stop" }
  | { after: null; before: PlacedStop; kind: "removed"; of: "stop" }
  /** `moved`: to another day, or among the same day's stops. `fields` may have changed as well. */
  | {
      after: PlacedStop;
      before: PlacedStop;
      fields: StopField[];
      kind: "changed" | "moved";
      of: "stop";
    };

type NumberedDay = ReturnType<typeof numberedDays<DayPlanDay>>[number];
/** The index of the old day that each new day continues, or null for a new one. */
type DayMatch = (number | null)[];

const STOP_FIELDS = [
  "time",
  "endTime",
  "place",
  "meetingPoint",
  "mapPlace",
  "note",
] as const satisfies readonly StopField[];

const same = (left: string | null, right: string | null) => (left ?? "") === (right ?? "");

const changedFields = (before: DayPlanStop, after: DayPlanStop) =>
  STOP_FIELDS.filter((field) => !same(before[field], after[field]));

const placed = ({ date, day }: NumberedDay, stop: DayPlanStop): PlacedStop => ({ date, day, stop });

const placedDay = ({ date, day, title }: NumberedDay, stops: DayPlanStop[] = []): PlacedDay => ({
  date,
  day,
  stops,
  title,
});

/** Days still unmatched on both sides at the same position are the same day with another date. */
function matchRestByPosition(match: DayMatch, before: readonly NumberedDay[]) {
  const taken = new Set(match);
  return match.map((old, index) =>
    old === null && index < before.length && !taken.has(index) ? index : old
  );
}

function matchByDate(before: readonly NumberedDay[], after: readonly NumberedDay[]) {
  const byDate = new Map(before.flatMap(({ date }, index) => (date ? [[date, index]] : [])));
  return matchRestByPosition(
    after.map(({ date }) => (date ? (byDate.get(date) ?? null) : null)),
    before
  );
}

function matchByStops(before: readonly NumberedDay[], after: readonly NumberedDay[]) {
  const oldDayOf = new Map(
    before.flatMap(({ stops }, index) => stops.map((stop) => [stop.id, index] as const))
  );
  const pairs = after.flatMap(({ stops }, index) => {
    const shared = new Map<number, number>();
    for (const { id } of stops) {
      const old = oldDayOf.get(id);
      if (old !== undefined) {
        shared.set(old, (shared.get(old) ?? 0) + 1);
      }
    }
    return [...shared].map(([old, count]) => ({ count, index, old }));
  });
  const match: DayMatch = after.map(() => null);
  const taken = new Set<number>();
  for (const { index, old } of pairs.sort((a, b) => b.count - a.count || a.index - b.index)) {
    if (match[index] === null && !taken.has(old)) {
      match[index] = old;
      taken.add(old);
    }
  }
  return matchRestByPosition(match, before);
}

/**
 * The stops that kept their order, given the old position of each: the longest run that still
 * rises. A stop that changed anyway counts for less, so an untouched one is not called moved.
 */
function keptInOrder(stops: readonly { changed: boolean; id: string; was: number }[]) {
  const best = stops.map(() => ({ previous: -1, weight: 0 }));
  let last = -1;
  for (const [index, stop] of stops.entries()) {
    for (let earlier = 0; earlier < index; earlier += 1) {
      if (stops[earlier].was < stop.was && best[earlier].weight > best[index].weight) {
        best[index] = { previous: earlier, weight: best[earlier].weight };
      }
    }
    best[index].weight += stop.changed ? 1 : stops.length + 1;
    if (last < 0 || best[index].weight > best[last].weight) {
      last = index;
    }
  }
  const kept = new Set<string>();
  while (last >= 0) {
    kept.add(stops[last].id);
    last = best[last].previous;
  }
  return kept;
}

function changesWith(
  before: readonly NumberedDay[],
  after: readonly NumberedDay[],
  match: DayMatch
): DayPlanChange[] {
  const oldStops = new Map(
    before.flatMap((day, dayIndex) =>
      day.stops.map((stop, was) => [stop.id, { day, dayIndex, stop, was }] as const)
    )
  );
  const newIds = new Set(after.flatMap(({ stops }) => stops.map(({ id }) => id)));
  const removedStops = (day: NumberedDay) => day.stops.filter(({ id }) => !newIds.has(id));
  const continued = new Set(match);

  const inPlan = after.map((day, index): DayPlanChange[] => {
    const oldIndex = match[index];
    const old = oldIndex === null ? null : before[oldIndex];
    const newStops = day.stops.filter(({ id }) => !oldStops.has(id));
    const kept = keptInOrder(
      day.stops.flatMap((stop) => {
        const known = oldStops.get(stop.id);
        return known && known.dayIndex === oldIndex
          ? [{ changed: changedFields(known.stop, stop).length > 0, id: stop.id, was: known.was }]
          : [];
      })
    );
    const stopChanges = day.stops.flatMap((stop): DayPlanChange[] => {
      const known = oldStops.get(stop.id);
      if (!known) {
        return old ? [{ after: placed(day, stop), before: null, kind: "added", of: "stop" }] : [];
      }
      const fields = changedFields(known.stop, stop);
      // A stop given another time takes another place in its day; the time is what changed.
      const moved = known.dayIndex !== oldIndex || !(kept.has(stop.id) || fields.includes("time"));
      return moved || fields.length > 0
        ? [
            {
              after: placed(day, stop),
              before: placed(known.day, known.stop),
              fields,
              kind: moved ? "moved" : "changed",
              of: "stop",
            },
          ]
        : [];
    });
    if (!old) {
      return [
        { after: placedDay(day, newStops), before: null, kind: "added", of: "day" },
        ...stopChanges,
      ];
    }
    const fields = (["date", "title"] as const).filter((field) => !same(old[field], day[field]));
    const dayChanges: DayPlanChange[] =
      fields.length > 0
        ? [{ after: placedDay(day), before: placedDay(old), fields, kind: "changed", of: "day" }]
        : [];
    return [
      ...dayChanges,
      ...stopChanges,
      ...removedStops(old).map(
        (stop): DayPlanChange => ({
          after: null,
          before: placed(old, stop),
          kind: "removed",
          of: "stop",
        })
      ),
    ];
  });

  // A removed day is listed where it was: ahead of the first day that comes after it.
  const removedBefore = after.map((): DayPlanChange[] => []);
  const removedAtEnd: DayPlanChange[] = [];
  for (const [index, day] of before.entries()) {
    if (!continued.has(index)) {
      const next = match.findIndex((old) => old !== null && old > index);
      (removedBefore[next] ?? removedAtEnd).push({
        after: null,
        before: placedDay(day, removedStops(day)),
        kind: "removed",
        of: "day",
      });
    }
  }
  return [
    ...inPlan.flatMap((changes, index) => [...removedBefore[index], ...changes]),
    ...removedAtEnd,
  ];
}

/** In the order of the new plan, the plan's own title first. Empty when nothing differs. */
export function dayPlanChanges(before: ComparedPlan, after: ComparedPlan): DayPlanChange[] {
  const oldDays = numberedDays(before.days);
  const newDays = numberedDays(after.days);
  const byDate = changesWith(oldDays, newDays, matchByDate(oldDays, newDays));
  const byStops = changesWith(oldDays, newDays, matchByStops(oldDays, newDays));
  const title: DayPlanChange[] = same(before.title, after.title)
    ? []
    : [{ after: after.title, before: before.title, kind: "changed", of: "title" }];
  return [...title, ...(byStops.length < byDate.length ? byStops : byDate)];
}

/** The title a plan is published under: its own or, left empty, the trip's. */
export function publishedPlanTitle(
  title: string,
  job: { clientName: string; destination?: string | null }
) {
  return title || job.destination || job.clientName;
}
