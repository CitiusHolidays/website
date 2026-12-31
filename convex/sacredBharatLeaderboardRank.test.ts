import { describe, expect, test } from "bun:test";
import {
  leaderboardRankKey,
  leaderboardSummaryIsEligible,
} from "./lib/sacredBharatLeaderboardRank";

interface RankRow {
  authUserId: string;
  displayName: string;
  joinedAt?: number;
  score: number;
  templeCount: number;
}

const row = (overrides: Partial<RankRow> = {}): RankRow => ({
  authUserId: "auth_default",
  displayName: "Yatri",
  joinedAt: 1,
  score: 100,
  templeCount: 2,
  ...overrides,
});

describe("Sacred Bharat ranking", () => {
  test("Uses one ascending key for score, temples, name, and identity", () => {
    const highScore = row({ authUserId: "high", score: 200 });
    const moreTemples = row({ authUserId: "temples", templeCount: 3 });
    const nameFirst = row({ authUserId: "name", displayName: "A Yatri" });
    const identityFirst = row({ authUserId: "auth_a" });
    const identitySecond = row({ authUserId: "auth_b" });

    // The ranking stores rows in ascending key order, comparing one part after another.
    const byKey = (left: RankRow, right: RankRow) => {
      const rightKey = leaderboardRankKey(right);
      const part = leaderboardRankKey(left).findIndex((value, index) => value !== rightKey[index]);
      return leaderboardRankKey(left)[part] < rightKey[part] ? -1 : 1;
    };
    const sorted = [identitySecond, nameFirst, moreTemples, identityFirst, highScore].sort(byKey);
    expect(sorted.map(({ authUserId }) => authUserId)).toEqual([
      "high",
      "temples",
      "name",
      "auth_a",
      "auth_b",
    ]);
    expect(leaderboardRankKey(highScore)[0]).toBe(-200);
  });

  test("Lists only people who joined and have a place", () => {
    expect(leaderboardSummaryIsEligible(row())).toBe(true);
    expect(leaderboardSummaryIsEligible(row({ joinedAt: undefined }))).toBe(false);
    expect(leaderboardSummaryIsEligible(row({ templeCount: 0 }))).toBe(false);
  });
});
