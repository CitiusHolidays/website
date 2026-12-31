import { resolveSiteId } from "../../src/lib/sacredBharat/catalogue";
import { parseVisitDate } from "../../src/lib/sacredBharat/passportDraft";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { indiaCalendarDate } from "../crm/referenceTimePolicy";

const FULL_DATE_LENGTH = "2027-01-31".length;

/** What stands behind a stamp: a website booking, or a traveller's own access to a staff trip. */
export interface StampLink {
  citiusBookingId?: Id<"bookings">;
  tripAccessId?: Id<"customerJourneyEntitlements">;
}
export const hasStampLink = ({ citiusBookingId, tripAccessId }: StampLink) =>
  citiusBookingId !== undefined || tripAccessId !== undefined;

interface StampTrip {
  endDate: string;
  siteIds: readonly string[];
}

/** The month a trip ended, which is the date its stamps carry. Null when the day is not clear. */
function stampMonth({ endDate }: StampTrip, now: number) {
  const day = parseVisitDate(endDate, now);
  return day?.length === FULL_DATE_LENGTH ? day.slice(0, "2027-01".length) : null;
}

/** The places a trip stamps, once it has ended. A trip without a clear end stamps nobody. */
function stampsOfTrip(trip: StampTrip | null, now: number) {
  const visitedOn = trip && stampMonth(trip, now);
  if (!visitedOn || trip.endDate.trim() >= indiaCalendarDate(now)) {
    return null;
  }
  // Which day each place was visited is not known.
  const siteIds = new Set(trip.siteIds.flatMap((id) => resolveSiteId(id) ?? []));
  return { siteIds: [...siteIds], visitedOn };
}

async function tripOfBooking(ctx: QueryCtx | MutationCtx, booking: Doc<"bookings"> | null) {
  const trip = booking && (await ctx.db.get("trips", booking.tripId));
  return trip ? { endDate: trip.endDate, siteIds: trip.sacredSiteIds ?? [] } : null;
}

/** A website booking counts only while it is confirmed. */
export async function stampsOfBooking(
  ctx: QueryCtx | MutationCtx,
  booking: Doc<"bookings"> | null,
  now: number
) {
  return booking?.status === "confirmed"
    ? stampsOfTrip(await tripOfBooking(ctx, booking), now)
    : null;
}

/**
 * The trip staff run that a traveller joined with their invite, by their own group's dates. Null
 * once their access has ended, they have left the trip, or either of them is deleted.
 */
async function tripOfAccess(
  ctx: QueryCtx | MutationCtx,
  access: Doc<"customerJourneyEntitlements"> | null
): Promise<StampTrip | null> {
  if (!(access?.jobCardId && access.travellerId) || access.revokedAt !== undefined) {
    return null;
  }
  const [job, traveller] = await Promise.all([
    ctx.db.get("jobCards", access.jobCardId),
    ctx.db.get("travellers", access.travellerId),
  ]);
  if (!(job && traveller) || traveller.cancellation || traveller.jobCardId !== job._id) {
    return null;
  }
  const group = traveller.travelBatchId
    ? await ctx.db.get("travelBatches", traveller.travelBatchId)
    : null;
  return {
    endDate: group?.travelEndDate || job.travelEndDate || "",
    siteIds: job.sacredSiteIds ?? [],
  };
}

export async function stampsOfAccess(
  ctx: QueryCtx | MutationCtx,
  access: Doc<"customerJourneyEntitlements">,
  now: number
) {
  return stampsOfTrip(await tripOfAccess(ctx, access), now);
}

/** Whether a stamp is still earned, and whether its date is the one the trip gave it. */
export async function stampStateOf(ctx: QueryCtx | MutationCtx, row: Doc<"sacredBharatVisits">) {
  const { citiusBookingId, datedAt, templeId, tripAccessId, visitedOn } = row;
  const now = Date.now();
  const booking = citiusBookingId ? await ctx.db.get("bookings", citiusBookingId) : null;
  const access = tripAccessId
    ? await ctx.db.get("customerJourneyEntitlements", tripAccessId)
    : null;
  const [booked, joined] = await Promise.all([
    tripOfBooking(ctx, booking),
    tripOfAccess(ctx, access),
  ]);
  const stamps = tripAccessId
    ? stampsOfTrip(joined, now)
    : stampsOfTrip(booking?.status === "confirmed" ? booked : null, now);
  const siteId = resolveSiteId(templeId);
  return {
    // The trip behind an access may be deleted by now, but nobody has chosen the date it gave.
    hasTripDate: tripAccessId ? !datedAt : visitedOn === (booked && stampMonth(booked, now)),
    stands: Boolean(siteId && stamps?.siteIds.includes(siteId)),
  };
}
