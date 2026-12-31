import { createHash } from "node:crypto";

/**
 * The part of a trip's address that names it: stable, and not the booking id. It grants nothing.
 * The page only opens a trip that is in the signed-in customer's own list.
 */
export function tripKeyFor(bookingId) {
  return createHash("sha256")
    .update(`citius-account-trip-v1\0${bookingId}`)
    .digest("base64url")
    .slice(0, 22);
}

/** The same for the trips the office confirmed, one page of them at a time. */
export function withConfirmedTripKeys(page) {
  return {
    ...page,
    page: (page?.page ?? []).map((trip) => ({
      ...trip,
      tripKey: tripKeyFor(trip.confirmedOfferId),
    })),
  };
}

export function withTripKeys(journeys) {
  return {
    ...journeys,
    summaries: (journeys?.summaries ?? []).map((summary) => ({
      ...summary,
      tripKey: tripKeyFor(summary.booking.id),
    })),
  };
}
