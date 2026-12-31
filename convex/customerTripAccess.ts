import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { PERMISSIONS, type PortalAccess, requireStaff } from "./crm/lib";
import { createActivity } from "./crm/lib/activity";
import { resolveOperationalControl } from "./crm/lib/operationalControls";
import { normalizeEmail } from "./crm/lib/staffAccess";
import { endUnusedInvite, loadInviteJob } from "./customerTripInvites";
import {
  entitlementJob,
  heldAmong,
  holdCovers,
  isGrantHeld,
  isTravellerHeld,
  loginsTiedTo,
  type OpenHold,
  openHolds,
  personOfGrant,
} from "./lib/customerTripAccessHolds";

/**
 * Who can open a trip as a customer, and taking it away or giving it back, each with a reason
 * (ADR 0020). The people who may invite travellers to the app may do this.
 */

type Entitlement = Doc<"customerJourneyEntitlements">;
type InviteJob = Awaited<ReturnType<typeof loadInviteJob>>;

/** Off until an Admin switches it on. Off or on, a trip that was taken away stays away. */
const CHANGE_CONTROL = "crm.customer_trip_access";

async function mayChangeNow(ctx: QueryCtx | MutationCtx) {
  return (await resolveOperationalControl(ctx, CHANGE_CONTROL, { at: Date.now() })).enabled;
}

/** The person who may take a trip away or give it back, while that is switched on. */
async function requireChange(ctx: MutationCtx) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
  const { staffId } = access;
  if (!staffId) {
    throw new ConvexError("FORBIDDEN");
  }
  if (!(await mayChangeNow(ctx))) {
    throw new ConvexError("Changing who can open a trip is switched off. Nothing was changed");
  }
  return { access, staffId };
}

const REASON = { max: 240, min: 3 };

const openValidator = v.object({
  /** The Traveller they hold, or null for someone Sales let in. */
  fromInvite: v.boolean(),
  name: v.string(),
  role: v.union(v.literal("organizer"), v.literal("traveller")),
  since: v.number(),
  travellerId: v.union(v.id("travellers"), v.null()),
  tripId: v.id("customerJourneyEntitlements"),
});

const takenValidator = v.object({
  by: v.string(),
  holdId: v.id("customerTripAccessHolds"),
  name: v.string(),
  reason: v.string(),
  takenAt: v.number(),
  travellerId: v.union(v.id("travellers"), v.null()),
  /** Only the account that opened the invite is shut out; the traveller can be invited. */
  wrongPerson: v.boolean(),
});

function requiredReason(value: string) {
  const reason = value.trim();
  if (reason.length < REASON.min || reason.length > REASON.max) {
    throw new ConvexError(`Write a reason of ${REASON.min} to ${REASON.max} characters`);
  }
  return reason;
}

/** Every open grant of a trip: by invite, and by Sales on its Query. */
async function openGrants(ctx: QueryCtx | MutationCtx, job: Doc<"jobCards">) {
  const { queryId } = job;
  const [byJob, byQuery] = await Promise.all([
    ctx.db
      .query("customerJourneyEntitlements")
      .withIndex("by_jobCardId_and_revokedAt", (q) =>
        q.eq("jobCardId", job._id).eq("revokedAt", undefined)
      )
      .collect(),
    queryId
      ? ctx.db
          .query("customerJourneyEntitlements")
          .withIndex("by_queryId_authUserId", (q) => q.eq("queryId", queryId))
          .collect()
      : [],
  ]);
  const rows = new Map<Id<"customerJourneyEntitlements">, Entitlement>();
  for (const row of [...byJob, ...byQuery]) {
    if (
      row.revokedAt === undefined &&
      row.role !== "purchaser" &&
      (!row.jobCardId || row.jobCardId === job._id)
    ) {
      rows.set(row._id, row);
    }
  }
  return [...rows.values()];
}

/** A person with one group reads and changes only its travellers, never someone Sales let in. */
function mayReach({ inScope, wholeJob }: InviteJob, traveller: Doc<"travellers"> | null) {
  return traveller ? inScope(traveller) : wholeJob;
}

/** A record is read and undone by whoever could have made it. */
const mayReachHold = (
  invited: InviteJob,
  { letInBySales }: OpenHold["hold"],
  traveller: Doc<"travellers"> | null
) => mayReach(invited, letInBySales ? null : traveller);

async function accountName(ctx: QueryCtx | MutationCtx, authUserId: string | undefined) {
  const profile = authUserId
    ? await ctx.db
        .query("userProfiles")
        .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
        .first()
    : null;
  return profile?.name.trim() || "Name not recorded";
}

const byName = (left: { name: string }, right: { name: string }) =>
  left.name.localeCompare(right.name);

export const listForJobCard = query({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_TRAVELLERS);
    const invited = await loadInviteJob(ctx, access, args.jobCardId);
    // Names of people Sales let in are for those who may take the trip away, while that is on.
    if (
      !(access.permissions.includes(PERMISSIONS.MANAGE_TRAVELLERS) && (await mayChangeNow(ctx)))
    ) {
      return { canChange: false, open: [], taken: [] };
    }
    const [grants, holds, { travellerOf }] = await Promise.all([
      openGrants(ctx, invited.job),
      openHolds(ctx, invited.job._id),
      travellersOf(ctx, invited.job._id),
    ]);
    const isHeldNow = await heldAmong(ctx, holds, travellerOf);
    const [open, taken] = await Promise.all([
      Promise.all(
        grants.map(async (row) => {
          if (isHeldNow(row)) {
            return null;
          }
          const traveller = travellerOf(row);
          if (!mayReach(invited, traveller)) {
            return null;
          }
          return {
            fromInvite: row.source === "trip_invite",
            name: traveller?.fullName ?? (await accountName(ctx, row.authUserId)),
            role: row.role === "organizer" ? ("organizer" as const) : ("traveller" as const),
            since: row.createdAt,
            travellerId: traveller?._id ?? null,
            tripId: row._id,
          };
        })
      ),
      Promise.all(
        holds.map(async ({ hold }) => {
          const about = hold.travellerId ?? hold.wrongAccountOf;
          const traveller = about ? await ctx.db.get("travellers", about) : null;
          if (!mayReachHold(invited, hold, traveller)) {
            return null;
          }
          return {
            by: hold.takenByName,
            holdId: hold._id,
            name: traveller?.fullName ?? (await accountName(ctx, hold.authUserIds[0])),
            reason: hold.takenReason,
            takenAt: hold.takenAt,
            travellerId: traveller?._id ?? null,
            wrongPerson: hold.wrongAccountOf !== undefined,
          };
        })
      ),
    ]);
    return {
      canChange: true,
      open: open.filter((row) => row !== null).sort(byName),
      taken: taken.filter((row) => row !== null).sort(byName),
    };
  },
  returns: v.object({
    canChange: v.boolean(),
    open: v.array(openValidator),
    taken: v.array(takenValidator),
  }),
});

/**
 * The person behind one grant, as a hold names them, and every grant of theirs. A login or address
 * found on one grant can lead to another, so it looks again until nothing new turns up.
 */
async function gatherPerson(
  ctx: QueryCtx | MutationCtx,
  grants: readonly Entitlement[],
  start: { ownAddress: string; travellerId?: Id<"travellers"> },
  target: Entitlement,
  travellerOf: (grant: Entitlement) => Doc<"travellers"> | null
) {
  const accounts = new Set<string>();
  const emails = new Set([start.ownAddress].filter(Boolean));
  const ended = new Set<Entitlement>();
  let found = [target];
  while (found.length > 0) {
    // biome-ignore lint/performance/noAwaitInLoops: each round looks up what the last one found
    const people = await Promise.all(found.map((grant) => personOfGrant(ctx, grant)));
    for (const [index, person] of people.entries()) {
      ended.add(found[index]);
      for (const id of person.accountIds) {
        accounts.add(id);
      }
      for (const email of person.signInEmails) {
        emails.add(email);
      }
    }
    const personOf = await loginsTiedTo(ctx, { accountIds: accounts, emails });
    const hold = {
      authUserIds: [...accounts],
      emails: [...emails],
      travellerId: start.travellerId,
    };
    found = grants.filter(
      (grant) =>
        !ended.has(grant) && holdCovers(hold, personOf(grant.authUserId, travellerOf(grant)))
    );
  }
  return { authUserIds: [...accounts], emails: [...emails], ended: [...ended] };
}

/** The Travellers of a Job Card, and the one each grant names. */
async function travellersOf(ctx: QueryCtx | MutationCtx, jobCardId: Id<"jobCards">) {
  const travellers = await ctx.db
    .query("travellers")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(2000);
  const byId = new Map(travellers.map((row) => [row._id, row]));
  const travellerOf = ({ travellerId }: Entitlement) =>
    (travellerId && byId.get(travellerId)) || null;
  return { travellerOf, travellers };
}

const addressOf = (row: Doc<"travellers"> | null) => normalizeEmail(row?.email ?? "");

/**
 * Which Traveller someone Sales let in is: the one they joined as, or the only one with their address
 * who has not joined with a login of their own.
 */
function travellerOfLogin(
  travellers: readonly Doc<"travellers">[],
  grants: readonly Entitlement[],
  { emails, ended }: Awaited<ReturnType<typeof gatherPerson>>
) {
  const joined = new Set(ended.flatMap((row) => row.travellerId ?? []));
  if (joined.size > 0) {
    return joined.size === 1 ? [...joined][0] : undefined;
  }
  const addresses = new Set(emails);
  const sharing = travellers.filter((row) => addresses.has(addressOf(row)));
  const [only] = sharing;
  return sharing.length === 1 && !grants.some((row) => row.travellerId === only._id)
    ? only._id
    : undefined;
}

/** What taking this trip away does, and to whom. Staff read it before they press. */
async function planTakeAway(
  ctx: QueryCtx | MutationCtx,
  access: PortalAccess,
  args: { tripId: Id<"customerJourneyEntitlements">; wrongPerson: boolean }
) {
  const target = await ctx.db.get("customerJourneyEntitlements", args.tripId);
  const job = target && target.role !== "purchaser" ? await entitlementJob(ctx, target) : null;
  if (!(target && job)) {
    return null;
  }
  // The first one refuses a person who may not open this Job Card, and nothing is returned.
  const [invited, grants, { travellerOf, travellers }, holds] = await Promise.all([
    loadInviteJob(ctx, access, job._id),
    openGrants(ctx, job),
    travellersOf(ctx, job._id),
    openHolds(ctx, job._id),
  ]);
  const traveller = travellerOf(target);
  if (!mayReach(invited, traveller)) {
    return null;
  }
  const isAway = await isGrantHeld(ctx, holds, target);
  const onlyAccount = args.wrongPerson && traveller !== null;
  const address = onlyAccount ? "" : addressOf(traveller);
  const isTheirsAlone = travellers.filter((row) => addressOf(row) === address).length === 1;
  const found = await gatherPerson(
    ctx,
    grants,
    {
      ownAddress: isTheirsAlone ? address : "",
      travellerId: onlyAccount ? undefined : traveller?._id,
    },
    target,
    travellerOf
  );
  return {
    found,
    grants,
    invited,
    isAway,
    onlyAccount,
    target,
    traveller,
    travellerOf,
    travellers,
  };
}

type TakeAwayPlan = NonNullable<Awaited<ReturnType<typeof planTakeAway>>>;

/** Everyone whose trip closes, by name, each name once. */
async function namesOfEnded(ctx: QueryCtx | MutationCtx, plan: TakeAwayPlan) {
  const names = await Promise.all(
    plan.found.ended.map(async (row) => {
      const traveller = plan.travellerOf(row);
      return mayReach(plan.invited, traveller)
        ? (traveller?.fullName ?? (await accountName(ctx, row.authUserId)))
        : "Someone outside your groups";
    })
  );
  return [...new Set(names)].sort((left, right) => left.localeCompare(right));
}

/** Who loses the trip when staff press, for the form. Null when the person no longer has it. */
export const whoLosesTrip = query({
  args: { tripId: v.id("customerJourneyEntitlements"), wrongPerson: v.boolean() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    if (!(await mayChangeNow(ctx))) {
      return null;
    }
    const plan = await planTakeAway(ctx, access, args);
    return plan && !plan.isAway ? await namesOfEnded(ctx, plan) : null;
  },
  returns: v.union(v.array(v.string()), v.null()),
});

export const takeAway = mutation({
  args: {
    reason: v.string(),
    tripId: v.id("customerJourneyEntitlements"),
    /** Someone else opened the traveller's invite: shut out that account alone. */
    wrongPerson: v.boolean(),
  },
  handler: async (ctx, args) => {
    const { access, staffId } = await requireChange(ctx);
    const takenReason = requiredReason(args.reason);
    const plan = await planTakeAway(ctx, access, args);
    if (!plan) {
      throw new ConvexError("This person no longer has the trip");
    }
    if (plan.isAway) {
      return [];
    }
    const { found, grants, invited, onlyAccount, traveller, travellers } = plan;
    const { job } = invited;
    const names = await namesOfEnded(ctx, plan);
    const now = Date.now();
    await Promise.all(
      found.ended.map((row) =>
        ctx.db.patch("customerJourneyEntitlements", row._id, { revokedAt: now, updatedAt: now })
      )
    );
    const chosen = traveller?._id ?? travellerOfLogin(travellers, grants, found);
    await ctx.db.insert("customerTripAccessHolds", {
      authUserIds: found.authUserIds,
      emails: found.emails,
      endedTripIds: found.ended.map((row) => row._id),
      jobCardId: job._id,
      letInBySales: traveller === null,
      takenAt: now,
      takenByName: access.name,
      takenByStaffId: staffId,
      takenReason,
      travellerId: onlyAccount ? undefined : chosen,
      wrongAccountOf: onlyAccount ? chosen : undefined,
    });
    const holds = await openHolds(ctx, job._id);
    await Promise.all(
      travellers.map(async (row) => {
        if (await isTravellerHeld(ctx, holds, row)) {
          await endUnusedInvite(ctx, row._id, access.name, now);
        }
      })
    );
    // More people read a Job Card's history than this list, so the reason stays here.
    await createActivity(ctx, access, {
      action: "customer_trip_access_taken_away",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode}: a customer's access to the trip was taken away`,
    });
    await syncStampsOf(ctx, found.ended);
    return names;
  },
  /** Everyone whose trip closed, by name. */
  returns: v.array(v.string()),
});

/** The places of the trip leave their Sacred Bharat passport with it, and come back with it. */
async function syncStampsOf(ctx: MutationCtx, grants: readonly Entitlement[]) {
  await Promise.all(
    [...new Set(grants.map(({ authUserId }) => authUserId))].map((authUserId) =>
      ctx.scheduler.runAfter(0, internal.sacredBharatTripStamps.syncPersonStamps, { authUserId })
    )
  );
}

/** Whether another account opened the trip as this Traveller since. */
async function heldBySomeoneElse(ctx: MutationCtx, row: Entitlement, accounts: readonly string[]) {
  const { travellerId } = row;
  if (!travellerId) {
    return false;
  }
  const holders = await ctx.db
    .query("customerJourneyEntitlements")
    .withIndex("by_travellerId_and_revokedAt", (q) =>
      q.eq("travellerId", travellerId).eq("revokedAt", undefined)
    )
    .collect();
  const own = new Set(accounts);
  return holders.some((holder) => !own.has(holder.authUserId));
}

export const giveBack = mutation({
  args: { holdId: v.id("customerTripAccessHolds"), reason: v.string() },
  handler: async (ctx, args) => {
    const { access, staffId } = await requireChange(ctx);
    const givenBackReason = requiredReason(args.reason);
    const hold = await ctx.db.get("customerTripAccessHolds", args.holdId);
    if (!hold) {
      throw new ConvexError("This trip was not taken away");
    }
    const invited = await loadInviteJob(ctx, access, hold.jobCardId);
    const about = hold.travellerId ?? hold.wrongAccountOf;
    if (!mayReachHold(invited, hold, about ? await ctx.db.get("travellers", about) : null)) {
      throw new ConvexError("This trip was not taken away");
    }
    if (hold.givenBackAt !== undefined) {
      return { opened: 0 };
    }
    const rows = await Promise.all(
      hold.endedTripIds.map((id) => ctx.db.get("customerJourneyEntitlements", id))
    );
    const accounts = new Set(hold.authUserIds);
    // Only what this took away: a grant that ended for another reason since stays ended.
    const back = rows.filter(
      (row): row is Entitlement => row?.revokedAt === hold.takenAt && accounts.has(row.authUserId)
    );
    const clashes = await Promise.all(
      back.map((row) => heldBySomeoneElse(ctx, row, hold.authUserIds))
    );
    if (clashes.some(Boolean)) {
      throw new ConvexError(
        "Someone else opens the trip as this traveller now. Take it away from them first"
      );
    }
    // Another record can still hold the same person: the grant comes back and stays closed.
    const others = (await openHolds(ctx, hold.jobCardId)).filter(
      (open) => open.hold._id !== hold._id
    );
    const stillHeld = await Promise.all(back.map((row) => isGrantHeld(ctx, others, row)));
    const now = Date.now();
    await Promise.all([
      ...back.map((row) =>
        ctx.db.patch("customerJourneyEntitlements", row._id, {
          revokedAt: undefined,
          updatedAt: now,
        })
      ),
      ctx.db.patch("customerTripAccessHolds", hold._id, {
        givenBackAt: now,
        givenBackByName: access.name,
        givenBackByStaffId: staffId,
        givenBackReason,
      }),
      createActivity(ctx, access, {
        action: "customer_trip_access_given_back",
        entityId: invited.job._id,
        entityType: "jobCard",
        message: `${invited.job.jobCode}: a customer's access to the trip was given back`,
      }),
    ]);
    await syncStampsOf(ctx, back);
    return { opened: stillHeld.filter((held) => !held).length };
  },
  /** None when their earlier access is gone for good: they need a new invite. */
  returns: v.object({ opened: v.number() }),
});
