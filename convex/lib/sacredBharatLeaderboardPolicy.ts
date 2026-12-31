export interface LeaderboardPolicy {
  listedWithoutAsking: boolean;
}

/**
 * PROVISIONAL (asked 2026-12-30): nobody is on the leaderboard until they join under a name they
 * chose. For a leaderboard that lists everyone until they leave, set `listedWithoutAsking` to true:
 * people then appear as `namelessPilgrim`, never under an account name, and leaving still holds.
 */
export const LEADERBOARD_POLICY: LeaderboardPolicy = {
  listedWithoutAsking: false,
};

/** Shown for anyone who has not chosen a name. Never fall back to the account's name. */
export const NAMELESS_PILGRIM = "A sacred pilgrim";
