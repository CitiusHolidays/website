import { v } from "convex/values";

const levelValidator = v.object({
  maxScore: v.union(v.number(), v.null()),
  minScore: v.number(),
  slug: v.string(),
  title: v.string(),
});
const visitValidator = v.object({
  /** The date is the month of a Citius trip, which the pilgrim has not replaced by their own. */
  isTripDate: v.boolean(),
  note: v.union(v.string(), v.null()),
  source: v.union(v.literal("self"), v.literal("citius_booking")),
  templeId: v.string(),
  visitedAt: v.number(),
  visitedOn: v.union(v.string(), v.null()),
});
const wishlistValidator = v.object({
  createdAt: v.number(),
  itemId: v.string(),
  itemType: v.union(v.literal("temple"), v.literal("trail")),
});
export const sacredProgressValidator = v.object({
  completedTrailCount: v.number(),
  level: levelValidator,
  levelSlug: v.string(),
  levelTitle: v.string(),
  score: v.number(),
  templeCount: v.number(),
  totalTrails: v.number(),
  /** When the newest thing in it was saved. A removal sends it back, to spare what came later. */
  version: v.number(),
  visitedTempleIds: v.array(v.string()),
  visits: v.array(visitValidator),
  wishlist: v.array(wishlistValidator),
});
export const nullableSacredProgressValidator = v.union(sacredProgressValidator, v.null());

export const passportProfileValidator = v.object({
  bio: v.string(),
  displayName: v.string(),
  homeCity: v.string(),
  id: v.id("sacredBharatProfiles"),
  isPublic: v.boolean(),
  shareRecentVisits: v.boolean(),
  shareWishlist: v.boolean(),
  slug: v.string(),
});
export const nullablePassportProfileValidator = v.union(passportProfileValidator, v.null());
export const passportProfileIdResultValidator = v.object({
  id: v.id("sacredBharatProfiles"),
  slug: v.string(),
});
export const leaderboardEntryValidator = v.object({
  displayName: v.string(),
  isCurrentUser: v.boolean(),
  rank: v.number(),
  score: v.number(),
  templeCount: v.number(),
});
export const leaderboardResultValidator = v.array(leaderboardEntryValidator);
/** Null until the person joins. The rank is null until they have visited a place. */
const leaderboardStandingValidator = v.object({
  displayName: v.string(),
  rank: v.union(v.number(), v.null()),
  score: v.number(),
  templeCount: v.number(),
  totalPlayers: v.number(),
});
export const leaderboardWithMeResultValidator = v.object({
  entries: v.array(leaderboardEntryValidator),
  myRank: v.union(leaderboardStandingValidator, v.null()),
});
export const myLeaderboardRankResultValidator = v.union(v.null(), leaderboardStandingValidator);

export const groupCreateResultValidator = v.object({
  id: v.id("sacredBharatGroups"),
  inviteCode: v.string(),
});
export const groupIdResultValidator = v.object({ id: v.id("sacredBharatGroups") });
export const groupJoinResultValidator = v.union(
  groupIdResultValidator,
  v.object({
    rateLimited: v.literal(true),
    retryAfterMs: v.number(),
  }),
  v.object({ notFound: v.literal(true) }),
  v.object({ full: v.literal(true), memberLimit: v.number() })
);
const groupRoleValidator = v.union(v.literal("owner"), v.literal("member"));
export const myGroupsResultValidator = v.array(
  v.object({
    id: v.id("sacredBharatGroups"),
    inviteCode: v.string(),
    memberCount: v.number(),
    name: v.string(),
    role: groupRoleValidator,
  })
);
export const groupLeaderboardResultValidator = v.object({
  entries: v.array(
    v.object({
      displayName: v.string(),
      isCurrentUser: v.boolean(),
      levelTitle: v.string(),
      memberId: v.id("sacredBharatGroupMembers"),
      rank: v.number(),
      score: v.number(),
      templeCount: v.number(),
    })
  ),
  group: v.object({
    id: v.id("sacredBharatGroups"),
    inviteCode: v.string(),
    memberCount: v.number(),
    name: v.string(),
    role: groupRoleValidator,
  }),
});

/** A shared passport: the chosen name, points and number of places. Never which places. */
export const publicPassportResultValidator = v.union(
  v.null(),
  v.object({
    displayName: v.string(),
    levelTitle: v.string(),
    rank: v.union(v.number(), v.null()),
    score: v.number(),
    slug: v.string(),
    templeCount: v.number(),
  })
);
