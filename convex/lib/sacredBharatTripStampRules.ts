import { resolveSiteId } from "../../src/lib/sacredBharat/catalogue";
import { parseVisitDate } from "../../src/lib/sacredBharat/passportDraft";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { indiaCalendarDate } from "../crm/referenceTimePolicy";

const FULL_DATE_LENGTH = "2027-01-31".length;

/**
 * PROVISIONAL (asked 2026-12-30): what makes a Citius trip stamp the passport. Only website
 * bookings count, only while they are confirmed, and only once the trip has ended. To stamp other
 * kinds of trip, add their rule here and list them in `syncTripStamps`.
 */
export function stampsOfBooking(
  booking: Doc<"bookings"> | null,
  trip: Doc<"trips"> | null,
  now: number
): { siteIds: string[]; visitedOn: string } | null {
  if (!(trip && booking?.status === "confirmed")) {
    return null;
  }
  const endDate = parseVisitDate(trip.endDate, now);
  if (endDate?.length !== FULL_DATE_LENGTH || endDate >= indiaCalendarDate(now)) {
    return null;
  }
  const siteIds = (trip.sacredSiteIds ?? []).flatMap((id) => resolveSiteId(id) ?? []);
  // The month the trip ended. Which day each place was visited is not known.
  return { siteIds: [...new Set(siteIds)], visitedOn: endDate.slice(0, "2027-01".length) };
}

export async function bookingStampStands(
  ctx: QueryCtx | MutationCtx,
  bookingId: Id<"bookings">,
  templeId: string
) {
  const booking = await ctx.db.get("bookings", bookingId);
  const trip = booking && (await ctx.db.get("trips", booking.tripId));
  const stamps = stampsOfBooking(booking, trip, Date.now());
  const siteId = resolveSiteId(templeId);
  return Boolean(siteId && stamps?.siteIds.includes(siteId));
}
