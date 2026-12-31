export interface LeaderboardPolicy {
  listedWithoutAsking: boolean;
}

/**
 * PROVISIONAL (asked 2026-12-30): nobody is on the leaderboard until they join under a name they
 * chose. For a leaderboard that lists everyone until they leave, set `listedWithoutAsking` to true:
 * people then appear as `NAMELESS_PILGRIM`, never under an account name, once they next save a
 * visit, and leaving still holds. Set it back to false and whoever never chose is hidden at once.
 */
export const LEADERBOARD_POLICY: LeaderboardPolicy = {
  listedWithoutAsking: false,
};

/** Shown for anyone who has not chosen a name. Never fall back to the account's name. */
export const NAMELESS_PILGRIM = "A sacred pilgrim";
