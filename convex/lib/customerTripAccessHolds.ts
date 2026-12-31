import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { normalizeEmail } from "../crm/lib/staffAccess";

/**
 * Trips that staff took away from a customer (ADR 0020). A hold names the person, not one grant: the
 * accounts they sign in with and, unless only the wrong account was shut out, their Traveller row.
 * Every read of a trip checks it, so a grant that is older, double or made later opens nothing
 * until staff give the trip back.
 */

type Ctx = QueryCtx | MutationCtx;
type Hold = Doc<"customerTripAccessHolds">;
type Entitlement = Doc<"customerJourneyEntitlements">;

/** The Job Card a grant opens: its own, or the one of the Query that Sales granted. */
export async function entitlementJob(
  ctx: Ctx,
  row: Pick<Entitlement, "jobCardId" | "queryId">
): Promise<Doc<"jobCards"> | null> {
  if (row.jobCardId) {
    return await ctx.db.get("jobCards", row.jobCardId);
  }
  return row.queryId ? await jobOfQuery(ctx, row.queryId) : null;
}

export async function jobOfQuery(ctx: Ctx, queryId: Id<"queries">) {
  return await ctx.db
    .query("jobCards")
    .withIndex("by_queryId", (q) => q.eq("queryId", queryId))
    .first();
}

/** The holds that count now on one trip. */
export async function openHolds(ctx: Ctx, jobCardId: Id<"jobCards">) {
  return await ctx.db
    .query("customerTripAccessHolds")
    .withIndex("by_jobCardId_and_givenBackAt", (q) =>
      q.eq("jobCardId", jobCardId).eq("givenBackAt", undefined)
    )
    .collect();
}

export const holdsTraveller = (holds: readonly Hold[], travellerId: Id<"travellers">) =>
  holds.some((hold) => hold.travellerId === travellerId);

export const holdsAccount = (holds: readonly Hold[], authUserId: string) =>
  holds.some((hold) => hold.authUserIds.includes(authUserId));

export const holdsGrant = (
  holds: readonly Hold[],
  { authUserId, travellerId }: Pick<Entitlement, "authUserId" | "travellerId">
) =>
  holdsAccount(holds, authUserId) ||
  (travellerId !== undefined && holdsTraveller(holds, travellerId));

/** The account and the ids it had before or got since, when they are linked for certain. */
export async function linkedAccountIds(ctx: Ctx, authUserId: string) {
  const [asOld, asNew] = await Promise.all([
    ctx.db
      .query("authIdentityLinks")
      .withIndex("by_legacyAuthUserId", (q) => q.eq("legacyAuthUserId", authUserId))
      .take(3),
    ctx.db
      .query("authIdentityLinks")
      .withIndex("by_canonicalAuthUserId", (q) => q.eq("canonicalAuthUserId", authUserId))
      .take(10),
  ]);
  const linked = [...asOld, ...asNew].filter((link) => link.status === "linked");
  return new Set([
    authUserId,
    ...linked.flatMap((link) => [link.canonicalAuthUserId, link.legacyAuthUserId]),
  ]);
}

export async function accountEmail(ctx: Ctx, authUserId: string) {
  const profile = await ctx.db
    .query("userProfiles")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
    .first();
  return normalizeEmail(profile?.email ?? "");
}

/**
 * Whether Sales may not open the trip of this Query to an account: it was taken from the account, or
 * from the traveller whose email address the account signs in with.
 */
export async function isKeptFromAccount(
  ctx: Ctx,
  queryId: Id<"queries">,
  account: { authUserId: string; email: string }
) {
  const job = await jobOfQuery(ctx, queryId);
  const holds = job ? await openHolds(ctx, job._id) : [];
  if (holds.length === 0) {
    return false;
  }
  const ids = await linkedAccountIds(ctx, account.authUserId);
  if ([...ids].some((id) => holdsAccount(holds, id))) {
    return true;
  }
  const email = normalizeEmail(account.email);
  const travellers = await Promise.all(
    holds.map(({ travellerId }) => (travellerId ? ctx.db.get("travellers", travellerId) : null))
  );
  return Boolean(email) && travellers.some((row) => normalizeEmail(row?.email ?? "") === email);
}

/**
 * For a Traveller being deleted or anonymised: the record lets go of them, and the account stays shut
 * out of the trip. `reasons` also clears what staff wrote, which can name the person.
 */
export async function forgetHeldTraveller(
  ctx: MutationCtx,
  travellerId: Id<"travellers">,
  { reasons = false } = {}
) {
  const [held, wrongAccount] = await Promise.all([
    ctx.db
      .query("customerTripAccessHolds")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
      .collect(),
    ctx.db
      .query("customerTripAccessHolds")
      .withIndex("by_wrongAccountOf", (q) => q.eq("wrongAccountOf", travellerId))
      .collect(),
  ]);
  const forgotten = { travellerId: undefined, wrongAccountOf: undefined };
  const change = reasons
    ? { ...forgotten, givenBackReason: undefined, takenReason: "" }
    : forgotten;
  await Promise.all(
    [...held, ...wrongAccount].map((hold) =>
      ctx.db.patch("customerTripAccessHolds", hold._id, change)
    )
  );
}

/** For a login being deleted: the record keeps what staff did and loses the account. */
export async function forgetHeldAccount(
  ctx: MutationCtx,
  entitlements: readonly Entitlement[],
  accountIds: readonly string[],
  tombstone: string
) {
  const jobs = await Promise.all(entitlements.map((row) => entitlementJob(ctx, row)));
  const jobIds = new Set(jobs.flatMap((job) => (job ? [job._id] : [])));
  const holds = await Promise.all(
    [...jobIds].map((jobCardId) =>
      ctx.db
        .query("customerTripAccessHolds")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
        .collect()
    )
  );
  await Promise.all(
    holds
      .flat()
      .filter((hold) => hold.authUserIds.some((id) => accountIds.includes(id)))
      .map((hold) =>
        ctx.db.patch("customerTripAccessHolds", hold._id, {
          authUserIds: [
            ...new Set(hold.authUserIds.map((id) => (accountIds.includes(id) ? tombstone : id))),
          ],
        })
      )
  );
}
