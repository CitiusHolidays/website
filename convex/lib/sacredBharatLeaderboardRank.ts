import { TableAggregate } from "@convex-dev/aggregate";
import { components } from "../_generated/api";
import type { DataModel, Doc } from "../_generated/dataModel";
import {
  LEADERBOARD_POLICY,
  type LeaderboardPolicy,
  NAMELESS_PILGRIM,
} from "./sacredBharatLeaderboardPolicy";

/**
 * People who joined are ranked in `joined`. People listed without being asked, which only the policy
 * in `sacredBharatLeaderboardPolicy` can do, are ranked apart in `unasked`, so that turning it off
 * hides them at once. The first tracker ranked everyone who had not opted out
 * in `eligible` and the rest in `hidden`; nothing reads those two, and
 * `sacredBharatLeaderboardRetirement` empties them.
 */
type LeaderboardNamespace = "eligible" | "hidden" | "joined" | "unasked" | "unlisted";
export const RETIRED_RANK_NAMESPACES = ["eligible", "hidden"] as const;
export type LeaderboardRankKey = [number, number, string, string, string];

type ListingFields = Pick<
  Doc<"sacredBharatLeaderboardSummaries">,
  "displayName" | "joinedAt" | "optedOut" | "templeCount"
>;

/** Listed by the policy and never asked. A first-tracker row holds an account name instead. */
export const isUnaskedRow = ({
  displayName,
  joinedAt,
  optedOut,
}: Omit<ListingFields, "templeCount">) =>
  joinedAt === undefined && !optedOut && displayName === NAMELESS_PILGRIM;

function rankNamespaceOf(summary: ListingFields): LeaderboardNamespace {
  if (summary.templeCount === 0) {
    return "unlisted";
  }
  if (summary.joinedAt !== undefined) {
    return "joined";
  }
  return isUnaskedRow(summary) ? "unasked" : "unlisted";
}

/** The rankings that make up the leaderboard under today's policy. */
export const listedNamespaces = (policy: LeaderboardPolicy = LEADERBOARD_POLICY) =>
  policy.listedWithoutAsking ? (["joined", "unasked"] as const) : (["joined"] as const);

export function leaderboardSummaryIsEligible(
  summary: ListingFields,
  policy: LeaderboardPolicy = LEADERBOARD_POLICY
) {
  const namespace = rankNamespaceOf(summary);
  return listedNamespaces(policy).some((listed) => listed === namespace);
}

function leaderboardDisplaySortKey(displayName: string) {
  return displayName.normalize("NFKD").toLowerCase();
}

export function leaderboardRankKey(
  summary: Pick<
    Doc<"sacredBharatLeaderboardSummaries">,
    "authUserId" | "displayName" | "score" | "templeCount"
  >
): LeaderboardRankKey {
  return [
    -summary.score,
    -summary.templeCount,
    leaderboardDisplaySortKey(summary.displayName),
    summary.displayName,
    summary.authUserId,
  ];
}

/** Best first, as the ranking stores them. */
export function compareLeaderboardRows(
  left: Parameters<typeof leaderboardRankKey>[0],
  right: Parameters<typeof leaderboardRankKey>[0]
) {
  const rightKey = leaderboardRankKey(right);
  for (const [index, part] of leaderboardRankKey(left).entries()) {
    if (part !== rightKey[index]) {
      return part < rightKey[index] ? -1 : 1;
    }
  }
  return 0;
}

const component = components.sacredBharatLeaderboardRanks;

export const sacredBharatLeaderboardRanks = new TableAggregate<{
  DataModel: DataModel;
  Key: LeaderboardRankKey;
  Namespace: LeaderboardNamespace;
  TableName: "sacredBharatLeaderboardSummaries";
}>(component, {
  // The stored tree has no name. Giving it one would start a second, empty tree.
  name: undefined,
  namespace: rankNamespaceOf,
  sortKey: leaderboardRankKey,
});
