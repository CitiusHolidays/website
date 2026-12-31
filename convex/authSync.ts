import { paginationOptsValidator, type UserIdentity } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { MutationCtx } from "./_generated/server";
import { internalMutation, mutation } from "./_generated/server";
import { getPortalAccess } from "./crm/lib/staffAccess";
import { portalAccessResultValidator } from "./crm/staffSettingsReturnContracts";
import { legacyAuthUserId } from "./lib/authIdentity";
import { PAGE_LOAD_SYNC, syncAuthRecords } from "./lib/authSync";
import { ensureCanonicalIdentityLink } from "./lib/customerIdentityAccess";
import { isRuntimeString } from "./lib/runtimeValues";
import { processStaffAuthLinkBatch } from "./lib/staffAuthRepair";
import { authRepairResultValidator, authSyncResultValidator } from "./publicReturnContracts";

const getIdentityOrThrow = async (ctx: MutationCtx) => {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new ConvexError("UNAUTHORIZED");
  }
  return identity;
};

const identityToSyncInput = (identity: UserIdentity) => ({
  email: identity.email ?? "",
  image: isRuntimeString(identity.picture) ? identity.picture : undefined,
  legacyAuthUserId: legacyAuthUserId(identity) ?? undefined,
  name: identity.name ?? undefined,
});

/**
 * Better Auth's hooks know a person by the bare user id. After their first page load the profile is
 * stored under the canonical id, and `authIdentityLinks` says which one. Without a single live link
 * to a stored profile the person stays the bare id, and the next page load joins the two.
 */
async function storedIdentityOf(ctx: MutationCtx, authUserId: string) {
  const links = await ctx.db
    .query("authIdentityLinks")
    .withIndex("by_legacyAuthUserId", (q) => q.eq("legacyAuthUserId", authUserId))
    .take(2);
  const [link] = links;
  if (links.length !== 1 || link.status !== "linked") {
    return { authUserId };
  }
  const profile = await ctx.db
    .query("userProfiles")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", link.canonicalAuthUserId))
    .first();
  return profile && !profile.archivedAt
    ? { authUserId: link.canonicalAuthUserId, legacyAuthUserId: authUserId }
    : { authUserId };
}

export const syncFromIdentity = internalMutation({
  args: {
    authUserId: v.string(),
    email: v.string(),
    image: v.optional(v.string()),
    legacyAuthUserId: v.optional(v.string()),
    name: v.optional(v.string()),
  },
  handler: async (ctx, args) =>
    await syncAuthRecords(ctx, {
      ...args,
      ...(await storedIdentityOf(ctx, args.authUserId.trim())),
    }),
  returns: authSyncResultValidator,
});

export const syncMyAuthIdentity = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await getIdentityOrThrow(ctx);
    const authUserId = await ensureCanonicalIdentityLink(ctx, identity);
    return await syncAuthRecords(
      ctx,
      { ...identityToSyncInput(identity), authUserId },
      PAGE_LOAD_SYNC
    );
  },
  returns: authSyncResultValidator,
});

/**
 * The portal's sign-in bootstrap in one round trip: sync this login's identity,
 * then read portal access in the same transaction, so access always reflects
 * the sync (a first sign-in links the staff record here).
 */
export const syncMyPortalAccess = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await getIdentityOrThrow(ctx);
    const authUserId = await ensureCanonicalIdentityLink(ctx, identity);
    await syncAuthRecords(ctx, { ...identityToSyncInput(identity), authUserId }, PAGE_LOAD_SYNC);
    return await getPortalAccess(ctx);
  },
  returns: portalAccessResultValidator,
});

export const repairAuthLinks = mutation({
  args: {
    mode: v.union(v.literal("inventory"), v.literal("repair")),
    paginationOpts: paginationOptsValidator,
    secret: v.string(),
  },
  handler: processStaffAuthLinkBatch,
  returns: authRepairResultValidator,
});
