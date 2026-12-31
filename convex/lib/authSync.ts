import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { normalizeEmail } from "../crm/lib/staffAccess";
import { isRuntimeBoolean, isRuntimeString } from "./runtimeValues";
import {
  leaderboardRowOf,
  linkedIdentityIds,
  refreshExistingSacredBharatLeaderboardSummaries,
} from "./sacredBharatLeaderboard";
import { computeProgressSummary } from "./sacredBharatScoring";
import { loadVisits } from "./sacredBharatVisits";

export interface AuthSyncInput {
  authUserId: string;
  email: string;
  image?: string;
  legacyAuthUserId?: string;
  /** The name on the login. A name the person typed in their Account counts before it. */
  name?: string;
}

interface AuthSyncOptions {
  /**
   * How old the profile's `updatedAt` may be before a sync that changes nothing else stamps it
   * again. Without one, every sync stamps it.
   */
  restampAfterMs?: number;
}

/**
 * For page loads. Several pages opened at once must not each write the profile, or they collide
 * and one of them fails. `updatedAt` still has to move about once a day, because it is a sign of
 * activity for the deletion of inactive accounts (`crm/retention/customerAccounts`).
 */
export const PAGE_LOAD_SYNC: AuthSyncOptions = { restampAfterMs: 24 * 60 * 60 * 1000 };

/** Stands in the profile of somebody whose name nobody knows. */
const NO_NAME = "Traveler";

const getIdentityImage = (image?: string) => (isRuntimeString(image) ? image : "");

async function findProfilesByAuthUserId(ctx: MutationCtx, authUserId: string) {
  const profiles = await ctx.db
    .query("userProfiles")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
    .collect();
  return profiles.filter((profile) => !profile.archivedAt).sort(compareProfiles);
}

async function findProfilesByEmail(ctx: MutationCtx, emailNormalized: string) {
  const [indexedProfiles, legacyProfiles] = await Promise.all([
    ctx.db
      .query("userProfiles")
      .withIndex("by_emailNormalized", (q) => q.eq("emailNormalized", emailNormalized))
      .collect(),
    ctx.db
      .query("userProfiles")
      .withIndex("by_emailNormalized", (q) => q.eq("emailNormalized", undefined))
      .collect(),
  ]);
  const matchingLegacyProfiles: Doc<"userProfiles">[] = [];
  const normalizationPatches: Promise<void>[] = [];
  for (const profile of legacyProfiles) {
    if (normalizeEmail(profile.email) !== emailNormalized) {
      continue;
    }
    matchingLegacyProfiles.push(profile);
    if (!profile.archivedAt) {
      normalizationPatches.push(ctx.db.patch("userProfiles", profile._id, { emailNormalized }));
    }
  }
  await Promise.all(normalizationPatches);
  return [...indexedProfiles, ...matchingLegacyProfiles];
}

function compareProfiles(left: Doc<"userProfiles">, right: Doc<"userProfiles">) {
  return left.createdAt - right.createdAt || String(left._id).localeCompare(String(right._id));
}

function dedupeProfiles(profiles: Doc<"userProfiles">[]) {
  return [...new Map(profiles.map((profile) => [String(profile._id), profile])).values()];
}

function firstNonEmpty(
  profiles: Doc<"userProfiles">[],
  field: "image" | "legacyUserId" | "passportDetailsEncrypted" | "phoneNumber"
) {
  return profiles.map((profile) => profile[field]).find((value) => Boolean(value?.trim())) ?? "";
}

function firstPreference(profiles: Doc<"userProfiles">[]) {
  return profiles.find((profile) => profile.sacredBharatLeaderboardOptOut !== undefined)
    ?.sacredBharatLeaderboardOptOut;
}

async function mergedProfilePatch(
  ctx: MutationCtx,
  canonical: Doc<"userProfiles">,
  profiles: Doc<"userProfiles">[],
  input: AuthSyncInput,
  now: number
): Promise<Partial<Doc<"userProfiles">>> {
  const ordered = [...profiles].sort(compareProfiles);
  return {
    image: getIdentityImage(input.image) || canonical.image || firstNonEmpty(ordered, "image"),
    legacyUserId: canonical.legacyUserId || firstNonEmpty(ordered, "legacyUserId") || undefined,
    ...(await pickProfileName(ctx, input, [canonical, ...ordered])),
    passportDetailsEncrypted:
      canonical.passportDetailsEncrypted || firstNonEmpty(ordered, "passportDetailsEncrypted"),
    phoneNumber: canonical.phoneNumber || firstNonEmpty(ordered, "phoneNumber"),
    sacredBharatLeaderboardOptOut:
      canonical.sacredBharatLeaderboardOptOut ?? firstPreference(ordered),
    updatedAt: now,
  };
}

/** The stored profile already holds everything in `patch`, and its stamp is recent enough. */
function isUpToDate(
  stored: Doc<"userProfiles">,
  { updatedAt: now = 0, ...fields }: Partial<Doc<"userProfiles">>,
  { restampAfterMs }: AuthSyncOptions
) {
  if (restampAfterMs === undefined || !(now - stored.updatedAt <= restampAfterMs)) {
    return false;
  }
  const next = { ...stored, ...fields };
  // SAFETY: `fields` is a partial profile, so its keys are profile fields.
  return (Object.keys(fields) as (keyof typeof fields)[]).every(
    (field) => next[field] === stored[field]
  );
}

/** Joined ids whose saved leaderboard entry differs from what their visits give today. */
async function outdatedLeaderboardIds(ctx: MutationCtx, authUserIds: Array<string | undefined>) {
  const ids = await Promise.all(
    [...new Set(authUserIds)].map(async (authUserId) => {
      const row = authUserId ? await leaderboardRowOf(ctx, authUserId) : null;
      if (row?.joinedAt === undefined) {
        return;
      }
      const visits = await loadVisits(ctx, await linkedIdentityIds(ctx, row.authUserId));
      const summary = computeProgressSummary(visits.map((visit) => visit.templeId));
      const isCurrent =
        row.completedTrailCount === summary.completedTrailCount &&
        row.levelSlug === summary.levelSlug &&
        row.levelTitle === summary.levelTitle &&
        row.score === summary.score &&
        row.templeCount === summary.templeCount;
      return isCurrent ? undefined : row.authUserId;
    })
  );
  return ids;
}

const DURABLE_CONFLICT_FIELDS = [
  "legacyUserId",
  "passportDetailsEncrypted",
  "phoneNumber",
  "sacredBharatLeaderboardOptOut",
] as const;

function conflictFields(duplicate: Doc<"userProfiles">, merged: Partial<Doc<"userProfiles">>) {
  return DURABLE_CONFLICT_FIELDS.filter((field) => {
    const duplicateValue = duplicate[field];
    const mergedValue = merged[field];
    const duplicateHasValue = isRuntimeBoolean(duplicateValue)
      ? true
      : Boolean(duplicateValue?.trim());
    return duplicateHasValue && mergedValue !== undefined && duplicateValue !== mergedValue;
  });
}

async function retireMergedProfiles(
  ctx: MutationCtx,
  canonical: Doc<"userProfiles">,
  profiles: Doc<"userProfiles">[],
  merged: Partial<Doc<"userProfiles">>,
  now: number
) {
  await ctx.db.patch("userProfiles", canonical._id, merged);
  const duplicates = profiles
    .filter((profile) => profile._id !== canonical._id)
    .sort(compareProfiles);
  await Promise.all(
    duplicates.map((duplicate) => {
      const conflicts = conflictFields(duplicate, merged);
      if (conflicts.length > 0) {
        return ctx.db.patch("userProfiles", duplicate._id, {
          archivedAt: now,
          archivedAuthUserId: duplicate.authUserId ?? duplicate.archivedAuthUserId,
          authUserId: undefined,
          mergeConflictFields: conflicts,
          mergedIntoProfileId: canonical._id,
          updatedAt: now,
        });
      }
      return ctx.db.delete("userProfiles", duplicate._id);
    })
  );
}

/** A name somebody can be called by, or nothing for an empty one and the stand-in. */
function realName(name: string | undefined) {
  const trimmed = name?.trim();
  return trimmed && trimmed !== NO_NAME ? trimmed : undefined;
}

/**
 * What a save of the Account form does to a profile's name. The form sends the name with every
 * save, so it counts as typed only when it is not the one already there.
 */
export function typedNamePatch(
  stored: Pick<Doc<"userProfiles">, "name" | "nameTypedAt">,
  sent: string,
  now: number
) {
  const typed = realName(sent);
  return typed && typed !== stored.name
    ? { name: typed, nameTypedAt: now }
    : { name: stored.name, nameTypedAt: stored.nameTypedAt };
}

/** Whether an active staff record belongs to one of these logins. */
async function isStaffLogin(ctx: MutationCtx, authUserIds: (string | undefined)[]) {
  const staff = await Promise.all(
    authUserIds.map((authUserId) =>
      authUserId
        ? ctx.db
            .query("staffUsers")
            .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
            .take(2)
        : []
    )
  );
  return staff.flat().some(({ active }) => active);
}

/**
 * The name typed last wins, then the login's, then any name that is there, in the order given.
 * A profile that belongs to no login is an old import: nobody typed its name in an Account.
 * Staff keep the login's name, which their staff record gave it.
 */
async function pickProfileName(
  ctx: MutationCtx,
  login: AuthSyncInput,
  profiles: Doc<"userProfiles">[]
) {
  const [typed] = profiles
    .filter(({ authUserId, name, nameTypedAt }) => authUserId && nameTypedAt && realName(name))
    .sort((left, right) => (right.nameTypedAt ?? 0) - (left.nameTypedAt ?? 0));
  if (typed && !(await isStaffLogin(ctx, [login.authUserId, login.legacyAuthUserId]))) {
    return { name: typed.name, nameTypedAt: typed.nameTypedAt };
  }
  const stored = profiles.map(({ name }) => realName(name)).find(Boolean);
  return { name: realName(login.name) ?? stored ?? NO_NAME, nameTypedAt: undefined };
}

export async function syncAuthRecords(
  ctx: MutationCtx,
  input: AuthSyncInput,
  options: AuthSyncOptions = {}
) {
  const authUserId = input.authUserId.trim();
  const email = input.email.trim();
  const emailNormalized = normalizeEmail(email);
  const now = Date.now();

  if (!authUserId) {
    return { linkedStaff: false, profileId: null };
  }

  const [profilesByAuth, profilesByEmail] = await Promise.all([
    findProfilesByAuthUserId(ctx, authUserId),
    emailNormalized ? findProfilesByEmail(ctx, emailNormalized) : Promise.resolve([]),
  ]);
  const profileByAuth = profilesByAuth[0] ?? null;
  const matchingProfiles = profilesByEmail.filter((profile) => !profile.archivedAt);
  const retiredIdentity = profilesByEmail.find(
    (profile) => profile.archivedAt && profile.archivedAuthUserId === authUserId
  );
  if (!profileByAuth && retiredIdentity) {
    throw new ConvexError("PROFILE_IDENTITY_CONFLICT");
  }
  const adoptableProfiles = matchingProfiles.filter(
    (profile) =>
      !profile.authUserId ||
      profile.authUserId === authUserId ||
      (input.legacyAuthUserId && profile.authUserId === input.legacyAuthUserId)
  );
  const [orphanedProfile] = adoptableProfiles.sort(compareProfiles);

  if (profileByAuth) {
    const mergeCandidates = dedupeProfiles([
      profileByAuth,
      ...profilesByAuth,
      ...adoptableProfiles,
    ]);
    const patch: Partial<Doc<"userProfiles">> = await mergedProfilePatch(
      ctx,
      profileByAuth,
      mergeCandidates,
      input,
      now
    );
    if (email && normalizeEmail(profileByAuth.email) !== emailNormalized) {
      patch.email = email;
    }
    if (emailNormalized && profileByAuth.emailNormalized !== emailNormalized) {
      patch.emailNormalized = emailNormalized;
    }
    const identityIds = [authUserId, input.legacyAuthUserId];
    // Compared with the row this transaction read, so of several loads at once only one writes.
    if (mergeCandidates.length === 1 && isUpToDate(profileByAuth, patch, options)) {
      await refreshExistingSacredBharatLeaderboardSummaries(
        ctx,
        await outdatedLeaderboardIds(ctx, identityIds),
        now
      );
      return { linkedStaff: false, profileId: profileByAuth._id };
    }
    await retireMergedProfiles(ctx, profileByAuth, mergeCandidates, patch, now);
    await refreshExistingSacredBharatLeaderboardSummaries(ctx, identityIds, now);

    return { linkedStaff: false, profileId: profileByAuth._id };
  }

  if (orphanedProfile) {
    const patch: Partial<Doc<"userProfiles">> = {
      ...(await mergedProfilePatch(ctx, orphanedProfile, adoptableProfiles, input, now)),
      authUserId,
      email: email || orphanedProfile.email,
      emailNormalized,
    };
    await retireMergedProfiles(ctx, orphanedProfile, adoptableProfiles, patch, now);
    await refreshExistingSacredBharatLeaderboardSummaries(
      ctx,
      [authUserId, input.legacyAuthUserId, orphanedProfile.authUserId],
      now
    );

    return { linkedStaff: false, profileId: orphanedProfile._id };
  }

  if (!email) {
    return { linkedStaff: false, profileId: null };
  }

  const profileId = await ctx.db.insert("userProfiles", {
    authUserId,
    createdAt: now,
    email,
    emailNormalized,
    image: getIdentityImage(input.image),
    name: realName(input.name) ?? NO_NAME,
    passportDetailsEncrypted: "",
    phoneNumber: "",
    updatedAt: now,
  });

  return { linkedStaff: false, profileId };
}
