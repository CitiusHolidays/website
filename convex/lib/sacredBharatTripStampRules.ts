import { resolveSiteId } from "../../src/lib/sacredBharat/catalogue";
import { parseVisitDate } from "../../src/lib/sacredBharat/passportDraft";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { indiaCalendarDate } from "../crm/referenceTimePolicy";

const FULL_DATE_LENGTH = "2027-01-31".length;

/** The month a trip ended, which is the date its stamps carry. Null when the day is not clear. */
function stampMonth(trip: Doc<"trips">, now: number) {
  const endDate = parseVisitDate(trip.endDate, now);
  return endDate?.length === FULL_DATE_LENGTH ? endDate.slice(0, "2027-01".length) : null;
}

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
  const visitedOn = stampMonth(trip, now);
  if (!visitedOn || trip.endDate.trim() >= indiaCalendarDate(now)) {
    return null;
  }
  const siteIds = (trip.sacredSiteIds ?? []).flatMap((id) => resolveSiteId(id) ?? []);
  // Which day each place was visited is not known.
  return { siteIds: [...new Set(siteIds)], visitedOn };
}

/** Whether a stamp's booking still earns it, and the date the stamp began with. */
export async function stampStateOf(
  ctx: QueryCtx | MutationCtx,
  bookingId: Id<"bookings">,
  templeId: string
) {
  const now = Date.now();
  const booking = await ctx.db.get("bookings", bookingId);
  const trip = booking && (await ctx.db.get("trips", booking.tripId));
  const siteId = resolveSiteId(templeId);
  const stamps = stampsOfBooking(booking, trip, now);
  return {
    month: trip ? stampMonth(trip, now) : null,
    stands: Boolean(siteId && stamps?.siteIds.includes(siteId)),
  };
}
