import { TableAggregate } from "@convex-dev/aggregate";
import { components } from "../_generated/api";
import type { DataModel, Doc } from "../_generated/dataModel";

/**
 * People who joined are ranked in `joined`. The first tracker ranked everyone who had not opted out
 * in `eligible` and the rest in `hidden`; nothing reads those two, and
 * `sacredBharatLeaderboardRetirement` empties them.
 */
type LeaderboardNamespace = "eligible" | "hidden" | "joined" | "unlisted";
export const RETIRED_RANK_NAMESPACES = ["eligible", "hidden"] as const;
export type LeaderboardRankKey = [number, number, string, string, string];

export function leaderboardSummaryIsEligible(
  summary: Pick<Doc<"sacredBharatLeaderboardSummaries">, "joinedAt" | "templeCount">
) {
  return summary.joinedAt !== undefined && summary.templeCount > 0;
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

const component = components.sacredBharatLeaderboardRanks;

export const sacredBharatLeaderboardRanks = new TableAggregate<{
  DataModel: DataModel;
  Key: LeaderboardRankKey;
  Namespace: LeaderboardNamespace;
  TableName: "sacredBharatLeaderboardSummaries";
}>(component, {
  // The stored tree has no name. Giving it one would start a second, empty tree.
  name: undefined,
  namespace: (summary) => (leaderboardSummaryIsEligible(summary) ? "joined" : "unlisted"),
  sortKey: leaderboardRankKey,
});
