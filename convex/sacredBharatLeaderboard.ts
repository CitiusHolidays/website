import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { authorizedCustomerIdentityIds } from "./lib/customerIdentityAccess";
import { leaderboardRowOf } from "./lib/sacredBharatLeaderboard";
import {
  compareLeaderboardRows,
  leaderboardRankKey,
  leaderboardSummaryIsEligible,
  listedNamespaces,
  sacredBharatLeaderboardRanks,
} from "./lib/sacredBharatLeaderboardRank";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

const boundedLimit = (limit = DEFAULT_LIMIT) =>
  Number.isFinite(limit) ? Math.min(Math.max(Math.trunc(limit), 1), MAX_LIMIT) : DEFAULT_LIMIT;

async function topRows(ctx: QueryCtx, limit: number) {
  const pages = await Promise.all(
    listedNamespaces().map((namespace) =>
      sacredBharatLeaderboardRanks.paginate(ctx, { namespace, order: "asc", pageSize: limit })
    )
  );
  const rows = await Promise.all(
    pages.flatMap(({ page }) =>
      page.map((item) => ctx.db.get("sacredBharatLeaderboardSummaries", item.id))
    )
  );
  return rows
    .filter(
      (row): row is Doc<"sacredBharatLeaderboardSummaries"> =>
        row !== null && leaderboardSummaryIsEligible(row)
    )
    .sort(compareLeaderboardRows)
    .slice(0, limit);
}

const sum = (counts: number[]) => counts.reduce((total, count) => total + count, 0);

/** What anyone may see of a person who joined: their chosen name, points and number of places. */
function publicEntry(
  row: Doc<"sacredBharatLeaderboardSummaries">,
  index: number,
  identityIds: string[]
) {
  return {
    displayName: row.displayName,
    isCurrentUser: identityIds.includes(row.authUserId),
    rank: index + 1,
    score: row.score,
    templeCount: row.templeCount,
  };
}

/** Where one person stands. Null until they join; the rank is null until they have a place. */
export async function standingOf(ctx: QueryCtx, identityIds: string[]) {
  const rows = await Promise.all(identityIds.map((id) => leaderboardRowOf(ctx, id)));
  const row = rows.find(
    (candidate) =>
      candidate?.joinedAt !== undefined || (candidate && leaderboardSummaryIsEligible(candidate))
  );
  if (!row) {
    return null;
  }
  const namespaces = listedNamespaces();
  const [totals, before] = await Promise.all([
    Promise.all(
      namespaces.map((namespace) => sacredBharatLeaderboardRanks.count(ctx, { namespace }))
    ),
    Promise.all(
      namespaces.map((namespace) =>
        sacredBharatLeaderboardRanks.indexOf(ctx, leaderboardRankKey(row), {
          id: row._id,
          namespace,
        })
      )
    ),
  ]);
  const totalPlayers = sum(totals);
  const rank = leaderboardSummaryIsEligible(row) ? sum(before) + 1 : null;
  return {
    displayName: row.displayName,
    rank,
    score: row.score,
    templeCount: row.templeCount,
    totalPlayers,
  };
}

export async function getLeaderboardHandler(ctx: QueryCtx, args: { limit?: number }) {
  const rows = await topRows(ctx, boundedLimit(args.limit));
  return rows.map((row, index) => publicEntry(row, index, []));
}

export async function getLeaderboardWithMeHandler(ctx: QueryCtx, args: { limit?: number }) {
  const identity = await ctx.auth.getUserIdentity();
  const identityIds = identity ? await authorizedCustomerIdentityIds(ctx, identity) : [];
  const [rows, myRank] = await Promise.all([
    topRows(ctx, boundedLimit(args.limit)),
    standingOf(ctx, identityIds),
  ]);
  return { entries: rows.map((row, index) => publicEntry(row, index, identityIds)), myRank };
}

export async function getMyLeaderboardRankHandler(ctx: QueryCtx) {
  const identity = await ctx.auth.getUserIdentity();
  return identity
    ? await standingOf(ctx, await authorizedCustomerIdentityIds(ctx, identity))
    : null;
}
