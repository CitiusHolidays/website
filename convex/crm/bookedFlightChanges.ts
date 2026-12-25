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
import { isTravelling } from "./fieldSync";
import { type ImportGroup, importedFlight, importedLegs, replacedLegs } from "./flightImportRows";
import type { CommitFlightImportArgs } from "./flightImports";
import { resolveImportTravelBatchId } from "./importProcessor";
import { PERMISSIONS, requireStaff } from "./lib";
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
 * trip as it is and as the sheet would leave it.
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
export const bookedFlightChangesValidator = v.union(
  v.null(),
  v.object({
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
    /** Travellers with a booking whose app will show fewer flights than now. */
    losing: travellerCount,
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

/**
 * The travellers with a booked flight, each with the flights in their app before and after, and
 * whether it would show them anything else.
 */
function appsOnBookings(trip: Trip, planned: readonly Planned[], records: Records) {
  const onBookings = trip.travellers.filter(({ _id }) => records.known.has(_id));
  const [apps, appsAfter] = [trip, afterImport(trip, planned)].map((state) => {
    const views = viewsOf<FlightRow>(state, onBookings, records);
    const legsFor = legsReader<FlightRow>(state);
    return onBookings.map(({ _id, travelBatchId }) => {
      const known = records.known.get(_id) ?? new Set<string>();
      const shown = views.get(_id)?.shown ?? [];
      return { legs: journeyOf(shown, known, legsFor(travelBatchId)), shown };
    });
  });
  return onBookings.map((traveller, index) => {
    const [before, after] = [apps[index], appsAfter[index]];
    return {
      flights: new Set<string>([
        ...(records.known.get(traveller._id) ?? []),
        ...[...before.shown, ...after.shown].map(({ _id }) => _id),
      ]),
      isChanged: !sameLegs(before.legs, after.legs),
      isLosing: after.shown.length < before.shown.length,
      traveller,
    };
  });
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
  const apps = trip && records ? appsOnBookings(trip, planned, records) : null;
  const reached = apps?.filter(({ isChanged }) => isChanged) ?? [];
  const booked = new Set<string>([
    ...(records?.booked ?? []),
    ...[...(records?.known.values() ?? [])].flatMap((flights) => [...flights]),
    ...reached.flatMap(({ flights }) => [...flights]),
  ]);
  // Too much to read, or an app that changes through none of its own flights: all are asked about.
  const named = apps && reached.every((app) => changed.some(({ id }) => app.flights.has(id)));
  const everything = changed.length > 0 ? changed : itineraries;
  const asked = named ? changed.filter(({ id }) => booked.has(id)) : everything;
  if (asked.length === 0) {
    return null;
  }
  const count = (some: NonNullable<typeof apps>) =>
    apps && some.every(({ traveller }) => travellerInGroupScope(scope, traveller))
      ? some.filter(({ traveller }) => isTravelling(traveller)).length
      : null;
  const seen = {
    flights: asked.map(({ becomes, id, name, now }) => ({
      becomes,
      id,
      name,
      now,
      travellers: count(apps?.filter(({ flights }) => flights.has(id)) ?? []),
    })),
    losing: count(reached.filter(({ isLosing }) => isLosing)),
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
