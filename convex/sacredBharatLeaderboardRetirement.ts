import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { boundedMigrationLimit } from "./lib/migrationBatch";
import { NAMELESS_PILGRIM } from "./lib/sacredBharatLeaderboardPolicy";
import {
  RETIRED_RANK_NAMESPACES,
  sacredBharatLeaderboardRanks,
} from "./lib/sacredBharatLeaderboardRank";
import { assertMigrationSecret } from "./migrationAuth";

const PAGE_SIZE = 40;

/**
 * Takes account names out of the first tracker's leaderboard, which listed people who never asked.
 * Those rows are already unlisted and never read. This removes the names they still hold, and the
 * old ranking. Call it with the returned cursor until `isDone`. Repeating it changes nothing.
 */
export const retireOldLeaderboard = internalMutation({
  args: {
    cursor: v.union(v.string(), v.null()),
    limit: v.optional(v.number()),
    secret: v.string(),
  },
  handler: async (ctx, args) => {
    assertMigrationSecret(args.secret);
    const page = await ctx.db
      .query("sacredBharatLeaderboardSummaries")
      .paginate({ cursor: args.cursor, numItems: boundedMigrationLimit(args.limit, PAGE_SIZE) });
    const old = page.page.filter(
      (row) =>
        row.joinedAt === undefined &&
        (row.displayName !== NAMELESS_PILGRIM || row.passportSlug !== null)
    );
    await Promise.all([
      ...old.map(async (row) => {
        await sacredBharatLeaderboardRanks.deleteIfExists(ctx, row);
        // The old points are not today's. Whether the person had opted out stays as it was.
        await ctx.db.patch("sacredBharatLeaderboardSummaries", row._id, {
          displayName: NAMELESS_PILGRIM,
          passportSlug: null,
          score: 0,
          templeCount: 0,
        });
      }),
      ...(page.isDone
        ? RETIRED_RANK_NAMESPACES.map((namespace) =>
            sacredBharatLeaderboardRanks.clear(ctx, { namespace })
          )
        : []),
    ]);
    return { cursor: page.continueCursor, isDone: page.isDone, namesRemoved: old.length };
  },
  returns: v.object({ cursor: v.string(), isDone: v.boolean(), namesRemoved: v.number() }),
});
