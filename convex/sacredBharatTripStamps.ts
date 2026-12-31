import { v } from "convex/values";
import { resolveSiteId } from "../src/lib/sacredBharat/catalogue";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./crm/lib/e2eOwnership";
import { indiaCalendarDate } from "./crm/referenceTimePolicy";
import { passportOwnerOf, refreshLeaderboardEntry } from "./lib/sacredBharatLeaderboard";
import {
  hasStampLink,
  type StampLink,
  stampStateOf,
  stampsOfAccess,
  stampsOfBooking,
} from "./lib/sacredBharatTripStampRules";
import { visitRowsOf } from "./lib/sacredBharatVisits";

type VisitRow = Doc<"sacredBharatVisits">;
interface Stamp {
  link: StampLink;
  visitedOn: string;
}

/** A person's trips are few; this only bounds one transaction. */
const MAX_TRIPS = 200;
/** Accounts brought up to date by one call of a trip. */
const PEOPLE_PER_PAGE = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
/** How far back the daily run looks, so that a missed night is made up for. */
const DAYS_BACK = 7;
/** Many times the trips that end in a week. */
const MAX_FINISHED = 500;

/** Every place this person's finished trips cover, with the earliest trip to each. */
async function earnedStamps(ctx: MutationCtx, identityIds: string[], now: number) {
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
          link: { citiusBookingId: booking._id },
          stamps: await stampsOfBooking(ctx, booking, now),
        })),
        ...joined.map(async (access) => ({
          link: { tripAccessId: access._id },
          stamps: await stampsOfAccess(ctx, access, now),
        })),
      ]);
    })
  );
  const byPlace = new Map<string, Stamp>();
  for (const { link, stamps } of perIdentity.flat()) {
    for (const siteId of stamps?.siteIds ?? []) {
      const known = byPlace.get(siteId);
      if (stamps && (!known || stamps.visitedOn < known.visitedOn)) {
        byPlace.set(siteId, { link, visitedOn: stamps.visitedOn });
      }
    }
  }
  return byPlace;
}

/** The account behind a trip today. Null once it is deleted, so no passport starts again. */
async function travellerOf(ctx: MutationCtx, authUserId: string) {
  const owner = await passportOwnerOf(ctx, authUserId);
  const profile = await ctx.db
    .query("userProfiles")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", owner.authUserId))
    .first();
  return profile ? owner : null;
}

/**
 * Lets go of a trip that no longer stands. What the pilgrim recorded themselves stays. A stamp
 * they wrote a note or their own date on stays in the database unseen, off the passport and out of
 * the points, and what they wrote is back if they mark the place as their own visit. The link to a
 * trip that staff run always goes, since the traveller behind it may have been deleted.
 */
async function releaseStamp(ctx: MutationCtx, row: VisitRow, hasTripDate: boolean) {
  if (row.source !== "citius_booking") {
    await patchWithE2eOwnership(ctx, "sacredBharatVisits", row._id, {
      citiusBookingId: undefined,
      tripAccessId: undefined,
    });
    return;
  }
  const hasOwnWords = Boolean(row.note?.trim() || (row.visitedOn && !hasTripDate));
  if (row.removedAt !== undefined || !hasOwnWords) {
    await ctx.db.delete("sacredBharatVisits", row._id);
  } else if (row.tripAccessId) {
    await patchWithE2eOwnership(ctx, "sacredBharatVisits", row._id, {
      tripAccessId: undefined,
      visitedOn: hasTripDate ? undefined : row.visitedOn,
    });
  }
}

/** Hands a stamp to another trip. A date the pilgrim wrote on it stays. */
async function moveStamp(ctx: MutationCtx, row: VisitRow, { link, visitedOn }: Stamp) {
  const old = hasStampLink(row) ? await stampStateOf(ctx, row) : null;
  const isTripDate = old ? old.hasTripDate : row.visitedOn === undefined;
  await patchWithE2eOwnership(ctx, "sacredBharatVisits", row._id, {
    citiusBookingId: link.citiusBookingId,
    tripAccessId: link.tripAccessId,
    visitedOn:
      row.source === "citius_booking" && row.removedAt === undefined && isTripDate
        ? visitedOn
        : row.visitedOn,
  });
}

/**
 * Makes one person's trip stamps match their trips. It can run any number of times, in any order.
 * It puts nobody on the leaderboard, only refreshes the points of someone who joined it.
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
  const rowByPlace = new Map(
    rows.flatMap((row) => {
      const siteId = resolveSiteId(row.templeId);
      return siteId ? [[siteId, row] as const] : [];
    })
  );
  await Promise.all([
    ...rows.map(async (row) => {
      if (hasStampLink(row) && !earned.has(resolveSiteId(row.templeId) ?? "")) {
        const { hasTripDate, stands } = await stampStateOf(ctx, row);
        if (!stands) {
          await releaseStamp(ctx, row, hasTripDate);
        }
      }
    }),
    ...Array.from(earned, async ([templeId, stamp]) => {
      const row = rowByPlace.get(templeId);
      const { citiusBookingId, tripAccessId } = stamp.link;
      if (!row) {
        await insertWithE2eOwnership(ctx, "sacredBharatVisits", {
          authUserId,
          ...stamp.link,
          source: "citius_booking",
          templeId,
          visitedAt: now,
          visitedOn: stamp.visitedOn,
        });
      } else if (row.citiusBookingId !== citiusBookingId || row.tripAccessId !== tripAccessId) {
        await moveStamp(ctx, row, stamp);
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
    ]);
    return null;
  },
  returns: v.null(),
});
