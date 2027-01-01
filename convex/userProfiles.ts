import type { UserIdentity } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { endAgreementOnOldNumber } from "./customerPhoneAgreements";
import { legacyAuthUserId } from "./lib/authIdentity";
import { PAGE_LOAD_SYNC, syncAuthRecords, typedNamePatch } from "./lib/authSync";
import {
  authorizedCustomerIdentityIds,
  ensureCanonicalIdentityLink,
  establishCanonicalIdentityLink,
  publicAccountId,
} from "./lib/customerIdentityAccess";
import { stableProfileTimestamps } from "./lib/profileFallback";
import { LONGEST_PROFILE_NAME, PROFILE_NAME_TOO_LONG } from "./lib/profileName";
import { isRuntimeString } from "./lib/runtimeValues";
import { refreshExistingSacredBharatLeaderboardSummaries } from "./lib/sacredBharatLeaderboard";
import {
  nullablePublicUserProfileValidator,
  publicUserProfileValidator,
} from "./publicReturnContracts";

const now = () => Date.now();
const getIdentityImage = (identity: UserIdentity) =>
  isRuntimeString(identity.picture) ? identity.picture : "";

const toApiUser = async (profile: Doc<"userProfiles"> | null, identity: UserIdentity) => {
  const timestamps = stableProfileTimestamps(profile, identity);

  return {
    createdAt: timestamps.createdAt,
    email: profile?.email ?? identity.email ?? "",
    hasPassportDetails: Boolean(profile?.passportDetailsEncrypted),
    id: await publicAccountId(identity, profile?._id),
    image: profile?.image ?? (getIdentityImage(identity) || null),
    name: profile?.name ?? identity.name ?? "Traveler",
    phoneNumber: profile?.phoneNumber ?? "",
    updatedAt: timestamps.updatedAt,
  };
};

const getIdentityOrThrow = async (ctx: QueryCtx | MutationCtx) => {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new ConvexError("UNAUTHORIZED");
  }
  return identity;
};

const getProfileByAuthUserId = async (ctx: QueryCtx | MutationCtx, authUserId: string) =>
  await ctx.db
    .query("userProfiles")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
    .unique();

export const establishMyIdentity = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await getIdentityOrThrow(ctx);
    return await establishCanonicalIdentityLink(ctx, identity);
  },
  returns: v.union(
    v.object({ authUserId: v.string(), status: v.literal("linked") }),
    v.object({ authUserId: v.null(), status: v.literal("conflict") })
  ),
});

async function getProfileForIdentity(ctx: QueryCtx | MutationCtx, identity: UserIdentity) {
  const identityIds = await authorizedCustomerIdentityIds(ctx, identity);
  const profiles = await Promise.all(identityIds.map((id) => getProfileByAuthUserId(ctx, id)));
  return profiles.find(Boolean) ?? null;
}

export const ensureMyProfile = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await getIdentityOrThrow(ctx);
    const authUserId = await ensureCanonicalIdentityLink(ctx, identity);
    await syncAuthRecords(
      ctx,
      {
        authUserId,
        email: identity.email ?? "",
        image: getIdentityImage(identity) || undefined,
        legacyAuthUserId: legacyAuthUserId(identity) ?? undefined,
        name: identity.name ?? undefined,
      },
      PAGE_LOAD_SYNC
    );

    const existing = await getProfileByAuthUserId(ctx, authUserId);
    if (existing) {
      return await toApiUser(existing, identity);
    }

    const createdAt = now();
    return {
      createdAt: new Date(createdAt).toISOString(),
      email: identity.email ?? "",
      hasPassportDetails: false,
      id: await publicAccountId(identity),
      image: getIdentityImage(identity) || null,
      name: identity.name ?? "Traveler",
      phoneNumber: "",
      updatedAt: new Date(createdAt).toISOString(),
    };
  },
  returns: publicUserProfileValidator,
});

export const getMyProfile = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      return null;
    }

    const profile = await getProfileForIdentity(ctx, identity);
    return await toApiUser(profile, identity);
  },
  returns: nullablePublicUserProfileValidator,
});

/** Saves what the person changed. A detail that is not sent stays as it is saved now. */
export const updateMyProfile = mutation({
  args: {
    name: v.optional(v.string()),
    phoneNumber: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const identity = await getIdentityOrThrow(ctx);
    const authUserId = await ensureCanonicalIdentityLink(ctx, identity);
    const current = await getProfileForIdentity(ctx, identity);
    // The app may send the whole form back. A long name that is saved already is no reason to refuse.
    const saved = current?.name ?? identity.name ?? "";
    if (
      args.name !== undefined &&
      args.name.trim() !== saved.trim() &&
      args.name.trim().length > LONGEST_PROFILE_NAME
    ) {
      throw new ConvexError(PROFILE_NAME_TOO_LONG);
    }
    const updatedAt = now();

    if (!current) {
      await syncAuthRecords(ctx, {
        authUserId,
        email: identity.email ?? "",
        image: getIdentityImage(identity) || undefined,
        legacyAuthUserId: legacyAuthUserId(identity) ?? undefined,
        name: identity.name ?? undefined,
      });
      const created = await getProfileByAuthUserId(ctx, authUserId);
      const shown = created ?? { name: identity.name ?? "Traveler" };
      const naming = typedNamePatch(shown, args.name ?? shown.name, updatedAt);
      const phoneNumber = args.phoneNumber ?? created?.phoneNumber ?? "";
      if (created) {
        await ctx.db.patch("userProfiles", created._id, {
          ...naming,
          phoneNumber,
          updatedAt,
        });
      }
      return {
        createdAt: new Date(updatedAt).toISOString(),
        email: identity.email ?? "",
        hasPassportDetails: false,
        id: await publicAccountId(identity, created?._id),
        image: getIdentityImage(identity) || null,
        name: naming.name,
        phoneMessagesEnded: false,
        phoneNumber,
        updatedAt: new Date(updatedAt).toISOString(),
      };
    }

    const phoneNumber = args.phoneNumber ?? current.phoneNumber ?? "";
    const phoneMessagesEnded = await endAgreementOnOldNumber(ctx, {
      from: current.phoneNumber ?? "",
      to: phoneNumber,
    });
    const naming = typedNamePatch(current, args.name ?? current.name, updatedAt);
    await ctx.db.patch("userProfiles", current._id, {
      ...naming,
      phoneNumber,
      updatedAt,
    });
    await refreshExistingSacredBharatLeaderboardSummaries(
      ctx,
      [authUserId, current.authUserId],
      updatedAt
    );

    return {
      createdAt: new Date(current.createdAt).toISOString(),
      email: current.email,
      hasPassportDetails: Boolean(current.passportDetailsEncrypted),
      id: await publicAccountId(identity, current._id),
      image: current.image ?? null,
      name: naming.name,
      phoneMessagesEnded,
      phoneNumber,
      updatedAt: new Date(updatedAt).toISOString(),
    };
  },
  returns: publicUserProfileValidator.extend({
    /** A yes to phone messages on the number they had has ended with this change. */
    phoneMessagesEnded: v.boolean(),
  }),
});
