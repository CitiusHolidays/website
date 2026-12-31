import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "../crm/lib/e2eOwnership";
import {
  LEADERBOARD_POLICY,
  type LeaderboardPolicy,
  NAMELESS_PILGRIM,
} from "./sacredBharatLeaderboardPolicy";
import { sacredBharatLeaderboardRanks } from "./sacredBharatLeaderboardRank";
import { computeProgressSummary } from "./sacredBharatScoring";
import { loadVisits } from "./sacredBharatVisits";

type LeaderboardRow = Doc<"sacredBharatLeaderboardSummaries">;

export async function leaderboardRowOf(ctx: QueryCtx | MutationCtx, authUserId: string) {
  return await ctx.db
    .query("sacredBharatLeaderboardSummaries")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
    .unique();
}

/** The only name anyone else may see: the one chosen when joining. */
export async function publicNameOf(ctx: QueryCtx | MutationCtx, authUserId: string) {
  const row = await leaderboardRowOf(ctx, authUserId);
  return row?.joinedAt === undefined ? NAMELESS_PILGRIM : row.displayName;
}

/** The person's own id and the older sign-in ids linked to it. */
export async function linkedIdentityIds(ctx: QueryCtx | MutationCtx, authUserId: string) {
  const links = await ctx.db
    .query("authIdentityLinks")
    .withIndex("by_canonicalAuthUserId", (q) => q.eq("canonicalAuthUserId", authUserId))
    .take(10);
  return [
    authUserId,
    ...links.flatMap((link) => (link.status === "linked" ? [link.legacyAuthUserId] : [])),
  ];
}

async function hasLeft(ctx: MutationCtx, authUserId: string) {
  const profile = await ctx.db
    .query("userProfiles")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
    .unique();
  return profile?.sacredBharatLeaderboardOptOut === true;
}

/** Works the entry out again from the saved visits. Nobody is added who did not join. */
async function writeEntry(
  ctx: MutationCtx,
  authUserId: string,
  existing: LeaderboardRow | null,
  entry: { displayName: string; joinedAt: number; updatedAt: number }
) {
  const visits = await loadVisits(ctx, await linkedIdentityIds(ctx, authUserId));
  const summary = computeProgressSummary(visits.map((visit) => visit.templeId));
  const payload = {
    authUserId,
    completedTrailCount: summary.completedTrailCount,
    levelSlug: summary.levelSlug,
    levelTitle: summary.levelTitle,
    optedOut: false,
    passportSlug: null,
    score: summary.score,
    templeCount: summary.templeCount,
    ...entry,
  };
  if (existing) {
    await patchWithE2eOwnership(ctx, "sacredBharatLeaderboardSummaries", existing._id, payload);
    await sacredBharatLeaderboardRanks.replaceOrInsert(ctx, existing, { ...existing, ...payload });
    return;
  }
  const id = await insertWithE2eOwnership(ctx, "sacredBharatLeaderboardSummaries", payload);
  const inserted = await ctx.db.get("sacredBharatLeaderboardSummaries", id);
  if (!inserted) {
    throw new Error("Sacred Bharat leaderboard entry was not readable after insert");
  }
  await sacredBharatLeaderboardRanks.insertIfDoesNotExist(ctx, inserted);
}

/** Call after anything that changes a person's visits. */
export async function refreshLeaderboardEntry(
  ctx: MutationCtx,
  authUserId: string,
  updatedAt = Date.now(),
  policy: LeaderboardPolicy = LEADERBOARD_POLICY
) {
  const existing = await leaderboardRowOf(ctx, authUserId);
  if (existing?.joinedAt !== undefined) {
    await writeEntry(ctx, authUserId, existing, {
      displayName: existing.displayName,
      joinedAt: existing.joinedAt,
      updatedAt,
    });
  } else if (policy.listedWithoutAsking && !(await hasLeft(ctx, authUserId))) {
    await writeEntry(ctx, authUserId, existing, {
      displayName: NAMELESS_PILGRIM,
      joinedAt: updatedAt,
      updatedAt,
    });
  }
}

/** Remembers the choice on the account, so that no later setting can undo it. */
async function rememberChoice(ctx: MutationCtx, authUserId: string, left: boolean, now: number) {
  const profile = await ctx.db
    .query("userProfiles")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
    .unique();
  if (profile && profile.sacredBharatLeaderboardOptOut !== left) {
    await ctx.db.patch("userProfiles", profile._id, {
      sacredBharatLeaderboardOptOut: left,
      updatedAt: now,
    });
  }
}

export async function joinLeaderboardAs(
  ctx: MutationCtx,
  authUserId: string,
  chosenName: string,
  now: number
) {
  const existing = await leaderboardRowOf(ctx, authUserId);
  await writeEntry(ctx, authUserId, existing, {
    displayName: chosenName,
    joinedAt: existing?.joinedAt ?? now,
    updatedAt: now,
  });
  await rememberChoice(ctx, authUserId, false, now);
}

/** Removes a row and its place in the ranking together. Never delete a row any other way. */
export async function deleteLeaderboardRow(ctx: MutationCtx, row: LeaderboardRow) {
  await sacredBharatLeaderboardRanks.deleteIfExists(ctx, row);
  await ctx.db.delete("sacredBharatLeaderboardSummaries", row._id);
}

export async function leaveLeaderboardNow(
  ctx: MutationCtx,
  { authUserId, identityIds }: { authUserId: string; identityIds: string[] },
  now: number
) {
  const rows = await Promise.all(identityIds.map((id) => leaderboardRowOf(ctx, id)));
  await Promise.all(rows.flatMap((row) => (row ? [deleteLeaderboardRow(ctx, row)] : [])));
  await rememberChoice(ctx, authUserId, true, now);
}

export async function refreshExistingSacredBharatLeaderboardSummaries(
  ctx: MutationCtx,
  authUserIds: Array<string | undefined>,
  updatedAt = Date.now()
) {
  const ids = [...new Set(authUserIds.filter((value): value is string => Boolean(value)))];
  await Promise.all(
    ids.map(async (authUserId) => {
      const row = await leaderboardRowOf(ctx, authUserId);
      if (row?.joinedAt !== undefined) {
        await refreshLeaderboardEntry(ctx, authUserId, updatedAt);
      }
    })
  );
}
