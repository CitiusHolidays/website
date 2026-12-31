import { v } from "convex/values";
import { resolveSiteId } from "../src/lib/sacredBharat/catalogue";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./crm/lib/e2eOwnership";
import { indiaCalendarDate } from "./crm/referenceTimePolicy";
import { passportOwnerOf, refreshLeaderboardEntry } from "./lib/sacredBharatLeaderboard";
import { earnedStamps, hasStampLink, standingMonth } from "./lib/sacredBharatTripStampRules";
import { visitRowsOf } from "./lib/sacredBharatVisits";

type VisitRow = Doc<"sacredBharatVisits">;

/** Accounts brought up to date by one call of a trip. */
const PEOPLE_PER_PAGE = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
/** How far back the daily run looks, so that a missed night is made up for. */
const DAYS_BACK = 7;
/** Many times the trips that end in a week. */
const MAX_FINISHED = 500;

/** The account behind a trip today. Null once it is deleted, so no passport starts again. */
async function travellerOf(ctx: MutationCtx, authUserId: string) {
  const owner = await passportOwnerOf(ctx, authUserId);
  const profile = await ctx.db
    .query("userProfiles")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", owner.authUserId))
    .first();
  return profile ? owner : null;
}

const UNLINKED = { citiusBookingId: undefined, tripAccessId: undefined };

/**
 * Lets go of a trip that no longer stands. What the pilgrim recorded themselves stays. A stamp
 * they wrote a note on, or chose the date of, stays in the database unseen, off the passport and out of
 * the points, and what they wrote is back with the trip, or if they mark the place as their own
 * visit. The link always goes, since the traveller behind it may have been deleted.
 */
async function releaseStamp(ctx: MutationCtx, row: VisitRow) {
  const isOnlyStamp = row.source === "citius_booking" && row.removedAt === undefined;
  if (isOnlyStamp && !(row.note?.trim() || row.visitedOn || row.datedAt)) {
    await ctx.db.delete("sacredBharatVisits", row._id);
  } else {
    await patchWithE2eOwnership(ctx, "sacredBharatVisits", row._id, UNLINKED);
  }
}

/** One row for each place: the one that counts, or else what remembers that it was taken off. */
function rowsByPlace(rows: readonly VisitRow[]) {
  const byPlace = new Map<string, VisitRow>();
  for (const row of rows) {
    const siteId = resolveSiteId(row.templeId);
    const known = siteId ? byPlace.get(siteId) : undefined;
    if (siteId && (!known || known.removedAt !== undefined)) {
      byPlace.set(siteId, row);
    }
  }
  return byPlace;
}

/**
 * Makes one person's trip stamps match their trips. It can run any number of times, in any order.
 * A stamp only names its trip: the month it shows is read from there. A place the pilgrim took off
 * stays off, whatever happens to the trip. It puts nobody on the leaderboard, only refreshes the
 * points of someone who joined it.
 */
async function matchStamps(ctx: MutationCtx, userId: string) {
  const owner = await travellerOf(ctx, userId);
  if (!owner) {
    return;
  }
  const now = Date.now();
  const { authUserId, identityIds } = owner;
  const [earned, rows] = await Promise.all([
    earnedStamps(ctx, identityIds, now),
    visitRowsOf(ctx, identityIds),
  ]);
  const rowByPlace = rowsByPlace(rows);
  await Promise.all([
    ...rows.map(async (row) => {
      const isEarned = earned.has(resolveSiteId(row.templeId) ?? "");
      if (hasStampLink(row) && (row.removedAt !== undefined || !isEarned)) {
        await releaseStamp(ctx, row);
      }
    }),
    ...Array.from(earned, async ([templeId, { link }]) => {
      const row = rowByPlace.get(templeId);
      if (!row) {
        await insertWithE2eOwnership(ctx, "sacredBharatVisits", {
          authUserId,
          ...link,
          source: "citius_booking",
          templeId,
          visitedAt: now,
        });
      } else if (
        row.removedAt === undefined &&
        (row.citiusBookingId !== link.citiusBookingId || row.tripAccessId !== link.tripAccessId)
      ) {
        await patchWithE2eOwnership(ctx, "sacredBharatVisits", row._id, link);
      }
    }),
  ]);
  await refreshLeaderboardEntry(ctx, authUserId, now);
}

/** Run it after a website booking changes status. */
export const syncTripStamps = internalMutation({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await ctx.db.get("bookings", args.bookingId);
    if (booking) {
      await matchStamps(ctx, booking.userId);
    }
    return null;
  },
  returns: v.null(),
});

/** Run it after somebody joins a trip that staff run, or loses their access to it. */
export const syncPersonStamps = internalMutation({
  args: { authUserId: v.string() },
  handler: async (ctx, args) => {
    await matchStamps(ctx, args.authUserId);
    return null;
  },
  returns: v.null(),
});

/** Run it after a trip that staff run changes its places or dates, or is deleted. */
export const syncJobCardStamps = internalMutation({
  args: { cursor: v.optional(v.string()), jobCardId: v.id("jobCards") },
  handler: async (ctx, args) => {
    const { continueCursor, isDone, page } = await ctx.db
      .query("customerJourneyEntitlements")
      .withIndex("by_jobCardId_and_revokedAt", (q) => q.eq("jobCardId", args.jobCardId))
      .paginate({ cursor: args.cursor ?? null, numItems: PEOPLE_PER_PAGE });
    // One small job for each person.
    await Promise.all(
      Array.from(new Set(page.map((access) => access.authUserId)), (authUserId) =>
        ctx.scheduler.runAfter(0, internal.sacredBharatTripStamps.syncPersonStamps, { authUserId })
      )
    );
    if (!isDone) {
      await ctx.scheduler.runAfter(0, internal.sacredBharatTripStamps.syncJobCardStamps, {
        cursor: continueCursor,
        jobCardId: args.jobCardId,
      });
    }
    return null;
  },
  returns: v.null(),
});

/**
 * Daily, dispatched by the `jobs.stamp_finished_trips` scheduled job: stamps the trips that ended
 * in the last week. A trip that was stamped yesterday comes out the same.
 */
export const stampFinishedTrips = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const [from, today] = [indiaCalendarDate(now - DAYS_BACK * DAY_MS), indiaCalendarDate(now)];
    const [jobs, groups, trips] = await Promise.all([
      ctx.db
        .query("jobCards")
        .withIndex("by_travelEndDate", (q) =>
          q.gte("travelEndDate", from).lt("travelEndDate", today)
        )
        .take(MAX_FINISHED),
      ctx.db
        .query("travelBatches")
        .withIndex("by_travelEndDate", (q) =>
          q.gte("travelEndDate", from).lt("travelEndDate", today)
        )
        .take(MAX_FINISHED),
      ctx.db.query("trips").take(MAX_FINISHED),
    ]);
    const jobIds = new Set<Id<"jobCards">>([
      ...jobs.map(({ _id }) => _id),
      ...groups.map(({ jobCardId }) => jobCardId),
    ]);
    const withPlaces = (
      await Promise.all([...jobIds].map((id) => ctx.db.get("jobCards", id)))
    ).filter((job) => job?.sacredSiteIds?.length);
    const booked = await Promise.all(
      trips
        .filter(
          ({ endDate, sacredSiteIds }) =>
            sacredSiteIds?.length && endDate.trim() >= from && endDate.trim() < today
        )
        .map(({ _id }) =>
          ctx.db
            .query("bookings")
            .withIndex("by_tripId", (q) => q.eq("tripId", _id))
            .take(MAX_FINISHED)
        )
    );
    await Promise.all([
      ...withPlaces.map((job) =>
        job
          ? ctx.scheduler.runAfter(0, internal.sacredBharatTripStamps.syncJobCardStamps, {
              jobCardId: job._id,
            })
          : null
      ),
      ...booked.flat().map(({ _id }) =>
        ctx.scheduler.runAfter(0, internal.sacredBharatTripStamps.syncTripStamps, {
          bookingId: _id,
        })
      ),
      ctx.scheduler.runAfter(0, internal.sacredBharatTripStamps.releaseFallenStamps, {}),
    ]);
    return null;
  },
  returns: v.null(),
});

/**
 * The second half of the daily run: finds stamps whose trip no longer stands, however long ago it
 * ended, in case a change to the trip did not reach them.
 */
export const releaseFallenStamps = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { continueCursor, isDone, page } = await ctx.db
      .query("sacredBharatVisits")
      .withIndex("by_tripAccessId", (q) => q.gt("tripAccessId", undefined))
      .paginate({ cursor: args.cursor ?? null, numItems: PEOPLE_PER_PAGE });
    const fallen = await Promise.all(
      page.map(async (row) => ((await standingMonth(ctx, row)) ? [] : [row.authUserId]))
    );
    await Promise.all(
      Array.from(new Set(fallen.flat()), (authUserId) =>
        ctx.scheduler.runAfter(0, internal.sacredBharatTripStamps.syncPersonStamps, { authUserId })
      )
    );
    if (!isDone) {
      await ctx.scheduler.runAfter(0, internal.sacredBharatTripStamps.releaseFallenStamps, {
        cursor: continueCursor,
      });
    }
    return null;
  },
  returns: v.null(),
});

/** Run it after a traveller changes: they may no longer go, or go with another group. */
export const syncTravellerStamps = internalMutation({
  args: { travellerIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const accesses = await Promise.all(
      args.travellerIds.map(async (rawId) => {
        const travellerId = ctx.db.normalizeId("travellers", rawId);
        return travellerId
          ? await ctx.db
              .query("customerJourneyEntitlements")
              .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
              .take(PEOPLE_PER_PAGE)
          : [];
      })
    );
    await Promise.all(
      Array.from(new Set(accesses.flat().map((access) => access.authUserId)), (authUserId) =>
        ctx.scheduler.runAfter(0, internal.sacredBharatTripStamps.syncPersonStamps, { authUserId })
      )
    );
    return null;
  },
  returns: v.null(),
});
