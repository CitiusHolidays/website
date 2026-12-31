import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { PERMISSIONS, requireStaff } from "./crm/lib";
import { createActivity } from "./crm/lib/activity";
import { resolveOperationalControl } from "./crm/lib/operationalControls";
import { normalizeEmail } from "./crm/lib/staffAccess";
import { endUnusedInvite, loadInviteJob } from "./customerTripInvites";
import {
  accountEmail,
  entitlementJob,
  holdsGrant,
  linkedAccountIds,
  openHolds,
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
    const [grants, holds] = await Promise.all([
      openGrants(ctx, invited.job),
      openHolds(ctx, invited.job._id),
    ]);
    const [open, taken] = await Promise.all([
      Promise.all(
        grants
          .filter((row) => !holdsGrant(holds, row))
          .map(async (row) => {
            const traveller = row.travellerId
              ? await ctx.db.get("travellers", row.travellerId)
              : null;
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
        holds.map(async (hold) => {
          const about = hold.travellerId ?? hold.wrongAccountOf;
          const traveller = about ? await ctx.db.get("travellers", about) : null;
          if (!mayReach(invited, traveller)) {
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

/** The accounts of the person behind one grant: linked ids, and others that are clearly theirs. */
async function accountsOfPerson(
  ctx: MutationCtx,
  grants: readonly Entitlement[],
  target: Entitlement,
  traveller: Doc<"travellers"> | null
) {
  const [own, email] = await Promise.all([
    linkedAccountIds(ctx, target.authUserId),
    accountEmail(ctx, target.authUserId),
  ]);
  const travellerEmail = normalizeEmail(traveller?.email ?? "");
  const others = await Promise.all(
    grants
      .filter((row) => !own.has(row.authUserId))
      .map(async (row) => {
        const signsInWith = await accountEmail(ctx, row.authUserId);
        const same =
          (traveller !== null && row.travellerId === traveller._id) ||
          (signsInWith !== "" && signsInWith === email) ||
          // A couple can share the address on file, so another traveller's own grant stays.
          (row.travellerId === undefined && signsInWith !== "" && signsInWith === travellerEmail);
        return same ? await linkedAccountIds(ctx, row.authUserId) : [];
      })
  );
  return new Set([...own, ...others.flatMap((ids) => [...ids])]);
}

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
    const target = await ctx.db.get("customerJourneyEntitlements", args.tripId);
    const targetJob =
      target && target.role !== "purchaser" ? await entitlementJob(ctx, target) : null;
    if (!(target && targetJob)) {
      throw new ConvexError("This person no longer has the trip");
    }
    const invited = await loadInviteJob(ctx, access, targetJob._id);
    const { job } = invited;
    const traveller = target.travellerId
      ? await ctx.db.get("travellers", target.travellerId)
      : null;
    if (!mayReach(invited, traveller)) {
      throw new ConvexError("This person no longer has the trip");
    }
    if (holdsGrant(await openHolds(ctx, job._id), target)) {
      return null;
    }
    const grants = await openGrants(ctx, job);
    const onlyAccount = args.wrongPerson && traveller !== null;
    const accounts = onlyAccount
      ? await linkedAccountIds(ctx, target.authUserId)
      : await accountsOfPerson(ctx, grants, target, traveller);
    const ended = grants.filter((row) => accounts.has(row.authUserId));
    const now = Date.now();
    await Promise.all(
      ended.map((row) =>
        ctx.db.patch("customerJourneyEntitlements", row._id, { revokedAt: now, updatedAt: now })
      )
    );
    if (traveller && !onlyAccount) {
      await endUnusedInvite(ctx, traveller._id, access.name, now);
    }
    await ctx.db.insert("customerTripAccessHolds", {
      authUserIds: [...accounts],
      endedTripIds: ended.map((row) => row._id),
      jobCardId: job._id,
      takenAt: now,
      takenByName: access.name,
      takenByStaffId: staffId,
      takenReason,
      travellerId: onlyAccount ? undefined : traveller?._id,
      wrongAccountOf: onlyAccount ? traveller?._id : undefined,
    });
    // More people read a Job Card's history than this list, so the reason stays here.
    await createActivity(ctx, access, {
      action: "customer_trip_access_taken_away",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode}: a customer's access to the trip was taken away`,
    });
    return null;
  },
  returns: v.null(),
});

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
    if (!mayReach(invited, about ? await ctx.db.get("travellers", about) : null)) {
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
    return { opened: back.length };
  },
  /** None when their earlier access is gone for good: they need a new invite. */
  returns: v.object({ opened: v.number() }),
});
