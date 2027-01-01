import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { groupDates } from "../customerApp";
import {
  type FlightLegRow,
  type FlightRow,
  flightLegs,
  flightsValidator,
} from "../lib/customerTripDetails";
import { journeyOf, MAX_FLIGHTS, MAX_LEGS, minutesOf } from "../lib/travellerFlights";
import { type ImportGroup, importedFlight, importedLegs, replacedLegs } from "./flightImportRows";
import type { CommitFlightImportArgs } from "./flightImports";
import { resolveImportTravelBatchId } from "./importProcessor";
import { PERMISSIONS, requireStaff } from "./lib";
import { isTravelling } from "./lib/travellerCounting";
import { mapInBoundedBatches } from "./paginationPolicy";
import {
  loadWritableJob,
  type TravellerGroupScope,
  travellerInGroupScope,
} from "./tourManagerGroupScope";
import { legsReader, readFlightLegs, readFlightRecords, viewsOf } from "./tripFlightViews";

/**
 * What a flight sheet changes for travellers with a booked flight. Staff are asked first, and the
 * upload is refused until its changes are the ones they answered about. Asked is whenever a booked
 * flight itself changes, and whenever the app of anybody on one would show something else: another
 * flight of theirs, or none because two no longer connect. The app's own rule decides that, on the
 * trip as it is and as the sheet would leave it. The question lists the flights that read otherwise
 * after the upload, and apart from them the flights that leave an app or come into one.
 */

const MAX_TRAVELLERS = 2000;
const MAX_BATCHES = 200;

type Ctx = MutationCtx | QueryCtx;

const itineraryValidator = v.object({
  /** The code of its Travel Batch; null for a flight of the whole trip. */
  group: v.union(v.string(), v.null()),
  legs: v.array(flightsValidator.element.omit("id")),
});
/** Null when some are not the reader's to count, or there is too much to read. */
const travellerCount = v.union(v.number(), v.null());
const moveValidator = v.union(v.literal("comes"), v.literal("leaves"), v.literal("moves"));
export const bookedFlightChangesValidator = v.union(
  v.null(),
  v.object({
    /**
     * What else travellers with a booking see: flights that leave their app, come into it, or show on
     * another day or in another place there. The last two only when `flights` does not list them.
     * Null when there is too much to read.
     */
    apps: v.union(
      v.null(),
      v.array(
        v.object({
          change: moveValidator,
          id: v.string(),
          name: v.string(),
          /** For a flight that leaves: the flights of that day it gives way to. */
          sameDayAs: v.array(v.string()),
          travellers: travellerCount,
        })
      )
    ),
    /** The flights that read otherwise than now. */
    flights: v.array(
      v.object({
        becomes: itineraryValidator,
        id: v.string(),
        name: v.string(),
        /** Null for a flight the sheet adds. */
        now: v.union(itineraryValidator, v.null()),
        /** Travellers with a booking who have this flight in their app, before or after. */
        travellers: travellerCount,
      })
    ),
    /** All of this in one word: what the person who accepts it has seen. */
    key: v.string(),
  })
);

type Itinerary = typeof itineraryValidator.type;
type Leg = Itinerary["legs"][number];

const sameWords = (left: string | null, right: string | null) =>
  (left ?? "").replace(/\s+/g, "").toLowerCase() ===
  (right ?? "").replace(/\s+/g, "").toLowerCase();
/** What a time says beside the clock: "10:00 IST" is not "10:00 WITA". */
const besideClock = (time: string | null) =>
  (time ?? "").replace(/[ap]\.?\s?m\b/gi, "").replace(/[^a-z]/gi, "");
function sameTime(left: string | null, right: string | null) {
  const [one, other] = [minutesOf(left), minutesOf(right)];
  return one === null || other === null
    ? sameWords(left, right)
    : one === other && sameWords(besideClock(left), besideClock(right));
}
/** Whether two legs tell a traveller the same. "0240" is "02:40", but "BOM" is not "Mumbai (BOM)". */
const sameLeg = (left: Leg, right: Leg | undefined) =>
  right !== undefined &&
  sameWords(left.from, right.from) &&
  sameWords(left.to, right.to) &&
  left.date === right.date &&
  sameWords(left.dateLabel, right.dateLabel) &&
  sameTime(left.departTime, right.departTime) &&
  sameTime(left.arriveTime, right.arriveTime) &&
  sameWords(left.airline, right.airline) &&
  sameWords(left.flightNumber, right.flightNumber);
const sameLegs = (left: readonly Leg[], right: readonly Leg[]) =>
  left.length === right.length && left.every((leg, index) => sameLeg(leg, right[index]));

type LegRow = FlightLegRow & { flightGroupId: string; importKey: string };
interface SavedFlight {
  flight: FlightRow;
  legs: readonly LegRow[];
}
/** One flight of the sheet, as it is saved (null when it is new) and as the upload would save it. */
interface Planned {
  after: SavedFlight;
  name: string;
  now: SavedFlight | null;
}

/** The flight saved under a sheet group's key; null for a group the upload itself refuses. */
async function savedFlight(
  ctx: Ctx,
  jobCardId: Id<"jobCards">,
  scope: TravellerGroupScope,
  group: ImportGroup
) {
  const travelBatchId = await resolveImportTravelBatchId(ctx, jobCardId, group).catch(() => null);
  if (travelBatchId === null || !travellerInGroupScope(scope, { travelBatchId })) {
    return null;
  }
  const fields = importedFlight(group, travelBatchId);
  const flight = await ctx.db
    .query("flightGroups")
    .withIndex("by_jobCardId_importKey", (q) =>
      q.eq("jobCardId", jobCardId).eq("importKey", fields.importKey)
    )
    .first();
  if (flight && !travellerInGroupScope(scope, flight)) {
    return null;
  }
  const legs = flight
    ? await ctx.db
        .query("flightSegments")
        .withIndex("by_flightGroupId", (q) => q.eq("flightGroupId", flight._id))
        .take(MAX_LEGS + 1)
    : [];
  return { fields, flight, group, legs };
}

/** What the upload makes of each flight. Of two groups with one key the last is what is left. */
async function plannedFlights(
  ctx: Ctx,
  jobCardId: Id<"jobCards">,
  scope: TravellerGroupScope,
  groups: readonly ImportGroup[]
): Promise<Planned[]> {
  const read = await mapInBoundedBatches(groups, (group) =>
    savedFlight(ctx, jobCardId, scope, group)
  );
  const planned = new Map<string, Planned>();
  for (const { fields, flight, group, legs } of read.filter((row) => row !== null)) {
    const key = fields.importKey;
    const flightGroupId: string = flight?._id ?? `new ${key}`;
    const before = planned.get(key)?.after.legs ?? legs;
    const { written } = replacedLegs<LegRow>(importedLegs(group), before);
    const kept = new Map<string, LegRow>();
    for (const [index, { fields: leg, saved }] of written.entries()) {
      const id = saved?._id ?? `${flightGroupId} ${index}`;
      kept.set(id, { ...leg, _id: id, flightGroupId });
    }
    planned.set(key, {
      after: { flight: { ...fields, _id: flightGroupId }, legs: [...kept.values()] },
      name: flight?.name ?? fields.name,
      now: flight && { flight, legs },
    });
  }
  return [...planned.values()];
}

const legWords = ({ legs }: SavedFlight) =>
  legs.map((leg) => [
    leg.segmentIndex,
    leg.dateLabel,
    leg.airline,
    leg.flightNumber,
    leg.origin,
    leg.departTime ?? "",
    leg.destination,
    leg.arriveTime ?? "",
  ]);
const flightWords = (saved: SavedFlight) => {
  const { airline, departureDate, flightNumber, route, travelBatchId } = saved.flight;
  return [airline, departureDate, flightNumber, route, travelBatchId ?? "", legWords(saved)];
};
/** Letter for letter what is saved: such a flight changes nothing for anybody. */
const isUntouched = ({ after, now }: Planned) =>
  now !== null && JSON.stringify(flightWords(now)) === JSON.stringify(flightWords(after));

async function itinerary(ctx: Ctx, job: Doc<"jobCards">, { flight, legs }: SavedFlight) {
  const batch = flight.travelBatchId
    ? await ctx.db.get("travelBatches", flight.travelBatchId)
    : null;
  const tripStart = groupDates(job, batch).travelStartDate ?? undefined;
  return {
    group: batch?.batchCode ?? null,
    legs: flightLegs(flight, legs, tripStart).map(({ id: _id, ...leg }) => leg),
  };
}

/** The trip's flights, legs, Travel Batches and travellers; null when there are more than are read. */
async function readTrip(ctx: Ctx, job: Doc<"jobCards">) {
  const [flightGroups, segments, batches, travellers] = await Promise.all([
    ctx.db
      .query("flightGroups")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
      .take(MAX_FLIGHTS + 1),
    readFlightLegs(ctx, job._id),
    ctx.db
      .query("travelBatches")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
      .take(MAX_BATCHES + 1),
    ctx.db
      .query("travellers")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
      .take(MAX_TRAVELLERS + 1),
  ]);
  const whole =
    flightGroups.length <= MAX_FLIGHTS &&
    segments.length <= MAX_LEGS &&
    batches.length <= MAX_BATCHES &&
    travellers.length <= MAX_TRAVELLERS;
  return whole ? { batches, flightGroups, job, segments, travellers } : null;
}

type Trip = NonNullable<Awaited<ReturnType<typeof readTrip>>>;
type Records = NonNullable<Awaited<ReturnType<typeof readFlightRecords>>["records"]>;

/** The trip's flights and legs as the upload would leave them. */
function afterImport({ flightGroups, segments, ...trip }: Trip, planned: readonly Planned[]) {
  const rows = new Map(planned.map(({ after }) => [after.flight._id, after]));
  const saved = new Set<string>(flightGroups.map(({ _id }) => _id));
  const flights: FlightRow[] = [
    ...flightGroups.map((flight) => rows.get(flight._id)?.flight ?? flight),
    ...planned.flatMap(({ after }) => (saved.has(after.flight._id) ? [] : [after.flight])),
  ];
  return {
    ...trip,
    flightGroups: flights,
    segments: [
      ...segments.filter(({ flightGroupId }) => !rows.has(flightGroupId)),
      ...planned.flatMap(({ after }) => after.legs),
    ],
  };
}

type State = Pick<Trip, "batches" | "job"> & {
  flightGroups: readonly FlightRow[];
  segments: readonly (FlightLegRow & { flightGroupId: string })[];
};

/**
 * The travellers with a booked flight, each with the flights in their app before and after, and
 * whether it would show them anything else.
 */
function appsOnBookings(trip: Trip, after: State, records: Records) {
  const onBookings = trip.travellers.filter(({ _id }) => records.known.has(_id));
  const [apps, appsAfter] = [trip, after].map((state) => {
    const views = viewsOf<FlightRow>(state, onBookings, records);
    const legsFor = legsReader<FlightRow>(state);
    return onBookings.map(({ _id, travelBatchId }) => {
      const known = records.known.get(_id) ?? new Set<string>();
      const shown = views.get(_id)?.shown ?? [];
      const legsOf = legsFor(travelBatchId);
      return {
        legs: journeyOf(shown, known, legsOf),
        shown: new Map(shown.map((flight) => [flight._id, legsOf(flight)])),
      };
    });
  });
  return onBookings.map((traveller, index) => {
    const [before, then] = [apps[index], appsAfter[index]];
    const known: ReadonlySet<string> = records.known.get(traveller._id) ?? new Set<string>();
    const [had, has] = [before.shown, then.shown];
    const stays = [...had.keys()].filter((id) => has.has(id));
    return {
      comes: [...has.keys()].filter((id) => !had.has(id)),
      /** A day without a year is another day for a group that travels in another year. */
      differs: stays.filter((id) => !sameLegs(had.get(id) ?? [], has.get(id) ?? [])),
      flights: new Set([...known, ...had.keys(), ...has.keys()]),
      isChanged: !sameLegs(before.legs, then.legs),
      known,
      leaves: [...had.keys()].filter((id) => !has.has(id)),
      stays,
      traveller,
    };
  });
}
type App = ReturnType<typeof appsOnBookings>[number];

/**
 * The other flights with a day of this one that can keep it from a traveller: their own booked ones,
 * and for a guess whatever else could be guessed.
 */
function dayReader(state: State) {
  const legsFor = legsReader<FlightRow>(state);
  const found = new Map<string, string[]>();
  return ({ known, traveller: { travelBatchId } }: App, id: string) => {
    const key = [id, travelBatchId, ...[...known].sort()].join(" ");
    const legsOf = legsFor(travelBatchId);
    const daysOf = (flight: FlightRow) => [
      flight.departureDate,
      ...legsOf(flight).flatMap(({ date }) => date ?? []),
    ];
    const days = new Set(state.flightGroups.flatMap((row) => (row._id === id ? daysOf(row) : [])));
    const sameDay =
      found.get(key) ??
      state.flightGroups
        .filter(
          (flight) =>
            flight._id !== id &&
            (known.has(flight._id) ||
              (!known.has(id) &&
                (!flight.travelBatchId || flight.travelBatchId === travelBatchId))) &&
            daysOf(flight).some((day) => days.has(day))
        )
        .map(({ _id }) => _id);
    found.set(key, sameDay);
    return sameDay;
  };
}

type Move = typeof moveValidator.type;

/** What an app shows otherwise, flight by flight; of flights that only change places, all of them. */
function movesIn(app: App, changed: ReadonlySet<string>): [Move, string][] {
  const { comes, differs, leaves, stays } = app;
  const isSaid = [...comes, ...leaves, ...differs, ...stays.filter((id) => changed.has(id))].length;
  return [
    ...leaves.map((id): [Move, string] => ["leaves", id]),
    ...comes.map((id): [Move, string] => ["comes", id]),
    ...(isSaid ? differs : stays).map((id): [Move, string] => ["moves", id]),
  ];
}

/**
 * The flights the apps show otherwise, and who has that. A flight leaves for one of its days:
 * `others` are the flights of the sheet that have that day too, or else any that do.
 */
function movesOf(
  reached: readonly App[],
  [trip, after]: readonly [State, State],
  changed: ReadonlySet<string>
) {
  const [daysNow, daysAfter] = [dayReader(trip), dayReader(after)];
  const moves = new Map<string, { change: Move; id: string; others: Set<string>; who: App[] }>();
  for (const app of reached) {
    for (const [change, id] of movesIn(app, changed)) {
      const sameDay = (change === "leaves" ? daysAfter : daysNow)(app, id);
      const ofTheSheet = sameDay.filter((other) => changed.has(other));
      const key = `${change} ${id}`;
      const move = moves.get(key) ?? { change, id, others: new Set(), who: [] };
      move.who.push(app);
      for (const other of ofTheSheet.length > 0 ? ofTheSheet : sameDay) {
        move.others.add(other);
      }
      moves.set(key, move);
    }
  }
  return [...moves.values()];
}

/** Everything these groups change for travellers with a booked flight; null when nothing is. */
async function bookedFlightChanges(
  ctx: Ctx,
  { job, scope }: { job: Doc<"jobCards">; scope: TravellerGroupScope },
  groups: readonly ImportGroup[]
): Promise<typeof bookedFlightChangesValidator.type> {
  const planned = await plannedFlights(ctx, job._id, scope, groups);
  if (planned.every(isUntouched)) {
    return null;
  }
  const { records } = await readFlightRecords(ctx, job._id);
  if (records && records.booked.size === 0 && records.known.size === 0) {
    return null;
  }
  const [trip, itineraries] = await Promise.all([
    readTrip(ctx, job),
    mapInBoundedBatches(planned, async ({ after, name, now }) => {
      const [before, becomes] = await Promise.all([
        now && itinerary(ctx, job, now),
        itinerary(ctx, job, after),
      ]);
      const isChanged = !(
        before &&
        now?.flight.travelBatchId === after.flight.travelBatchId &&
        sameLegs(before.legs, becomes.legs)
      );
      return { becomes, id: after.flight._id, isChanged, name, now: before };
    }),
  ]);
  const changed = itineraries.filter(({ isChanged }) => isChanged);
  if (!(trip && records)) {
    // Too much to read: every flight that changes is asked about, without a number.
    const flights = changed.map(({ becomes, id, name, now }) => ({
      becomes,
      id,
      name,
      now,
      travellers: null,
    }));
    return { apps: null, flights, key: JSON.stringify(flights) };
  }
  const then = afterImport(trip, planned);
  const apps = appsOnBookings(trip, then, records);
  const reached = apps.filter(({ isChanged }) => isChanged);
  const moves = movesOf(reached, [trip, then], new Set(changed.map(({ id }) => id)));
  const concerned = new Set<string>([
    ...records.booked,
    ...[...records.known.values()].flatMap((flights) => [...flights]),
    ...reached.flatMap(({ flights }) => [...flights]),
    ...moves.flatMap(({ others }) => [...others]),
  ]);
  const asked = changed.filter(({ id }) => concerned.has(id));
  if (asked.length === 0 && reached.length === 0) {
    return null;
  }
  const count = (some: readonly App[]) =>
    some.every(({ traveller }) => travellerInGroupScope(scope, traveller))
      ? some.filter(({ traveller }) => isTravelling(traveller)).length
      : null;
  const names = new Map<string, string>([
    ...trip.flightGroups.map(({ _id, name }) => [_id, name] as const),
    ...itineraries.map(({ id, name }) => [id, name] as const),
  ]);
  const nameOf = (id: string) => names.get(id) ?? "";
  const listed = new Set(asked.map(({ id }) => id));
  const seen = {
    apps: moves
      .filter(({ change, id }) => change === "leaves" || !listed.has(id))
      .map(({ change, id, others, who }) => ({
        change,
        id,
        name: nameOf(id),
        sameDayAs:
          change === "leaves"
            ? [...others].map(nameOf).sort((left, right) => left.localeCompare(right))
            : [],
        travellers: count(who),
      }))
      .sort(
        (left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id)
      ),
    flights: asked.map(({ becomes, id, name, now }) => ({
      becomes,
      id,
      name,
      now,
      travellers: count(apps.filter(({ flights }) => flights.has(id))),
    })),
  };
  return { ...seen, key: JSON.stringify(seen) };
}

/** What the import preview asks about; nothing for a Job Card the person may not write to. */
export async function listBookedFlightChangesHandler(ctx: QueryCtx, args: CommitFlightImportArgs) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TICKETING);
  const writable = await loadWritableJob(ctx, access, args.jobCardId);
  return writable ? await bookedFlightChanges(ctx, writable, args.groups) : null;
}

/** Refuses an upload that changes a booked flight otherwise than the person has seen and accepted. */
export async function assertBookedChangesAccepted(
  ctx: MutationCtx,
  writable: { job: Doc<"jobCards">; scope: TravellerGroupScope },
  groups: readonly ImportGroup[],
  accepted: string | undefined
) {
  const changes = await bookedFlightChanges(ctx, writable, groups);
  if (changes && changes.key !== accepted) {
    throw new ConvexError(
      "Bookings use flights that this file changes. Check them under “What will change”, tick the box, then upload again. If no box is there, reload the page."
    );
  }
}
