import { v } from "convex/values";
import { resolveSiteId } from "../src/lib/sacredBharat/catalogue";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./crm/lib/e2eOwnership";
import { linkedIdentityIds, refreshLeaderboardEntry } from "./lib/sacredBharatLeaderboard";
import { bookingStampStands, stampsOfBooking } from "./lib/sacredBharatTripStampRules";
import { visitRowsOf } from "./lib/sacredBharatVisits";

/** A person's website bookings are few; this only bounds one transaction. */
const MAX_BOOKINGS = 200;

/** Every place this person's finished trips cover, with the earliest trip to each. */
async function earnedStamps(ctx: MutationCtx, identityIds: string[], now: number) {
  const bookings = (
    await Promise.all(
      identityIds.map((authUserId) =>
        ctx.db
          .query("bookings")
          .withIndex("by_userId_createdAt", (q) => q.eq("userId", authUserId))
          .take(MAX_BOOKINGS)
      )
    )
  ).flat();
  const earned = await Promise.all(
    bookings.map(async (booking) => ({
      booking,
      stamps: stampsOfBooking(booking, await ctx.db.get("trips", booking.tripId), now),
    }))
  );
  const byPlace = new Map<string, { bookingId: Doc<"bookings">["_id"]; visitedOn: string }>();
  for (const { booking, stamps } of earned) {
    for (const siteId of stamps?.siteIds ?? []) {
      const known = byPlace.get(siteId);
      if (stamps && (!known || stamps.visitedOn < known.visitedOn)) {
        byPlace.set(siteId, { bookingId: booking._id, visitedOn: stamps.visitedOn });
      }
    }
  }
  return byPlace;
}

/** The account behind a booking today. Null once it is deleted, so no passport starts again. */
async function passportOwnerOf(ctx: MutationCtx, bookingUserId: string) {
  const link = await ctx.db
    .query("authIdentityLinks")
    .withIndex("by_legacyAuthUserId", (q) => q.eq("legacyAuthUserId", bookingUserId))
    .first();
  const authUserId = link?.status === "linked" ? link.canonicalAuthUserId : bookingUserId;
  const profile = await ctx.db
    .query("userProfiles")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
    .first();
  return profile ? { authUserId, identityIds: await linkedIdentityIds(ctx, authUserId) } : null;
}

/** Lets go of a booking that no longer stands. What the pilgrim recorded themselves stays. */
async function releaseStamp(ctx: MutationCtx, row: Doc<"sacredBharatVisits">) {
  await (row.source === "citius_booking"
    ? ctx.db.delete("sacredBharatVisits", row._id)
    : patchWithE2eOwnership(ctx, "sacredBharatVisits", row._id, { citiusBookingId: undefined }));
}

/**
 * Makes one buyer's trip stamps match their bookings. Run it after a booking changes status and
 * once its trip has ended. It can run any number of times, in any order.
 * Nothing calls it yet: the booking code does once the owner agrees how trips stamp the passport.
 */
export const syncTripStamps = internalMutation({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await ctx.db.get("bookings", args.bookingId);
    const owner = booking && (await passportOwnerOf(ctx, booking.userId));
    if (!owner) {
      return null;
    }
    const now = Date.now();
    const { authUserId, identityIds } = owner;
    const [earned, rows] = await Promise.all([
      earnedStamps(ctx, identityIds, now),
      visitRowsOf(ctx, identityIds),
    ]);
    const rowByPlace = new Map(
      rows.flatMap((row) => {
        const siteId = resolveSiteId(row.templeId);
        return siteId ? [[siteId, row] as const] : [];
      })
    );
    const fallen = await Promise.all(
      rows.map(
        async (row) =>
          row.citiusBookingId !== undefined &&
          !earned.has(resolveSiteId(row.templeId) ?? "") &&
          !(await bookingStampStands(ctx, row.citiusBookingId, row.templeId))
      )
    );
    await Promise.all([
      ...rows.filter((_, index) => fallen[index]).map((row) => releaseStamp(ctx, row)),
      ...Array.from(earned, async ([templeId, { bookingId, visitedOn }]) => {
        const row = rowByPlace.get(templeId);
        if (!row) {
          await insertWithE2eOwnership(ctx, "sacredBharatVisits", {
            authUserId,
            citiusBookingId: bookingId,
            source: "citius_booking",
            templeId,
            visitedAt: now,
            visitedOn,
          });
        } else if (row.citiusBookingId !== bookingId) {
          await patchWithE2eOwnership(ctx, "sacredBharatVisits", row._id, {
            citiusBookingId: bookingId,
            visitedOn: row.source === "citius_booking" ? visitedOn : row.visitedOn,
          });
        }
      }),
    ]);
    await refreshLeaderboardEntry(ctx, authUserId, now);
    return null;
  },
  returns: v.null(),
});
