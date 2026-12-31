import { ConvexError, v } from "convex/values";
import { resolveSiteId } from "../src/lib/sacredBharat/catalogue";
import { checkChosenName } from "../src/lib/sacredBharat/chosenName";
import { parseVisitDate, resolvePlannedItem } from "../src/lib/sacredBharat/passportDraft";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { boundedText } from "./lib/boundedText";
import {
  authorizedCustomerIdentityIds,
  ensureCanonicalIdentityLink,
} from "./lib/customerIdentityAccess";
import { applyGuestProgressMerge } from "./lib/sacredBharatGuestMerge";
import {
  joinLeaderboardAs,
  leaveLeaderboardNow,
  passportOwnerOf,
  publicNameOf,
  refreshLeaderboardEntry,
} from "./lib/sacredBharatLeaderboard";
import { computeProgressSummary, getLevelForScore } from "./lib/sacredBharatScoring";
import {
  loadPlanned,
  loadVersionedVisits,
  loadVisits,
  removeEverything,
  removeVisit,
  saveVisit,
  setPlanned,
} from "./lib/sacredBharatVisits";
import {
  archiveGroupHandler,
  createGroupHandler,
  getGroupLeaderboardHandler,
  joinGroupByInviteCodeHandler,
  leaveGroupHandler,
  listMyGroupsHandler,
  renameGroupHandler,
  rotateGroupInviteCodeHandler,
} from "./sacredBharatGroups";
import {
  getLeaderboardHandler,
  getLeaderboardWithMeHandler,
  getMyLeaderboardRankHandler,
  standingOf,
} from "./sacredBharatLeaderboard";
import {
  groupCreateResultValidator,
  groupIdResultValidator,
  groupJoinResultValidator,
  groupLeaderboardResultValidator,
  leaderboardResultValidator,
  leaderboardWithMeResultValidator,
  myGroupsResultValidator,
  myLeaderboardRankResultValidator,
  nullablePassportProfileValidator,
  nullableSacredProgressValidator,
  passportProfileIdResultValidator,
  publicPassportResultValidator,
  sacredProgressValidator,
} from "./sacredBharatReturnContracts";

const now = () => Date.now();
const MAX_NOTE_LENGTH = 500;
/** Several times the catalogue. A larger draft was not made by our pages. */
const MAX_DRAFT_ITEMS = 1000;
/** The saved word for a circuit is "trail". */
const plannedItemValidator = v.object({
  itemId: v.string(),
  itemType: v.union(v.literal("temple"), v.literal("trail")),
});
/** The page's own name for one change, the same every time it is sent. */
const changeValidator = v.optional(v.string());
const MAX_CHANGE_LENGTH = 64;
/** See `Seen` in `lib/sacredBharatVisits.ts`. */
const seenValidator = v.object({ changes: v.array(v.string()), version: v.number() });
const RESERVED_PASSPORT_SLUGS = new Set(["leaderboard", "trails", "groups", "challenges", "admin"]);

const getIdentity = async (ctx: QueryCtx | MutationCtx) => await ctx.auth.getUserIdentity();

const getIdentityOrThrow = async (ctx: QueryCtx | MutationCtx) => {
  const identity = await getIdentity(ctx);
  if (!identity) {
    throw new ConvexError("UNAUTHORIZED");
  }
  return identity;
};

async function mutationIdentity(
  ctx: MutationCtx,
  identity: Awaited<ReturnType<typeof getIdentityOrThrow>>
) {
  const authUserId = await ensureCanonicalIdentityLink(ctx, identity);
  return { authUserId, identityIds: await authorizedCustomerIdentityIds(ctx, identity) };
}

/** The signed-in person's whole passport. Points come from the saved places, never from a caller. */
async function buildProgressPayload(ctx: QueryCtx | MutationCtx, identityIds: string[]) {
  const [{ version, visits }, planned] = await Promise.all([
    loadVersionedVisits(ctx, identityIds),
    loadPlanned(ctx, identityIds),
  ]);
  const visitedTempleIds = visits.map((visit) => visit.templeId);
  const summary = computeProgressSummary(visitedTempleIds);
  return {
    ...summary,
    level: getLevelForScore(summary.score),
    version: Math.max(version, planned.version),
    visitedTempleIds,
    visits,
    wishlist: planned.wishlist,
  };
}

function checkedChange(change: string | undefined) {
  if ((change?.length ?? 0) > MAX_CHANGE_LENGTH) {
    throw new ConvexError("INVALID_CHANGE");
  }
  return change;
}

function knownTempleId(id: string) {
  const templeId = resolveSiteId(id);
  if (!templeId) {
    throw new ConvexError("INVALID_TEMPLE");
  }
  return templeId;
}

/** A missing date means no change and `null` clears it. Anything else must be a real past date. */
function checkedVisitDate(value: string | null | undefined, at: number) {
  if (value === undefined || value === null) {
    return value;
  }
  const visitedOn = parseVisitDate(value, at);
  if (!visitedOn) {
    throw new ConvexError("INVALID_VISIT_DATE");
  }
  return visitedOn;
}

function checkedName(value: string) {
  const { name, problem } = checkChosenName(value);
  if (problem) {
    throw new ConvexError({ code: "INVALID_NAME", problem });
  }
  return name;
}

function normalizePassportSlug(value: string) {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug || RESERVED_PASSPORT_SLUGS.has(slug)) {
    throw new ConvexError("PASSPORT_SLUG_RESERVED");
  }
  if (slug.length < 3 || slug.length > 48) {
    throw new ConvexError("PASSPORT_SLUG_INVALID");
  }
  return slug;
}

async function getPassportProfileForUser(ctx: QueryCtx | MutationCtx, authUserId: string) {
  return await ctx.db
    .query("sacredBharatProfiles")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
    .unique();
}

async function getPassportProfileForIdentityIds(
  ctx: QueryCtx | MutationCtx,
  identityIds: string[]
) {
  const profiles = await Promise.all(
    identityIds.map((authUserId) => getPassportProfileForUser(ctx, authUserId))
  );
  return profiles.find(Boolean) ?? null;
}

export const getMyProgress = query({
  args: {},
  handler: async (ctx) => {
    const identity = await getIdentity(ctx);
    if (!identity) {
      return null;
    }
    return await buildProgressPayload(ctx, await authorizedCustomerIdentityIds(ctx, identity));
  },
  returns: nullableSacredProgressValidator,
});

/** Marks a place visited, or changes the date or note of a visit. Safe to repeat. */
export const markTempleVisited = mutation({
  args: {
    change: changeValidator,
    note: v.optional(v.string()),
    seen: v.optional(seenValidator),
    templeId: v.string(),
    visitedOn: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const identity = await getIdentityOrThrow(ctx);
    const owner = await mutationIdentity(ctx, identity);
    const timestamp = now();
    const templeId = knownTempleId(args.templeId);
    if ((args.note?.length ?? 0) > MAX_NOTE_LENGTH) {
      throw new ConvexError("NOTE_TOO_LONG");
    }
    const visitedOn = checkedVisitDate(args.visitedOn, timestamp);
    const { note, seen } = args;
    const change = checkedChange(args.change);
    await saveVisit(ctx, owner, { change, note, seen, templeId, visitedOn }, timestamp);
    await refreshLeaderboardEntry(ctx, owner.authUserId, timestamp);
    return await buildProgressPayload(ctx, owner.identityIds);
  },
  returns: sacredProgressValidator,
});

export const getMyPassportProfile = query({
  args: {},
  handler: async (ctx) => {
    const identity = await getIdentity(ctx);
    if (!identity) {
      return null;
    }
    const profile = await getPassportProfileForIdentityIds(
      ctx,
      await authorizedCustomerIdentityIds(ctx, identity)
    );
    return profile
      ? {
          bio: profile.bio ?? "",
          displayName: profile.displayName,
          homeCity: profile.homeCity ?? "",
          id: profile._id,
          isPublic: profile.isPublic,
          shareRecentVisits: profile.shareRecentVisits,
          shareWishlist: profile.shareWishlist,
          slug: profile.slug,
        }
      : null;
  },
  returns: nullablePassportProfileValidator,
});

const LONGEST_BIO = 500;
const LONGEST_HOME_CITY = 80;

export const upsertMyPassportProfile = mutation({
  args: {
    bio: v.optional(v.string()),
    displayName: v.string(),
    homeCity: v.optional(v.string()),
    isPublic: v.boolean(),
    shareRecentVisits: v.boolean(),
    shareWishlist: v.boolean(),
    slug: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await getIdentityOrThrow(ctx);
    const { authUserId, identityIds } = await mutationIdentity(ctx, identity);
    const slug = normalizePassportSlug(args.slug);
    const [existingSlug, existing] = await Promise.all([
      ctx.db
        .query("sacredBharatProfiles")
        .withIndex("by_slug", (q) => q.eq("slug", slug))
        .unique(),
      getPassportProfileForIdentityIds(ctx, identityIds),
    ]);
    if (existingSlug && !identityIds.includes(existingSlug.authUserId)) {
      throw new ConvexError("PASSPORT_SLUG_TAKEN");
    }
    const timestamp = now();
    const patch = {
      bio: args.bio && boundedText(args.bio, "Your bio", LONGEST_BIO),
      displayName: checkedName(args.displayName),
      homeCity: args.homeCity && boundedText(args.homeCity, "Your home city", LONGEST_HOME_CITY),
      isPublic: args.isPublic,
      shareRecentVisits: args.shareRecentVisits,
      shareWishlist: args.shareWishlist,
      slug,
      updatedAt: timestamp,
    };
    if (existing) {
      await ctx.db.patch("sacredBharatProfiles", existing._id, patch);
      return { id: existing._id, slug };
    }
    const id = await ctx.db.insert("sacredBharatProfiles", {
      authUserId,
      ...patch,
      createdAt: timestamp,
    });
    return { id, slug };
  },
  returns: passportProfileIdResultValidator,
});

/** Takes a visit off. With `seen`, a visit that was saved after the press stays. */
export const unmarkTempleVisited = mutation({
  args: { seen: v.optional(seenValidator), templeId: v.string() },
  handler: async (ctx, args) => {
    const identity = await getIdentityOrThrow(ctx);
    const owner = await mutationIdentity(ctx, identity);
    const timestamp = now();
    await removeVisit(ctx, owner, knownTempleId(args.templeId), timestamp, args.seen);
    await refreshLeaderboardEntry(ctx, owner.authUserId, timestamp);
    return await buildProgressPayload(ctx, owner.identityIds);
  },
  returns: sacredProgressValidator,
});

/** The server's own time, for a page that starts again. A mutation, since a query may be a copy. */
export const readServerTime = mutation({
  args: {},
  handler: async (ctx) => {
    await getIdentityOrThrow(ctx);
    return now();
  },
  returns: v.number(),
});

/**
 * Starts the passport again: removes every visit and plan the page had seen. What was saved after
 * the press stays, so a late or repeated call is safe. A leaderboard name stays too. After `until`,
 * in the server's own time, it does nothing: by then the person has been told to press again.
 */
export const clearMyPassport = mutation({
  args: { seen: seenValidator, until: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const identity = await getIdentityOrThrow(ctx);
    const owner = await mutationIdentity(ctx, identity);
    const timestamp = now();
    if (args.until !== undefined && timestamp > args.until) {
      throw new ConvexError("TOO_LATE");
    }
    await removeEverything(ctx, owner, timestamp, args.seen);
    await refreshLeaderboardEntry(ctx, owner.authUserId, timestamp);
    return await buildProgressPayload(ctx, owner.identityIds);
  },
  returns: sacredProgressValidator,
});

/**
 * Joins a guest's passport to the account after sign-in. Running it twice, or from two tabs, gives
 * the same passport as running it once. It accepts no points: any other field is refused.
 */
export const mergeGuestProgress = mutation({
  args: {
    change: changeValidator,
    seen: v.optional(seenValidator),
    templeIds: v.optional(v.array(v.string())),
    visits: v.optional(
      v.array(v.object({ templeId: v.string(), visitedOn: v.optional(v.string()) }))
    ),
    wishlist: v.optional(v.array(plannedItemValidator)),
  },
  handler: async (ctx, args) => {
    const identity = await getIdentityOrThrow(ctx);
    const owner = await mutationIdentity(ctx, identity);
    const timestamp = now();
    checkedChange(args.change);
    const sent = [args.templeIds, args.visits, args.wishlist];
    if (sent.some((items) => (items?.length ?? 0) > MAX_DRAFT_ITEMS)) {
      throw new ConvexError("DRAFT_TOO_LARGE");
    }
    await applyGuestProgressMerge(ctx, owner, args, timestamp);
    await refreshLeaderboardEntry(ctx, owner.authUserId, timestamp);
    return await buildProgressPayload(ctx, owner.identityIds);
  },
  returns: sacredProgressValidator,
});

/** Plans a place or a circuit. Send `planned` to say which way; without it the plan switches. */
export const toggleWishlistItem = mutation({
  args: {
    ...plannedItemValidator.fields,
    change: changeValidator,
    planned: v.optional(v.boolean()),
    seen: v.optional(seenValidator),
  },
  handler: async (ctx, args) => {
    const identity = await getIdentityOrThrow(ctx);
    const owner = await mutationIdentity(ctx, identity);
    const { itemId, itemType, planned, seen } = args;
    const change = checkedChange(args.change);
    const item = resolvePlannedItem({ itemId, itemType });
    if (!item) {
      throw new ConvexError("INVALID_PLANNED_ITEM");
    }
    await setPlanned(ctx, owner, item, now(), { change, planned, seen });
    return await buildProgressPayload(ctx, owner.identityIds);
  },
  returns: sacredProgressValidator,
});

/** Puts the signed-in person on the leaderboard under a name they chose, or changes that name. */
export const joinLeaderboard = mutation({
  args: { name: v.string() },
  handler: async (ctx, args) => {
    const identity = await getIdentityOrThrow(ctx);
    const { authUserId, identityIds } = await mutationIdentity(ctx, identity);
    await joinLeaderboardAs(ctx, authUserId, checkedName(args.name), now());
    return await standingOf(ctx, identityIds);
  },
  returns: myLeaderboardRankResultValidator,
});

/** Takes the person off the leaderboard at once. Their passport stays as it is. */
export const leaveLeaderboard = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await getIdentityOrThrow(ctx);
    await leaveLeaderboardNow(ctx, await mutationIdentity(ctx, identity), now());
    return null;
  },
  returns: v.null(),
});

export const getLeaderboard = query({
  args: { limit: v.optional(v.number()) },
  handler: getLeaderboardHandler,
  returns: leaderboardResultValidator,
});

export const getLeaderboardWithMe = query({
  args: { limit: v.optional(v.number()) },
  handler: getLeaderboardWithMeHandler,
  returns: leaderboardWithMeResultValidator,
});

export const getMyLeaderboardRank = query({
  args: {},
  handler: getMyLeaderboardRankHandler,
  returns: myLeaderboardRankResultValidator,
});
export const createGroup = mutation({
  args: { name: v.string() },
  handler: createGroupHandler,
  returns: groupCreateResultValidator,
});

export const rotateGroupInviteCode = mutation({
  args: { groupId: v.string() },
  handler: rotateGroupInviteCodeHandler,
  returns: groupCreateResultValidator,
});

export const joinGroupByInviteCode = mutation({
  args: { inviteCode: v.string() },
  handler: joinGroupByInviteCodeHandler,
  returns: groupJoinResultValidator,
});

export const listMyGroups = query({
  args: {},
  handler: listMyGroupsHandler,
  returns: myGroupsResultValidator,
});

export const getGroupLeaderboard = query({
  args: { groupId: v.string() },
  handler: getGroupLeaderboardHandler,
  returns: groupLeaderboardResultValidator,
});

export const renameGroup = mutation({
  args: { groupId: v.string(), name: v.string() },
  handler: renameGroupHandler,
  returns: groupIdResultValidator,
});

export const archiveGroup = mutation({
  args: { groupId: v.string() },
  handler: archiveGroupHandler,
  returns: groupIdResultValidator,
});

export const leaveGroup = mutation({
  args: { groupId: v.string() },
  handler: leaveGroupHandler,
  returns: groupIdResultValidator,
});
/** A passport its owner made public. It never says which places, and never an account's name. */
export const getPublicPassportBySlug = query({
  args: { slug: v.string() },
  handler: async (ctx, args) => {
    const slug = normalizePassportSlug(args.slug);
    const passport = await ctx.db
      .query("sacredBharatProfiles")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .unique();
    if (!passport?.isPublic) {
      return null;
    }
    const { identityIds } = await passportOwnerOf(ctx, passport.authUserId);
    const [visits, displayName, standing] = await Promise.all([
      loadVisits(ctx, identityIds),
      publicNameOf(ctx, passport.authUserId),
      standingOf(ctx, identityIds),
    ]);
    const { levelTitle, score, templeCount } = computeProgressSummary(
      visits.map((visit) => visit.templeId)
    );
    return { displayName, levelTitle, rank: standing?.rank ?? null, score, slug, templeCount };
  },
  returns: publicPassportResultValidator,
});
