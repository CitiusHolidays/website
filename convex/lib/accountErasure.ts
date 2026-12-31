import { ConvexError } from "convex/values";
import { components } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { eraseFeedbackSender } from "../crm/lib/feedbackResponseDeletion";
import { normalizeEmail } from "../crm/lib/staffAccess";
import { ACCOUNT_DELETION_ERRORS } from "./accountDeletionContract";
import { withoutIdentityDocuments } from "./bookingTravellerDocuments";
import { signInRecipientDigest } from "./customerAppSignIn";
import { deleteSignInVerifications } from "./customerAppSignInVerification";
import { contactsOfPhones, leavePhoneContact } from "./customerPhoneConsent";
import { forgetHeldAccount } from "./customerTripAccessHolds";
import { discardPartUpload } from "./partUploads";
import { isRuntimeObject, isRuntimeString } from "./runtimeValues";

/** Better Auth's stored value for an unused email sign-in link. */
interface StoredMagicLink {
  email?: unknown;
  type?: unknown;
}

import { readBoundedGroupMemberCount } from "./sacredBharatGroups";
import { deleteLeaderboardRow } from "./sacredBharatLeaderboard";

/** Per-store bound for one deletion transaction. A customer account is far below it. */
const MAX_ROWS_PER_STORE = 1000;
const BETTER_AUTH_PAGE_SIZE = 100;

/**
 * One customer account to erase. Shared by self-service deletion (`accountDeletion`) and the
 * inactive-account retention job (`crm/retention/customerAccounts`) so the two cannot drift.
 */
export interface AccountErasureTarget {
  /** Better Auth user ids (token `subject`s) whose login, sessions and sign-ins go. */
  betterAuthUserIds: string[];
  /**
   * Journey Entitlements: self-service deletion revokes and detaches them, keeping the grant's
   * audit trail (ADR 0019); the retention job deletes them (docs/DATA_RETENTION.md).
   */
  entitlements: "delete" | "revoke";
  /** Every identity id that owns this Account Holder's rows: canonical, linked legacy, old-site. */
  identityIds: string[];
  /** Emails known for the login; used only to find archived duplicate profiles. */
  loginEmails: string[];
  now: number;
  /** The owner value written into records that are kept. */
  tombstone: string;
}

export type AccountErasureCounts = Doc<"accountDeletionReceipts">["erased"];

function bounded<T>(rows: T[]) {
  if (rows.length > MAX_ROWS_PER_STORE) {
    throw new ConvexError(ACCOUNT_DELETION_ERRORS.tooLarge);
  }
  return rows;
}

interface DeletedPage {
  continueCursor: string;
  count: number;
  isDone: boolean;
}

/** Runs a Better Auth `deleteMany` page by page until nothing matches. */
async function deleteAllPages(deletePage: (cursor: string | null) => Promise<DeletedPage>) {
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

/**
 * Verification tokens have no index on their user id, so walk only the live ones through the
 * `expiresAt` index; a full-table scan would grow with every abandoned reset link. An expired
 * token can no longer be used. `owns` picks the rows that belong to the account.
 */
async function deleteLiveVerifications(
  ctx: MutationCtx,
  owns: (value: string | undefined) => boolean,
  now: number
) {
  const ownedIds: string[] = [];
  let cursor: string | null = null;
  for (;;) {
    const page: {
      continueCursor: string;
      isDone: boolean;
      page: { _id: string; value?: string }[];
    } =
      // biome-ignore lint/performance/noAwaitInLoops: each page continues from the previous page's cursor.
      await ctx.runQuery(components.betterAuth.adapter.findMany, {
        model: "verification",
        paginationOpts: { cursor, numItems: BETTER_AUTH_PAGE_SIZE },
        where: [{ field: "expiresAt", operator: "gt", value: now }],
      });
    ownedIds.push(...page.page.filter((row) => owns(row.value)).map((row) => row._id));
    if (page.isDone) {
      break;
    }
    cursor = page.continueCursor;
  }
  await Promise.all(
    ownedIds.map((id) =>
      ctx.runMutation(components.betterAuth.adapter.deleteOne, {
        input: { model: "verification", where: [{ field: "_id", operator: "eq", value: id }] },
      })
    )
  );
  return ownedIds.length;
}

async function eraseOneBetterAuthLogin(ctx: MutationCtx, betterAuthUserId: string, now: number) {
  const paginationOpts = (cursor: string | null) => ({ cursor, numItems: BETTER_AUTH_PAGE_SIZE });
  const authSessions = await deleteAllPages((cursor) =>
    ctx.runMutation(components.betterAuth.adapter.deleteMany, {
      input: {
        model: "session",
        where: [{ field: "userId", operator: "eq", value: betterAuthUserId }],
      },
      paginationOpts: paginationOpts(cursor),
    })
  );
  const authAccounts = await deleteAllPages((cursor) =>
    ctx.runMutation(components.betterAuth.adapter.deleteMany, {
      input: {
        model: "account",
        where: [{ field: "userId", operator: "eq", value: betterAuthUserId }],
      },
      paginationOpts: paginationOpts(cursor),
    })
  );
  const authVerifications = await deleteLiveVerifications(
    ctx,
    (value) => value === betterAuthUserId,
    now
  );
  const removedUser = await ctx.runMutation(components.betterAuth.adapter.deleteOne, {
    input: { model: "user", where: [{ field: "_id", operator: "eq", value: betterAuthUserId }] },
  });
  return { authAccounts, authSessions, authUser: removedUser ? 1 : 0, authVerifications };
}

/**
 * Better Auth owns the login: the user, every session (so all devices sign out), every linked
 * provider account (password and Google) and live verification tokens.
 */
/** A pending email sign-in link (`{"type":"magic-link","email":…}`) to one of these addresses. */
export function isMagicLinkFor(value: string | undefined, emails: Set<string>) {
  if (!value?.startsWith("{")) {
    return false;
  }
  try {
    const parsed: StoredMagicLink | null = JSON.parse(value);
    if (!isRuntimeObject(parsed)) {
      return false;
    }
    const { email } = parsed;
    return (
      parsed.type === "magic-link" && isRuntimeString(email) && emails.has(normalizeEmail(email))
    );
  } catch {
    return false;
  }
}

async function eraseBetterAuthLogins(
  ctx: MutationCtx,
  betterAuthUserIds: string[],
  loginEmails: string[],
  now: number
) {
  const totals = { authAccounts: 0, authSessions: 0, authUser: 0, authVerifications: 0 };
  for (const betterAuthUserId of new Set(betterAuthUserIds)) {
    // biome-ignore lint/performance/noAwaitInLoops: each login's component writes run in turn.
    const erased = await eraseOneBetterAuthLogin(ctx, betterAuthUserId, now);
    totals.authAccounts += erased.authAccounts;
    totals.authSessions += erased.authSessions;
    totals.authUser += erased.authUser;
    totals.authVerifications += erased.authVerifications;
  }
  // Unused sign-in links carry the address, not the user id: they go too.
  const emails = new Set(loginEmails.map(normalizeEmail).filter(Boolean));
  if (emails.size > 0) {
    totals.authVerifications += await deleteLiveVerifications(
      ctx,
      (value) => isMagicLinkFor(value, emails),
      now
    );
  }
  return totals;
}

/** The account's profiles, with the archived duplicates merged into them. */
async function accountProfiles(ctx: MutationCtx, target: AccountErasureTarget) {
  const owned = (
    await Promise.all(
      target.identityIds.map((authUserId) =>
        ctx.db
          .query("userProfiles")
          .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
          .take(MAX_ROWS_PER_STORE + 1)
      )
    )
  ).flat();
  const ownedIds = new Set<Id<"userProfiles">>(owned.map((profile) => profile._id));
  const identityIds = new Set(target.identityIds);
  // Archived duplicates keep the email but drop the live owner, so find them through the email
  // index and accept only rows provably tied to this login.
  const archived = (
    await Promise.all(
      Array.from(new Set(target.loginEmails.map(normalizeEmail).filter(Boolean))).map(
        (emailNormalized) =>
          ctx.db
            .query("userProfiles")
            .withIndex("by_emailNormalized", (q) => q.eq("emailNormalized", emailNormalized))
            .take(MAX_ROWS_PER_STORE + 1)
      )
    )
  )
    .flat()
    .filter(
      (profile) =>
        !ownedIds.has(profile._id) &&
        profile.archivedAt !== undefined &&
        ((profile.archivedAuthUserId !== undefined &&
          identityIds.has(profile.archivedAuthUserId)) ||
          (profile.mergedIntoProfileId !== undefined && ownedIds.has(profile.mergedIntoProfileId)))
    );
  return bounded([...owned, ...archived]);
}

async function eraseProfiles(ctx: MutationCtx, target: AccountErasureTarget) {
  const profiles = await accountProfiles(ctx, target);
  await Promise.all(profiles.map((profile) => ctx.db.delete("userProfiles", profile._id)));
  return profiles.length;
}

async function eraseIdentityLinks(ctx: MutationCtx, target: AccountErasureTarget) {
  const pages = await Promise.all(
    target.identityIds.flatMap((authUserId) => [
      ctx.db
        .query("authIdentityLinks")
        .withIndex("by_canonicalAuthUserId", (q) => q.eq("canonicalAuthUserId", authUserId))
        .take(MAX_ROWS_PER_STORE + 1),
      ctx.db
        .query("authIdentityLinks")
        .withIndex("by_legacyAuthUserId", (q) => q.eq("legacyAuthUserId", authUserId))
        .take(MAX_ROWS_PER_STORE + 1),
    ])
  );
  const links = bounded([...new Map(pages.flat().map((row) => [String(row._id), row])).values()]);
  await Promise.all(links.map((row) => ctx.db.delete("authIdentityLinks", row._id)));
  return links.length;
}

type SacredBharatOwnedTable =
  | "sacredBharatInviteAttempts"
  | "sacredBharatProfiles"
  | "sacredBharatVisits"
  | "sacredBharatWishlist";

const SACRED_BHARAT_OWNED_TABLES: SacredBharatOwnedTable[] = [
  "sacredBharatProfiles",
  "sacredBharatVisits",
  "sacredBharatWishlist",
  "sacredBharatInviteAttempts",
];

async function eraseSacredBharatOwnedRows(
  ctx: MutationCtx,
  table: SacredBharatOwnedTable,
  identityIds: string[]
) {
  const rows = bounded(
    (
      await Promise.all(
        identityIds.map((authUserId) =>
          ctx.db
            .query(table)
            .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
            .take(MAX_ROWS_PER_STORE + 1)
        )
      )
    ).flat()
  );
  await Promise.all(rows.map((row) => ctx.db.delete(table, row._id)));
  return rows.length;
}

/** The leaderboard entry goes with its place in the ranking, or the ranking would keep a gap. */
async function eraseLeaderboardRows(ctx: MutationCtx, identityIds: string[]) {
  const rows = (
    await Promise.all(
      identityIds.map((authUserId) =>
        ctx.db
          .query("sacredBharatLeaderboardSummaries")
          .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
          .collect()
      )
    )
  ).flat();
  await Promise.all(rows.map((row) => deleteLeaderboardRow(ctx, row)));
  return rows.length;
}

/**
 * The Yatri profile, leaderboard entry, visits, wishlist and invite throttle are deleted. Group
 * memberships end; a group this person owned is archived, renamed and detached, because its other
 * members' memberships are theirs, not this account's.
 */
async function eraseSacredBharat(ctx: MutationCtx, target: AccountErasureTarget) {
  const ownedCounts = await Promise.all([
    eraseLeaderboardRows(ctx, target.identityIds),
    ...SACRED_BHARAT_OWNED_TABLES.map((table) =>
      eraseSacredBharatOwnedRows(ctx, table, target.identityIds)
    ),
  ]);
  const memberships = bounded(
    (
      await Promise.all(
        target.identityIds.map((authUserId) =>
          ctx.db
            .query("sacredBharatGroupMembers")
            .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
            .take(MAX_ROWS_PER_STORE + 1)
        )
      )
    ).flat()
  );
  await Promise.all(
    memberships.map((membership) => ctx.db.delete("sacredBharatGroupMembers", membership._id))
  );
  const ownedGroups = bounded(
    (
      await Promise.all(
        target.identityIds.map((authUserId) =>
          ctx.db
            .query("sacredBharatGroups")
            .withIndex("by_ownerAuthUserId", (q) => q.eq("ownerAuthUserId", authUserId))
            .take(MAX_ROWS_PER_STORE + 1)
        )
      )
    ).flat()
  );
  const ownedGroupIds = new Set(ownedGroups.map((group) => group._id));
  const joinedGroupIds = Array.from(
    new Set(memberships.map((membership) => membership.groupId))
  ).filter((groupId) => !ownedGroupIds.has(groupId));
  // Memberships are deleted above, so each recount sees the group without this person.
  await Promise.all([
    ...ownedGroups.map(async (group) =>
      ctx.db.patch("sacredBharatGroups", group._id, {
        isArchived: true,
        memberCount: await readBoundedGroupMemberCount(ctx, group._id),
        name: "Archived group",
        ownerAuthUserId: target.tombstone,
        updatedAt: target.now,
      })
    ),
    ...joinedGroupIds.map(async (groupId) => {
      if (await ctx.db.get("sacredBharatGroups", groupId)) {
        await ctx.db.patch("sacredBharatGroups", groupId, {
          memberCount: await readBoundedGroupMemberCount(ctx, groupId),
          updatedAt: target.now,
        });
      }
    }),
  ]);
  const erased =
    ownedCounts.reduce((total, count) => total + count, 0) +
    memberships.length +
    ownedGroups.length;
  return erased;
}

/**
 * Customer app trips (ADR 0020): the invite an Account Holder claimed stays as Operations' record,
 * detached from the login like the entitlement it hangs off. The parental consents they recorded
 * are deleted with the account (owner decision, 7 Nov 2026). The Traveller rows are the
 * operation's and are not touched.
 */
async function detachTripRecords(
  ctx: MutationCtx,
  target: AccountErasureTarget,
  entitlements: Doc<"customerJourneyEntitlements">[]
) {
  // Looked up by the account: staff may have taken the Traveller off the entitlement since.
  const invites = bounded(
    (
      await Promise.all(
        target.identityIds.map((authUserId) =>
          ctx.db
            .query("customerTripInvites")
            .withIndex("by_claimedByAuthUserId", (q) => q.eq("claimedByAuthUserId", authUserId))
            .take(MAX_ROWS_PER_STORE + 1)
        )
      )
    ).flat()
  );
  const consents = bounded(
    (
      await Promise.all(
        entitlements.map((row) =>
          ctx.db
            .query("customerParentalConsents")
            .withIndex("by_entitlementId", (q) => q.eq("entitlementId", row._id))
            .take(MAX_ROWS_PER_STORE + 1)
        )
      )
    ).flat()
  );
  await Promise.all([
    forgetHeldAccount(ctx, entitlements, target.identityIds, target.tombstone),
    ...invites.map((row) =>
      ctx.db.patch("customerTripInvites", row._id, {
        claimedByAuthUserId: target.tombstone,
        updatedAt: target.now,
      })
    ),
    ...consents.map((row) => ctx.db.delete("customerParentalConsents", row._id)),
  ]);
}

/**
 * Feedback the account sent from the customer app keeps its comments without the person; its photos
 * are deleted and counted (ADR 0019).
 */
async function eraseTripFeedback(ctx: MutationCtx, target: AccountErasureTarget) {
  const rows = bounded(
    (
      await Promise.all(
        target.identityIds.map((authUserId) =>
          ctx.db
            .query("travelerFeedbackResponses")
            .withIndex("by_sentByAuthUserId", (q) => q.eq("sentByAuthUserId", authUserId))
            .take(MAX_ROWS_PER_STORE + 1)
        )
      )
    ).flat()
  );
  const photoCounts = await Promise.all(rows.map((row) => eraseFeedbackSender(ctx, row)));
  return photoCounts.reduce((total, count) => total + count, 0);
}

/** Files the account was still sending in parts, and the notes of those that arrived. */
async function erasePartUploads(ctx: MutationCtx, target: AccountErasureTarget) {
  const rows = bounded(
    (
      await Promise.all(
        target.identityIds.map((ownerAuthUserId) =>
          ctx.db
            .query("partUploads")
            .withIndex("by_ownerAuthUserId_and_status_and_expiresAt", (q) =>
              q.eq("ownerAuthUserId", ownerAuthUserId)
            )
            .take(MAX_ROWS_PER_STORE + 1)
        )
      )
    ).flat()
  );
  await Promise.all(rows.map((row) => discardPartUpload(ctx, row)));
}

/** What the Travel Account keeps for its own reminders by phone. */
async function accountPhoneRows(ctx: MutationCtx, authUserId: string) {
  const [codes, reminders, verified] = await Promise.all([
    ctx.db
      .query("customerPhoneCodes")
      .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
      .take(MAX_ROWS_PER_STORE),
    ctx.db
      .query("customerTripReminders")
      .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
      .take(MAX_ROWS_PER_STORE),
    ctx.db
      .query("customerVerifiedPhones")
      .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
      .take(MAX_ROWS_PER_STORE),
  ]);
  return { codes, reminders, verified };
}

/**
 * What we and Sent.dm hold to message this person's phone: the number on their profiles, and the one
 * of the Traveller they are in the app as. Read before the other steps detach those rows.
 */
async function erasePhoneContacts(ctx: MutationCtx, target: AccountErasureTarget) {
  const [profiles, entitlements] = await Promise.all([
    accountProfiles(ctx, target),
    Promise.all(
      target.identityIds.map((authUserId) =>
        ctx.db
          .query("customerJourneyEntitlements")
          .withIndex("by_authUserId_createdAt", (q) => q.eq("authUserId", authUserId))
          .take(MAX_ROWS_PER_STORE + 1)
      )
    ),
  ]);
  const travellerIds = new Set(entitlements.flat().flatMap((row) => row.travellerId ?? []));
  const travellers = await Promise.all(
    [...travellerIds].map((travellerId) => ctx.db.get("travellers", travellerId))
  );
  const owned = await Promise.all(target.identityIds.map((id) => accountPhoneRows(ctx, id)));
  const [codes, reminders, verified] = [
    owned.flatMap((rows) => rows.codes),
    owned.flatMap((rows) => rows.reminders),
    owned.flatMap((rows) => rows.verified),
  ];
  // A number since corrected on the Traveller was still messaged.
  const messages = await Promise.all(
    [...travellerIds].map((travellerId) =>
      ctx.db
        .query("customerPhoneMessages")
        .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
        .take(MAX_ROWS_PER_STORE)
    )
  );
  const typed = await contactsOfPhones(ctx, [
    ...profiles.map((profile) => profile.phoneNumber),
    ...travellers.map((traveller) => traveller?.contactNo),
  ]);
  const contactIds = new Set([
    ...typed.map((contact) => contact._id),
    ...messages.flat().flatMap((row) => row.contactId ?? []),
    // Every number the account ever proved. One that was only typed in may be a stranger's: its code
    // clears it up.
    ...verified.map((row) => row.contactId),
  ]);
  const contacts = await Promise.all(
    [...contactIds].map((contactId) => ctx.db.get("customerPhoneContacts", contactId))
  );
  await Promise.all([
    ...codes.map((row) => ctx.db.delete("customerPhoneCodes", row._id)),
    ...reminders.map((row) => ctx.db.delete("customerTripReminders", row._id)),
    ...verified.map((row) => ctx.db.delete("customerVerifiedPhones", row._id)),
  ]);
  const person = {
    accountIds: new Set(target.identityIds),
    codeIds: new Set(codes.map((row) => row._id)),
    reminderIds: new Set(reminders.map((row) => row._id)),
    travellerIds,
  };
  await Promise.all(
    contacts.flatMap((contact) => (contact ? [leavePhoneContact(ctx, contact, person)] : []))
  );
}

/** The customer app's sign-in link requests for the account's addresses (digests only). */
async function eraseSignInLinkRows(ctx: MutationCtx, target: AccountErasureTarget) {
  const digests = await Promise.all(
    [...new Set(target.loginEmails.map(normalizeEmail).filter(Boolean))].map(signInRecipientDigest)
  );
  const rows = bounded(
    (
      await Promise.all(
        digests.map((recipientDigest) =>
          ctx.db
            .query("customerAppSignInLinks")
            .withIndex("by_recipientDigest_and_requestedAt", (q) =>
              q.eq("recipientDigest", recipientDigest)
            )
            .take(MAX_ROWS_PER_STORE + 1)
        )
      )
    ).flat()
  );
  await Promise.all(rows.map((row) => ctx.db.delete("customerAppSignInLinks", row._id)));
  return rows.map((row) => row.tokenDigest);
}

/** Entitlements are revoked and detached (the row is the grant's audit trail), or deleted. */
async function endEntitlements(ctx: MutationCtx, target: AccountErasureTarget) {
  const rows = bounded(
    (
      await Promise.all(
        target.identityIds.map((authUserId) =>
          ctx.db
            .query("customerJourneyEntitlements")
            .withIndex("by_authUserId_createdAt", (q) => q.eq("authUserId", authUserId))
            .take(MAX_ROWS_PER_STORE + 1)
        )
      )
    ).flat()
  );
  await detachTripRecords(ctx, target, rows);
  await Promise.all(
    rows.map((row) =>
      target.entitlements === "delete"
        ? ctx.db.delete("customerJourneyEntitlements", row._id)
        : ctx.db.patch("customerJourneyEntitlements", row._id, {
            accountHolderProfileId: undefined,
            authUserId: target.tombstone,
            consentTurns: undefined,
            revokedAt: row.revokedAt ?? target.now,
            updatedAt: target.now,
          })
    )
  );
  return rows.length;
}

/**
 * Bookings and their payment events are kept for the tax retention period. The booking is
 * detached from the login, loses the purchaser's free-text note and loses identity documents from
 * its checkout traveller details (owner decision, 7 Nov 2026); amounts, payment ids, status,
 * dates, trip, traveller names and contacts are unchanged.
 */
async function detachBookings(ctx: MutationCtx, target: AccountErasureTarget) {
  const rows = bounded(
    (
      await Promise.all(
        target.identityIds.map((userId) =>
          ctx.db
            .query("bookings")
            .withIndex("by_userId_createdAt", (q) => q.eq("userId", userId))
            .take(MAX_ROWS_PER_STORE + 1)
        )
      )
    ).flat()
  );
  let documentFields = 0;
  await Promise.all(
    rows.map((row) => {
      const details =
        row.travelerDetails === undefined ? null : withoutIdentityDocuments(row.travelerDetails);
      documentFields += details?.removed ?? 0;
      const patch: Partial<Doc<"bookings">> = {
        notes: undefined,
        updatedAt: target.now,
        userId: target.tombstone,
      };
      if (details) {
        patch.travelerDetails = details.value;
      }
      return ctx.db.patch("bookings", row._id, patch);
    })
  );
  return { bookingDocumentFields: documentFields, bookingsDetached: rows.length };
}

/**
 * Deletes or detaches everything the Account Holder's login owns, inside the caller's transaction.
 * Every step only touches rows still keyed to the identity, so running it again is a no-op.
 *
 * Not touched: Job Card Travellers and CRM records (the operation's), enquiries, invoices,
 * content-free email receipts, and staff records. Feedback sent through a public link names no
 * account, so it stays; `feedbackPhotos` counts the deleted photos sent from the customer app
 * (ADR 0019).
 */
export async function eraseCustomerAccount(
  ctx: MutationCtx,
  target: AccountErasureTarget
): Promise<AccountErasureCounts> {
  await erasePhoneContacts(ctx, target);
  // Each step owns its own tables, so they run together inside the one transaction.
  const [
    profiles,
    sacredBharatRows,
    entitlementsRevoked,
    bookings,
    identityLinks,
    signInTokens,
    feedbackPhotos,
  ] = await Promise.all([
    eraseProfiles(ctx, target),
    eraseSacredBharat(ctx, target),
    endEntitlements(ctx, target),
    detachBookings(ctx, target),
    eraseIdentityLinks(ctx, target),
    eraseSignInLinkRows(ctx, target),
    eraseTripFeedback(ctx, target),
    erasePartUploads(ctx, target),
  ]);
  // The Better Auth login goes last, only once every app-owned row is bounded and resolved, so a
  // too-large refusal never starts the component's writes. Sign-in links the app sent hold the
  // address even after they expire, so their verification rows go by identifier.
  const signInLinkVerifications = await deleteSignInVerifications(ctx, signInTokens);
  const login = await eraseBetterAuthLogins(
    ctx,
    target.betterAuthUserIds,
    target.loginEmails,
    target.now
  );
  return {
    ...login,
    authVerifications: login.authVerifications + signInLinkVerifications,
    ...bookings,
    entitlementsRevoked,
    feedbackPhotos,
    identityLinks,
    profiles,
    sacredBharatRows,
  };
}
