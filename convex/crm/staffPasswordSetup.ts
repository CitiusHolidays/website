/**
 * A staff member's password is set only through a link emailed to their inbox: the office's setup
 * link, or a reset link, which is the same kind of link.
 *
 * Anyone can sign up on the public site with an address before the office adds that person as
 * staff, choosing the password themselves. That account cannot sign in until the address is
 * verified, and only the real person can verify it; but once they do, or once the office links
 * the account, the stranger's password would open a staff session until the real person finished
 * setup. So when provisioning links an account and when a pending staff member verifies their
 * address, a password not set through a link is removed with every session it may have opened.
 * Staff who already set their password through a link keep it.
 */
import { ConvexError, v } from "convex/values";
import { components } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { normalizeEmail } from "./lib";

const BETTER_AUTH_PAGE_SIZE = 100;
const IDENTITY_LINK_LIMIT = 50;

const paginationOpts = (cursor: string | null) => ({ cursor, numItems: BETTER_AUTH_PAGE_SIZE });

interface DeletedPage {
  continueCursor: string;
  count: number;
  isDone: boolean;
}

/** Runs a Better Auth `deleteMany` page by page until nothing matches. */
async function deleteEveryPage(deletePage: (cursor: string | null) => Promise<DeletedPage>) {
  let deleted = 0;
  let cursor: string | null = null;
  for (;;) {
    // biome-ignore lint/performance/noAwaitInLoops: each page continues from the previous page's cursor.
    const page: DeletedPage = await deletePage(cursor);
    deleted += page.count;
    if (page.isDone) {
      return deleted;
    }
    cursor = page.continueCursor;
  }
}

/** Called by Better Auth after a password reset (`onPasswordReset`): the link proved the inbox. */
export const recordPasswordSetByLink = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    const emailNormalized = normalizeEmail(args.email);
    const staff = await ctx.db
      .query("staffUsers")
      .withIndex("by_emailNormalized", (q) => q.eq("emailNormalized", emailNormalized))
      .take(2);
    const now = Date.now();
    await Promise.all(
      staff.map((row) =>
        ctx.db.patch("staffUsers", row._id, { passwordSetByLinkAt: now, updatedAt: now })
      )
    );
    return null;
  },
  returns: v.null(),
});

async function staffSetPasswordByLink(ctx: MutationCtx, staffId: Id<"staffUsers">) {
  const staff = await ctx.db.get("staffUsers", staffId);
  return staff?.passwordSetByLinkAt !== undefined;
}

/**
 * Removes the account's password and signs out every session, unless the staff member set that
 * password through a link. Returns whether a password was removed.
 */
export const discardPasswordNotSetByLink = internalMutation({
  args: { authUserId: v.string(), staffId: v.id("staffUsers") },
  handler: async (ctx, args) => {
    if (await staffSetPasswordByLink(ctx, args.staffId)) {
      return false;
    }
    const removed = await deleteEveryPage((cursor) =>
      ctx.runMutation(components.betterAuth.adapter.deleteMany, {
        input: {
          model: "account",
          where: [
            { field: "providerId", operator: "eq", value: "credential" },
            { field: "userId", operator: "eq", value: args.authUserId },
          ],
        },
        paginationOpts: paginationOpts(cursor),
      })
    );
    if (removed === 0) {
      return false;
    }
    await deleteEveryPage((cursor) =>
      ctx.runMutation(components.betterAuth.adapter.deleteMany, {
        input: {
          model: "session",
          where: [{ field: "userId", operator: "eq", value: args.authUserId }],
        },
        paginationOpts: paginationOpts(cursor),
      })
    );
    console.warn(JSON.stringify({ event: "staff.password_not_set_by_link_removed" }));
    return true;
  },
  returns: v.boolean(),
});

/** Removes every sign-in method, session and unused verification/reset token of an auth user. */
async function deleteAuthAccountAccess(ctx: MutationCtx, authUserId: string) {
  await deleteEveryPage((cursor) =>
    ctx.runMutation(components.betterAuth.adapter.deleteMany, {
      input: {
        model: "account",
        where: [{ field: "userId", operator: "eq", value: authUserId }],
      },
      paginationOpts: paginationOpts(cursor),
    })
  );
  await deleteEveryPage((cursor) =>
    ctx.runMutation(components.betterAuth.adapter.deleteMany, {
      input: {
        model: "session",
        where: [{ field: "userId", operator: "eq", value: authUserId }],
      },
      paginationOpts: paginationOpts(cursor),
    })
  );
  await deleteEveryPage((cursor) =>
    ctx.runMutation(components.betterAuth.adapter.deleteMany, {
      input: {
        model: "verification",
        where: [{ field: "value", operator: "eq", value: authUserId }],
      },
      paginationOpts: paginationOpts(cursor),
    })
  );
}

/** A canonical id is `issuer|subject`; the Better Auth user id is the subject. */
function betterAuthUserId(authUserId: string) {
  return authUserId.includes("|") ? authUserId.slice(authUserId.lastIndexOf("|") + 1) : authUserId;
}

/** Every identity id the sign-in account answers to, including linked canonical and legacy ids. */
async function identityIds(ctx: MutationCtx, authUserId: string) {
  const [asCanonical, asLegacy] = await Promise.all([
    ctx.db
      .query("authIdentityLinks")
      .withIndex("by_canonicalAuthUserId", (q) => q.eq("canonicalAuthUserId", authUserId))
      .take(IDENTITY_LINK_LIMIT),
    ctx.db
      .query("authIdentityLinks")
      .withIndex("by_legacyAuthUserId", (q) => q.eq("legacyAuthUserId", authUserId))
      .take(IDENTITY_LINK_LIMIT),
  ]);
  const ids = new Set([authUserId, betterAuthUserId(authUserId)]);
  for (const link of [...asCanonical, ...asLegacy]) {
    ids.add(link.canonicalAuthUserId);
    ids.add(link.legacyAuthUserId);
  }
  return Array.from(ids);
}

function hasCustomerSavedDetails(profile: Doc<"userProfiles">) {
  return (
    Boolean(profile.phoneNumber?.trim()) ||
    Boolean(profile.passportDetailsEncrypted?.trim()) ||
    Boolean(profile.legacyUserId?.trim()) ||
    profile.sacredBharatLeaderboardOptOut !== undefined
  );
}

/** True when any customer-owned row names this identity id. */
async function identityOwnsCustomerData(ctx: MutationCtx, authUserId: string) {
  const [
    entitlement,
    booking,
    tripInvite,
    feedback,
    partUpload,
    sacredBharatProfile,
    sacredBharatVisit,
    sacredBharatWishlist,
    sacredBharatMembership,
    sacredBharatGroup,
    sacredBharatInviteAttempt,
    sacredBharatLeaderboard,
  ] = await Promise.all([
    ctx.db
      .query("customerJourneyEntitlements")
      .withIndex("by_authUserId_createdAt", (q) => q.eq("authUserId", authUserId))
      .first(),
    ctx.db
      .query("bookings")
      .withIndex("by_userId_createdAt", (q) => q.eq("userId", authUserId))
      .first(),
    ctx.db
      .query("customerTripInvites")
      .withIndex("by_claimedByAuthUserId", (q) => q.eq("claimedByAuthUserId", authUserId))
      .first(),
    ctx.db
      .query("travelerFeedbackResponses")
      .withIndex("by_sentByAuthUserId", (q) => q.eq("sentByAuthUserId", authUserId))
      .first(),
    ctx.db
      .query("partUploads")
      .withIndex("by_ownerAuthUserId_and_status_and_expiresAt", (q) =>
        q.eq("ownerAuthUserId", authUserId)
      )
      .first(),
    ctx.db
      .query("sacredBharatProfiles")
      .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
      .first(),
    ctx.db
      .query("sacredBharatVisits")
      .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
      .first(),
    ctx.db
      .query("sacredBharatWishlist")
      .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
      .first(),
    ctx.db
      .query("sacredBharatGroupMembers")
      .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
      .first(),
    ctx.db
      .query("sacredBharatGroups")
      .withIndex("by_ownerAuthUserId", (q) => q.eq("ownerAuthUserId", authUserId))
      .first(),
    ctx.db
      .query("sacredBharatInviteAttempts")
      .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
      .first(),
    ctx.db
      .query("sacredBharatLeaderboardSummaries")
      .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
      .first(),
  ]);
  return Boolean(
    entitlement ||
      booking ||
      tripInvite ||
      feedback ||
      partUpload ||
      sacredBharatProfile ||
      sacredBharatVisit ||
      sacredBharatWishlist ||
      sacredBharatMembership ||
      sacredBharatGroup ||
      sacredBharatInviteAttempt ||
      sacredBharatLeaderboard
  );
}

/** True when another staff record is linked to this sign-in account under any of its ids. */
async function staffRecordOwnsAuthAccount(
  ctx: MutationCtx,
  staffId: Id<"staffUsers">,
  authUserId: string
) {
  const ids = await identityIds(ctx, authUserId);
  const holders = await Promise.all(
    ids.map((id) =>
      ctx.db
        .query("staffUsers")
        .withIndex("by_authUserId", (q) => q.eq("authUserId", id))
        .take(2)
    )
  );
  return holders.flat().some((holder) => holder._id !== staffId);
}

/** True when someone other than this staff member owns the sign-in account. */
async function authAccountBelongsToSomeoneElse(
  ctx: MutationCtx,
  staff: Doc<"staffUsers">,
  authUserId: string,
  accountEmail: string
) {
  const emailNormalized = normalizeEmail(accountEmail);
  const ids = await identityIds(ctx, authUserId);
  const [
    staffByAuthUserId,
    staffByAccountEmail,
    profilesByAuthUserId,
    profilesByAccountEmail,
    customerDataOwners,
  ] = await Promise.all([
    Promise.all(
      ids.map((id) =>
        ctx.db
          .query("staffUsers")
          .withIndex("by_authUserId", (q) => q.eq("authUserId", id))
          .take(2)
      )
    ),
    emailNormalized
      ? ctx.db
          .query("staffUsers")
          .withIndex("by_emailNormalized", (q) => q.eq("emailNormalized", emailNormalized))
          .take(2)
      : Promise.resolve([]),
    Promise.all(
      ids.map((id) =>
        ctx.db
          .query("userProfiles")
          .withIndex("by_authUserId", (q) => q.eq("authUserId", id))
          .collect()
      )
    ),
    emailNormalized
      ? ctx.db
          .query("userProfiles")
          .withIndex("by_emailNormalized", (q) => q.eq("emailNormalized", emailNormalized))
          .collect()
      : Promise.resolve([]),
    Promise.all(ids.map((id) => identityOwnsCustomerData(ctx, id))),
  ]);
  if (
    staffByAuthUserId.flat().some((holder) => holder._id !== staff._id) ||
    staffByAccountEmail.some((holder) => holder._id !== staff._id)
  ) {
    return true;
  }
  if (customerDataOwners.some(Boolean)) {
    return true;
  }
  // Staff provisioning creates an empty profile row too; only details a customer saved to their
  // Travel Account mark the login as theirs.
  return (
    profilesByAuthUserId.flat().some(hasCustomerSavedDetails) ||
    profilesByAccountEmail.some(
      (profile) => !profile.archivedAt && hasCustomerSavedDetails(profile)
    )
  );
}

/**
 * After the office corrects a staff email, the sign-in account is still on the old address and
 * nobody can reach it from the new one. This moves the account, so what the person already owns
 * stays theirs, and takes away every way in that the old address had: its password, Google link,
 * sessions and unused reset/verification links. The new address has to be verified before it opens
 * anything.
 *
 * If the new address already has an account of its own, the staff record lets go of the old one and
 * provisioning links the other. The old account loses its password, Google link, sessions and
 * unused reset/verification links too, unless another staff record or an active customer account
 * owns it.
 */
export const moveSignInToStaffEmail = internalMutation({
  args: { staffId: v.id("staffUsers") },
  handler: async (ctx, args) => {
    const staff = await ctx.db.get("staffUsers", args.staffId);
    const authUserId = staff?.authUserId;
    if (!(staff && authUserId)) {
      return "unchanged" as const;
    }
    const email = normalizeEmail(staff.email);
    const [account, accountOnNewEmail] = await Promise.all([
      ctx.runQuery(components.betterAuth.adapter.findOne, {
        model: "user",
        where: [{ field: "_id", value: authUserId }],
      }),
      ctx.runQuery(components.betterAuth.adapter.findOne, {
        model: "user",
        where: [{ field: "email", value: email }],
      }),
    ]);
    if (!account || normalizeEmail(account.email) === email) {
      return "unchanged" as const;
    }
    if (accountOnNewEmail) {
      if (await staffRecordOwnsAuthAccount(ctx, staff._id, String(accountOnNewEmail._id))) {
        throw new ConvexError("This email's sign-in account belongs to another staff record");
      }
      if (
        !(await authAccountBelongsToSomeoneElse(
          ctx,
          staff,
          authUserId,
          String(account.email ?? "")
        ))
      ) {
        await deleteAuthAccountAccess(ctx, authUserId);
      }
      await ctx.db.patch("staffUsers", staff._id, {
        authUserId: undefined,
        passwordSetByLinkAt: undefined,
        updatedAt: Date.now(),
      });
      return "unlinked" as const;
    }

    await ctx.runMutation(components.betterAuth.adapter.updateOne, {
      input: {
        model: "user",
        update: { email, emailVerified: false, updatedAt: Date.now() },
        where: [{ field: "_id", value: authUserId }],
      },
    });
    await deleteAuthAccountAccess(ctx, authUserId);
    await ctx.db.patch("staffUsers", staff._id, {
      passwordSetByLinkAt: undefined,
      updatedAt: Date.now(),
    });
    return "moved" as const;
  },
  returns: v.union(v.literal("moved"), v.literal("unlinked"), v.literal("unchanged")),
});
