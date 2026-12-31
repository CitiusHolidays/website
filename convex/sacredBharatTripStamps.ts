import { v } from "convex/values";
import { resolveSiteId } from "../src/lib/sacredBharat/catalogue";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./crm/lib/e2eOwnership";
import { passportOwnerOf, refreshLeaderboardEntry } from "./lib/sacredBharatLeaderboard";
import { stampStateOf, stampsOfBooking } from "./lib/sacredBharatTripStampRules";
import { visitRowsOf } from "./lib/sacredBharatVisits";

type VisitRow = Doc<"sacredBharatVisits">;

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
async function buyerOf(ctx: MutationCtx, bookingUserId: string) {
  const owner = await passportOwnerOf(ctx, bookingUserId);
  const profile = await ctx.db
    .query("userProfiles")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", owner.authUserId))
    .first();
  return profile ? owner : null;
}

/**
 * Lets go of a booking that no longer stands. What the pilgrim recorded themselves stays. A stamp
 * they wrote a note or their own date on stays in the database unseen, off the passport and out of
 * the points, and what they wrote is back if they mark the place as their own visit.
 */
async function releaseStamp(ctx: MutationCtx, row: VisitRow, tripMonth: string | null) {
  if (row.source !== "citius_booking") {
    await patchWithE2eOwnership(ctx, "sacredBharatVisits", row._id, { citiusBookingId: undefined });
    return;
  }
  const hasOwnWords = Boolean(row.note?.trim() || (row.visitedOn && row.visitedOn !== tripMonth));
  if (row.removedAt !== undefined || !hasOwnWords) {
    await ctx.db.delete("sacredBharatVisits", row._id);
  }
}

/** Hands a stamp to another trip. A date the pilgrim wrote on it stays. */
async function moveStamp(
  ctx: MutationCtx,
  row: VisitRow,
  { bookingId, visitedOn }: { bookingId: Doc<"bookings">["_id"]; visitedOn: string }
) {
  const old = row.citiusBookingId && (await stampStateOf(ctx, row.citiusBookingId, row.templeId));
  const isTripDate = old ? row.visitedOn === old.month : row.visitedOn === undefined;
  await patchWithE2eOwnership(ctx, "sacredBharatVisits", row._id, {
    citiusBookingId: bookingId,
    visitedOn:
      row.source === "citius_booking" && row.removedAt === undefined && isTripDate
        ? visitedOn
        : row.visitedOn,
  });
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
    const owner = booking && (await buyerOf(ctx, booking.userId));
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
    await Promise.all([
      ...rows.map(async (row) => {
        if (row.citiusBookingId && !earned.has(resolveSiteId(row.templeId) ?? "")) {
          const { month, stands } = await stampStateOf(ctx, row.citiusBookingId, row.templeId);
          if (!stands) {
            await releaseStamp(ctx, row, month);
          }
        }
      }),
      ...Array.from(earned, async ([templeId, stamp]) => {
        const row = rowByPlace.get(templeId);
        if (!row) {
          await insertWithE2eOwnership(ctx, "sacredBharatVisits", {
            authUserId,
            citiusBookingId: stamp.bookingId,
            source: "citius_booking",
            templeId,
            visitedAt: now,
            visitedOn: stamp.visitedOn,
          });
        } else if (row.citiusBookingId !== stamp.bookingId) {
          await moveStamp(ctx, row, stamp);
        }
      }),
    ]);
    await refreshLeaderboardEntry(ctx, authUserId, now);
    return null;
  },
  returns: v.null(),
});
