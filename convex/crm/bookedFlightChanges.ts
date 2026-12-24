import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { groupDates } from "../customerApp";
import { flightDate } from "../lib/customerTripDetails";
import { isSamePlace, minutesOf } from "../lib/travellerFlights";
import { isTravelling } from "./fieldSync";
import type { CommitFlightImportArgs } from "./flightImports";
import { flightGroupImportKey, resolveImportTravelBatchId } from "./importProcessor";
import { PERMISSIONS, requireStaff } from "./lib";
import { mapInBoundedBatches } from "./paginationPolicy";
import {
  loadWritableJob,
  type TravellerGroupScope,
  travellerInGroupScope,
} from "./tourManagerGroupScope";
import { readFlightRecords } from "./tripFlightViews";

/**
 * The booked flights a sheet would change: another stop, day, time, flight number or group for
 * travellers who already read the flight in their app. Staff are asked first, and the upload is
 * refused until its changes are the ones they answered about.
 */

const MAX_TRAVELLERS = 2000;
const MAX_LEGS = 200;

type Ctx = MutationCtx | QueryCtx;
type ImportGroup = CommitFlightImportArgs["groups"][number];

const legValidator = v.object({
  arriveTime: v.string(),
  dateLabel: v.string(),
  /** YYYY-MM-DD, or null when the sheet's own words hold no date. */
  day: v.union(v.string(), v.null()),
  departTime: v.string(),
  destination: v.string(),
  flightNumber: v.string(),
  origin: v.string(),
});
const itineraryValidator = v.object({
  /** The code of its Travel Batch; null for a flight of the whole trip. */
  group: v.union(v.string(), v.null()),
  legs: v.array(legValidator),
});
export const bookedFlightChangesValidator = v.array(
  v.object({
    becomes: itineraryValidator,
    flightGroupId: v.id("flightGroups"),
    /** Everything above and below in one word: what the person who accepts it has seen. */
    key: v.string(),
    name: v.string(),
    now: itineraryValidator,
    /** Null when some are not the reader's to count, or there are too many. */
    travellers: v.union(v.number(), v.null()),
  })
);

type Leg = typeof legValidator.type;
type Itinerary = typeof itineraryValidator.type;

const sameWords = (left: string, right: string) =>
  left.replace(/\s+/g, "").toLowerCase() === right.replace(/\s+/g, "").toLowerCase();
const samePlace = (left: string, right: string) =>
  sameWords(left, right) || isSamePlace(left, right);
function sameTime(left: string, right: string) {
  const [one, other] = [minutesOf(left), minutesOf(right)];
  return one === null || other === null ? sameWords(left, right) : one === other;
}
const sameLeg = (left: Leg, right: Leg | undefined) =>
  right !== undefined &&
  samePlace(left.origin, right.origin) &&
  samePlace(left.destination, right.destination) &&
  (left.day || right.day ? left.day === right.day : sameWords(left.dateLabel, right.dateLabel)) &&
  sameTime(left.departTime, right.departTime) &&
  sameTime(left.arriveTime, right.arriveTime) &&
  sameWords(left.flightNumber, right.flightNumber);
const sameItinerary = (left: Itinerary, right: Itinerary) =>
  left.group === right.group &&
  left.legs.length === right.legs.length &&
  left.legs.every((leg, index) => sameLeg(leg, right.legs[index]));

function itinerary(
  segments: readonly (ImportGroup["segments"][number] | Doc<"flightSegments">)[],
  job: Doc<"jobCards">,
  batch: Doc<"travelBatches"> | null
): Itinerary {
  const tripStart = groupDates(job, batch).travelStartDate ?? undefined;
  return {
    group: batch?.batchCode ?? null,
    legs: [...segments]
      .sort((left, right) => (left.segmentIndex ?? 0) - (right.segmentIndex ?? 0))
      .map(({ arriveTime, dateLabel, departTime, destination, flightNumber, origin }) => ({
        arriveTime: arriveTime ?? "",
        dateLabel,
        day: flightDate(dateLabel, tripStart),
        departTime: departTime ?? "",
        destination,
        flightNumber,
        origin,
      })),
  };
}

/** What this group of the sheet makes of the flight saved under its key, when that is another flight. */
async function changedFlight(
  ctx: Ctx,
  job: Doc<"jobCards">,
  scope: TravellerGroupScope,
  group: ImportGroup
) {
  const saved = await ctx.db
    .query("flightGroups")
    .withIndex("by_jobCardId_importKey", (q) =>
      q
        .eq("jobCardId", job._id)
        .eq("importKey", flightGroupImportKey(group.sourceSheet, group.groupIndex))
    )
    .first();
  // A flight of a group that is not theirs, or a group that cannot be found, refuses the upload itself.
  if (!(saved && travellerInGroupScope(scope, saved))) {
    return null;
  }
  const batchId = await resolveImportTravelBatchId(ctx, job._id, group).catch(() => null);
  if (batchId === null) {
    return null;
  }
  const [segments, from, to] = await Promise.all([
    ctx.db
      .query("flightSegments")
      .withIndex("by_flightGroupId", (q) => q.eq("flightGroupId", saved._id))
      .take(MAX_LEGS),
    saved.travelBatchId ? ctx.db.get("travelBatches", saved.travelBatchId) : null,
    batchId ? ctx.db.get("travelBatches", batchId) : null,
  ]);
  const now = itinerary(segments, job, from);
  const becomes = itinerary(group.segments, job, to);
  return sameItinerary(now, becomes) ? null : { becomes, now, saved };
}

/** Every booked flight these groups change. Reads bookings only when a saved flight changes at all. */
async function bookedFlightChanges(
  ctx: Ctx,
  { job, scope }: { job: Doc<"jobCards">; scope: TravellerGroupScope },
  groups: readonly ImportGroup[]
): Promise<typeof bookedFlightChangesValidator.type> {
  const compared = await mapInBoundedBatches(groups, (group) =>
    changedFlight(ctx, job, scope, group)
  );
  const changed = compared.filter((change) => change !== null);
  if (changed.length === 0) {
    return [];
  }
  const { records } = await readFlightRecords(ctx, job._id);
  const onFlight = new Map<string, Id<"travellers">[]>();
  for (const [travellerId, flights] of records?.known ?? []) {
    for (const id of flights) {
      onFlight.set(id, [...(onFlight.get(id) ?? []), travellerId]);
    }
  }
  // More bookings than can be read: any of these flights may be booked, so all of them are asked.
  const booked = changed.filter(
    ({ saved }) => !records || records.booked.has(saved._id) || onFlight.has(saved._id)
  );
  if (booked.length === 0) {
    return [];
  }
  const travellers = await ctx.db
    .query("travellers")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
    .take(MAX_TRAVELLERS + 1);
  const byId = new Map(travellers.map((traveller) => [traveller._id, traveller]));
  const count = (flightGroupId: Id<"flightGroups">) => {
    const flying = (onFlight.get(flightGroupId) ?? [])
      .flatMap((id) => byId.get(id) ?? [])
      .filter(isTravelling);
    return records &&
      travellers.length <= MAX_TRAVELLERS &&
      flying.every((traveller) => travellerInGroupScope(scope, traveller))
      ? flying.length
      : null;
  };
  return booked.map(({ becomes, now, saved }) => {
    const seen = {
      becomes,
      flightGroupId: saved._id,
      name: saved.name,
      now,
      travellers: count(saved._id),
    };
    return { ...seen, key: JSON.stringify(seen) };
  });
}

/** What the import preview asks about; nothing for a Job Card the person may not write to. */
export async function listBookedFlightChangesHandler(ctx: QueryCtx, args: CommitFlightImportArgs) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TICKETING);
  const writable = await loadWritableJob(ctx, access, args.jobCardId);
  return writable ? await bookedFlightChanges(ctx, writable, args.groups) : [];
}

/** Refuses an upload that changes a booked flight otherwise than the person has seen and accepted. */
export async function assertBookedChangesAccepted(
  ctx: MutationCtx,
  writable: { job: Doc<"jobCards">; scope: TravellerGroupScope },
  groups: readonly ImportGroup[],
  accepted: readonly string[]
) {
  const changes = await bookedFlightChanges(ctx, writable, groups);
  const seen = new Set(accepted);
  if (changes.some(({ key }) => !seen.has(key))) {
    throw new ConvexError(
      "Bookings use flights that this file changes. Check them under “What will change”, tick the box, then upload again. If no box is there, reload the page."
    );
  }
}
