import { v } from "convex/values";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery } from "./_generated/server";
import { missingProviderIds } from "./lib/bookingProviderIds";
import { boundedMigrationLimit } from "./lib/migrationBatch";
import { migrationRegistryState, startedMigrationRegistry } from "./lib/migrationRegistry";
import { assertMigrationSecret } from "./migrationAuth";

/**
 * Copies each booking's provider ids to their neutral columns (lib/bookingProviderIds). It is run
 * by hand, a page at a time, and keeps its place in the migration registry, so it can stop and go
 * on at any point. After the last page it reads every booking once more and counts what is left.
 * docs/BOOKING_PROVIDER_IDS.md has the commands.
 */

const KEY = "booking-provider-ids-v1";
const PAGE = 100;

async function registryRow(ctx: MutationCtx | QueryCtx) {
  return await ctx.db
    .query("dataMigrationRegistry")
    .withIndex("by_key", (q) => q.eq("key", KEY))
    .unique();
}

/** The dry run: how many bookings of one page the backfill would change. It writes nothing. */
export const preview = internalQuery({
  args: {
    cursor: v.union(v.string(), v.null()),
    limit: v.optional(v.number()),
    secret: v.string(),
  },
  handler: async (ctx, args) => {
    assertMigrationSecret(args.secret);
    const page = await ctx.db
      .query("bookings")
      .order("asc")
      .paginate({ cursor: args.cursor, numItems: boundedMigrationLimit(args.limit, PAGE) });
    return {
      /** Pass it to the next call. Null after the last page. */
      cursor: page.isDone ? null : page.continueCursor,
      looked: page.page.length,
      wouldChange: page.page.filter((booking) => missingProviderIds(booking)).length,
    };
  },
  returns: v.object({
    cursor: v.union(v.string(), v.null()),
    looked: v.number(),
    wouldChange: v.number(),
  }),
});

const progressValidator = v.object({
  changed: v.number(),
  /** Bookings still without their neutral ids, as far as the count has got. 0 while it copies. */
  left: v.number(),
  looked: v.number(),
  stage: v.union(v.literal("copy"), v.literal("count"), v.literal("complete")),
  /** "failed" when the count found bookings left: call it again to start over. */
  status: v.union(v.literal("failed"), v.literal("running"), v.literal("verified")),
});

/**
 * One page. Call it until `status` is "verified", which means that nothing is left. `restart`
 * begins again after that, for when code that writes only the old names has run in between.
 */
export const backfill = internalMutation({
  args: {
    limit: v.optional(v.number()),
    restart: v.optional(v.boolean()),
    secret: v.string(),
  },
  handler: async (ctx, args) => {
    assertMigrationSecret(args.secret);
    const now = Date.now();
    const known = await registryRow(ctx);
    if (known?.status === "verified" && !args.restart) {
      return {
        changed: 0,
        left: 0,
        looked: 0,
        stage: "complete" as const,
        status: "verified" as const,
      };
    }
    const goesOn = known?.status === "running" && !args.restart;
    const row = goesOn ? known : startedMigrationRegistry("copy", now);
    const page = await ctx.db
      .query("bookings")
      .order("asc")
      .paginate({ cursor: row.cursor, numItems: boundedMigrationLimit(args.limit, PAGE) });
    const missing = page.page.flatMap((booking) => {
      const ids = missingProviderIds(booking);
      return ids ? [{ id: booking._id, ids }] : [];
    });
    const isCopying = row.stage === "copy";
    if (isCopying) {
      // `updatedAt` stays: nothing about the booking has changed.
      await Promise.all(missing.map(({ id, ids }) => ctx.db.patch("bookings", id, ids)));
    }
    const left = isCopying ? 0 : row.legacyRemaining + missing.length;
    const next = isCopying && !page.isDone ? ("copy" as const) : ("count" as const);
    const settled = left === 0 ? ("verified" as const) : ("failed" as const);
    const isCounted = !isCopying && page.isDone;
    const progress = {
      cursor: page.isDone ? null : page.continueCursor,
      legacyRemaining: left,
      stage: isCounted ? ("complete" as const) : next,
      status: isCounted ? settled : ("running" as const),
    };
    const counters = {
      converted: row.converted + (isCopying ? missing.length : 0),
      processed: row.processed + (isCopying ? page.page.length : 0),
      startedAt: row.startedAt,
    };
    if (known) {
      await ctx.db.patch("dataMigrationRegistry", known._id, {
        ...counters,
        ...migrationRegistryState(progress, now),
      });
    } else {
      await ctx.db.insert("dataMigrationRegistry", {
        key: KEY,
        ...counters,
        ...migrationRegistryState(progress, now),
      });
    }
    return {
      changed: isCopying ? missing.length : 0,
      left,
      looked: page.page.length,
      stage: progress.stage,
      status: progress.status,
    };
  },
  returns: progressValidator,
});
