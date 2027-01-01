import { resolveSiteId } from "../../src/lib/sacredBharat/catalogue";
import { parseVisitDate } from "../../src/lib/sacredBharat/passportDraft";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { isTravelling } from "../crm/lib/travellerCounting";
import { indiaCalendarDate } from "../crm/referenceTimePolicy";
import { isTakenAway } from "./customerTripAccessHolds";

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
 * once their access has ended or staff took it away, they have left the trip, or either of them is deleted.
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
  if (
    !(job && traveller && isTravelling(traveller)) ||
    traveller.jobCardId !== job._id ||
    (await isTakenAway(ctx, access))
  ) {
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

/** The month a stamp shows while its trip stands, or null once it no longer does. */
export async function standingMonth(
  ctx: QueryCtx | MutationCtx,
  row: Pick<Doc<"sacredBharatVisits">, "citiusBookingId" | "templeId" | "tripAccessId">
) {
  const now = Date.now();
  const [booking, access] = await Promise.all([
    row.citiusBookingId ? ctx.db.get("bookings", row.citiusBookingId) : null,
    row.tripAccessId ? ctx.db.get("customerJourneyEntitlements", row.tripAccessId) : null,
  ]);
  const stamps = access
    ? await stampsOfAccess(ctx, access, now)
    : await stampsOfBooking(ctx, booking, now);
  const siteId = resolveSiteId(row.templeId);
  return stamps && siteId && stamps.siteIds.includes(siteId) ? stamps.visitedOn : null;
}

/** A person's trips are few; this only bounds one transaction. */
const MAX_TRIPS = 200;

/** Every place this person's finished trips cover, with what earned it: the earliest trip there. */
export async function earnedStamps(
  ctx: QueryCtx | MutationCtx,
  identityIds: readonly string[],
  now: number
) {
  const perIdentity = await Promise.all(
    identityIds.map(async (authUserId) => {
      const [bookings, joined] = await Promise.all([
        ctx.db
          .query("bookings")
          .withIndex("by_userId_createdAt", (q) => q.eq("userId", authUserId))
          .take(MAX_TRIPS),
        ctx.db
          .query("customerJourneyEntitlements")
          .withIndex("by_authUserId_and_revokedAt", (q) =>
            q.eq("authUserId", authUserId).eq("revokedAt", undefined)
          )
          .take(MAX_TRIPS),
      ]);
      return await Promise.all([
        ...bookings.map(async (booking) => ({
          link: { citiusBookingId: booking._id, tripAccessId: undefined },
          stamps: await stampsOfBooking(ctx, booking, now),
        })),
        ...joined.map(async (access) => ({
          link: { citiusBookingId: undefined, tripAccessId: access._id },
          stamps: await stampsOfAccess(ctx, access, now),
        })),
      ]);
    })
  );
  const byPlace = new Map<string, { link: StampLink; month: string }>();
  for (const { link, stamps } of perIdentity.flat()) {
    for (const siteId of stamps?.siteIds ?? []) {
      const known = byPlace.get(siteId);
      if (stamps && (!known || stamps.visitedOn < known.month)) {
        byPlace.set(siteId, { link, month: stamps.visitedOn });
      }
    }
  }
  return byPlace;
}
