import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { normalizeEmail } from "../crm/lib/staffAccess";

/**
 * Trips that staff took away from a customer (ADR 0020). A hold names a person, not one grant or one
 * login, and `isHeld` is the only place that says who that person is. Every way into a trip asks it:
 * reading it, inviting, claiming, Sales letting someone in, a second login and giving back. So a
 * grant that is older, double or made later opens nothing until staff give the trip back.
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

/** Who someone is, by everything the records tie to them. Any part can be missing. */
export interface Person {
  /** The logins they use. */
  accountIds: ReadonlySet<string>;
  /** The addresses those logins sign in with. */
  signInEmails: ReadonlySet<string>;
  /** The Traveller they are, or act as. */
  traveller: Pick<Doc<"travellers">, "_id" | "email"> | null;
}

type HeldPerson = Pick<Hold, "authUserIds" | "emails" | "travellerId">;

export interface OpenHold {
  hold: Hold;
  /** The address on the held Traveller's row now. */
  travellerEmail: string;
}

const NOBODY: ReadonlySet<string> = new Set();
const emailOf = (row: { email?: string } | null) => normalizeEmail(row?.email ?? "");

/**
 * The rule: whether this hold is about this person. Only what ties somebody for certain counts: a
 * login, the address it signs in with, or being the Traveller staff chose. An address that is merely
 * on a Traveller's row can be a whole family's or an office's, so it never closes a trip.
 */
export function holdCovers(hold: HeldPerson, { accountIds, signInEmails, traveller }: Person) {
  return (
    hold.authUserIds.some((id) => accountIds.has(id)) ||
    hold.emails.some((email) => signInEmails.has(email)) ||
    (traveller !== null && traveller._id === hold.travellerId)
  );
}

/**
 * Whether someone who is not in yet may be the held person, going by an address on file. It stops new
 * ways in until staff give the trip back, and never a trip that is open.
 */
function mayBeHeld({ hold, travellerEmail }: OpenHold, { accountIds, ...person }: Person) {
  const onFile = emailOf(person.traveller);
  return accountIds.size === 0
    ? hold.letInBySales === true && hold.emails.includes(onFile)
    : // A couple can share an address: the other one may still join as themselves.
      person.signInEmails.has(travellerEmail) && onFile !== travellerEmail;
}

const isHeld = (holds: readonly OpenHold[], person: Person) =>
  holds.some(({ hold }) => holdCovers(hold, person));

/** The holds that count now on one trip. */
export async function openHolds(ctx: Ctx, jobCardId: Id<"jobCards">): Promise<OpenHold[]> {
  const holds = await ctx.db
    .query("customerTripAccessHolds")
    .withIndex("by_jobCardId_and_givenBackAt", (q) =>
      q.eq("jobCardId", jobCardId).eq("givenBackAt", undefined)
    )
    .collect();
  return await Promise.all(
    holds.map(async (hold) => ({
      hold,
      travellerEmail: emailOf(
        hold.travellerId ? await ctx.db.get("travellers", hold.travellerId) : null
      ),
    }))
  );
}

/**
 * For an invite, where no login is known yet. Someone who joined with a login of their own is not the
 * person Sales let in, whatever address is on their row.
 */
export async function isTravellerHeld(
  ctx: Ctx,
  holds: readonly OpenHold[],
  traveller: Pick<Doc<"travellers">, "_id" | "email">
) {
  const person = { accountIds: NOBODY, signInEmails: NOBODY, traveller };
  if (isHeld(holds, person)) {
    return true;
  }
  if (!holds.some((open) => mayBeHeld(open, person))) {
    return false;
  }
  const joined = await ctx.db
    .query("customerJourneyEntitlements")
    .withIndex("by_travellerId_and_revokedAt", (q) =>
      q.eq("travellerId", traveller._id).eq("revokedAt", undefined)
    )
    .first();
  return joined === null;
}

/** The person behind a login. `email` is what they signed in with now, when that is known. */
export async function personOfLogin(
  ctx: Ctx,
  login: { authUserId: string; email?: string; traveller: Person["traveller"] }
): Promise<Person> {
  const accountIds = await linkedAccountIds(ctx, login.authUserId);
  const emails = await Promise.all([...accountIds].map((id) => accountEmail(ctx, id)));
  return {
    accountIds,
    signInEmails: new Set([...emails, emailOf(login)].filter(Boolean)),
    traveller: login.traveller,
  };
}

/** For a login that asks to come in: by an invite, or by Sales. */
export async function isLoginHeld(
  ctx: Ctx,
  holds: readonly OpenHold[],
  login: Parameters<typeof personOfLogin>[1]
) {
  if (holds.length === 0) {
    return false;
  }
  const person = await personOfLogin(ctx, login);
  return isHeld(holds, person) || holds.some((open) => mayBeHeld(open, person));
}

export async function personOfGrant(
  ctx: Ctx,
  { authUserId, travellerId }: Pick<Entitlement, "authUserId" | "travellerId">
) {
  const traveller = travellerId ? await ctx.db.get("travellers", travellerId) : null;
  return await personOfLogin(ctx, { authUserId, traveller });
}

export async function isGrantHeld(
  ctx: Ctx,
  holds: readonly OpenHold[],
  grant: Pick<Entitlement, "authUserId" | "travellerId">
) {
  return holds.length > 0 && isHeld(holds, await personOfGrant(ctx, grant));
}

/** The account and the ids it had before or got since, when they are linked for certain. */
async function linkedAccountIds(ctx: Ctx, authUserId: string) {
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

async function accountEmail(ctx: Ctx, authUserId: string) {
  const profile = await ctx.db
    .query("userProfiles")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
    .first();
  return normalizeEmail(profile?.email ?? "");
}

/**
 * For a whole trip at once: finds the logins these ids and addresses lead to, and then says who holds
 * each grant without a read. A trip can have 2,000 grants, too many to look up one login at a time.
 */
export async function loginsTiedTo(
  ctx: Ctx,
  tied: { accountIds: Iterable<string>; emails: Iterable<string> }
) {
  const emailsOf = new Map<string, string[]>();
  const idsOf = new Map<string, string[]>();
  const profiles = await Promise.all(
    [...new Set(tied.emails)].filter(Boolean).flatMap((email) => [
      ctx.db
        .query("userProfiles")
        .withIndex("by_emailNormalized", (q) => q.eq("emailNormalized", email))
        .take(20),
      ctx.db
        .query("userProfiles")
        .withIndex("by_email", (q) => q.eq("email", email))
        .take(20),
    ])
  );
  const found = profiles.flat().flatMap((row) => row.authUserId ?? []);
  await Promise.all(
    [...new Set([...tied.accountIds, ...found])].map(async (id) => {
      const person = await personOfLogin(ctx, { authUserId: id, traveller: null });
      for (const linked of person.accountIds) {
        idsOf.set(linked, [...(idsOf.get(linked) ?? []), ...person.accountIds]);
        emailsOf.set(linked, [...(emailsOf.get(linked) ?? []), ...person.signInEmails]);
      }
    })
  );
  return (authUserId: string, traveller: Person["traveller"]): Person => ({
    accountIds: new Set([authUserId, ...(idsOf.get(authUserId) ?? [])]),
    signInEmails: new Set(emailsOf.get(authUserId)),
    traveller,
  });
}

/** `isGrantHeld` for all grants of a trip. */
export async function heldAmong(
  ctx: Ctx,
  holds: readonly OpenHold[],
  travellerOf: (grant: Entitlement) => Person["traveller"]
) {
  const personOf = await loginsTiedTo(ctx, {
    accountIds: holds.flatMap(({ hold }) => hold.authUserIds),
    emails: holds.flatMap(({ hold }) => hold.emails),
  });
  return (grant: Entitlement) => isHeld(holds, personOf(grant.authUserId, travellerOf(grant)));
}

/** Whether staff took this trip away, which closes a double or later grant of it too (ADR 0020). */
export async function isTakenAway(ctx: Ctx, entitlement: Entitlement) {
  const job = await entitlementJob(ctx, entitlement);
  return job !== null && (await isGrantHeld(ctx, await openHolds(ctx, job._id), entitlement));
}

/** Whether Sales may not open the trip of this Query to a login. */
export async function isKeptFromAccount(
  ctx: Ctx,
  queryId: Id<"queries">,
  account: { authUserId: string; email: string }
) {
  const job = await jobOfQuery(ctx, queryId);
  return (
    job !== null &&
    (await isLoginHeld(ctx, await openHolds(ctx, job._id), { ...account, traveller: null }))
  );
}

/** What staff wrote can name the person, so it goes with them. */
const NO_REASONS = { givenBackReason: undefined, takenReason: "" };

/**
 * For a Traveller being deleted or anonymised: the record lets go of them and the address on their
 * row, and their login stays shut out of the trip. Anonymising (`emails`) clears every address.
 */
export async function forgetHeldTraveller(
  ctx: MutationCtx,
  travellerId: Id<"travellers">,
  { emails = false } = {}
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
  await Promise.all(
    [...held, ...wrongAccount].map(async (hold) => {
      const ofLogins = new Set(
        emails ? [] : await Promise.all(hold.authUserIds.map((id) => accountEmail(ctx, id)))
      );
      await ctx.db.patch("customerTripAccessHolds", hold._id, {
        ...NO_REASONS,
        emails: hold.emails.filter((email) => ofLogins.has(email)),
        travellerId: undefined,
        wrongAccountOf: undefined,
      });
    })
  );
}

/**
 * For a login being deleted: the record lets go of it, with its address and the grants it held, so
 * giving the trip back opens nothing for it. A Traveller it was stays held until then.
 */
export async function forgetHeldAccount(
  ctx: MutationCtx,
  entitlements: readonly Entitlement[],
  account: { identityIds: readonly string[]; loginEmails: readonly string[] }
) {
  const goneIds = new Set(account.identityIds);
  const goneEmails = new Set(account.loginEmails.map(normalizeEmail));
  const goneTrips = new Set(entitlements.map((row) => row._id));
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
      .filter((hold) => hold.authUserIds.some((id) => goneIds.has(id)))
      .map(async (hold) => {
        const authUserIds = hold.authUserIds.filter((id) => !goneIds.has(id));
        // Another login of the same person can sign in with the same address.
        const kept = new Set(await Promise.all(authUserIds.map((id) => accountEmail(ctx, id))));
        await ctx.db.patch("customerTripAccessHolds", hold._id, {
          ...NO_REASONS,
          authUserIds,
          emails: hold.emails.filter((email) => !goneEmails.has(email) || kept.has(email)),
          endedTripIds: hold.endedTripIds.filter((id) => !goneTrips.has(id)),
        });
      })
  );
}
