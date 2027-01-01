import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import {
  canSeeJobCardRecord,
  isExternalTourManagerAccess,
  PERMISSIONS,
  type PortalAccess,
  requireStaff,
} from "./crm/lib";
import { createActivity } from "./crm/lib/activity";
import { normalizeEmail } from "./crm/lib/staffAccess";
import { resolveTravellerAccess, travellerInGroupScope } from "./crm/tourManagerGroupScope";
import { isTravellerHeld, openHolds } from "./lib/customerTripAccessHolds";
import {
  TRIP_INVITE_BATCH_LIMIT,
  TRIP_INVITE_HASH_PATTERN,
  TRIP_INVITE_TTL_MS,
} from "./lib/customerTripInvites";
import { readPhoneNumber } from "./lib/phoneNumber";
import { inviteDelivery, inviteDeliveryValidator } from "./lib/tripInviteDelivery";

/**
 * Staff side of customer-app trip invites (ADR 0020). Operations create one single-use invite per
 * adult Traveller; the browser makes the token and sends only its hash, then shows the link once
 * so staff can send it. `customerTripInviteEmails` emails the link instead, on the same records.
 * `channel` says how the link went out.
 */

const channelValidator = v.union(
  v.literal("link"),
  v.literal("email"),
  v.literal("sms"),
  v.literal("whatsapp")
);

const inviteRowValidator = v.object({
  appAccess: v.union(v.literal("none"), v.literal("invited"), v.literal("joined")),
  /** The latest invite's message, or null when staff sent it. `joined` above: they opened it. */
  delivery: v.optional(v.union(v.null(), inviteDeliveryValidator)),
  fullName: v.string(),
  invite: v.union(
    v.null(),
    v.object({
      channel: v.union(channelValidator, v.literal("rcs")),
      claimedAt: v.union(v.number(), v.null()),
      createdAt: v.number(),
      createdByName: v.string(),
      expiresAt: v.number(),
      id: v.id("customerTripInvites"),
      status: v.union(
        v.literal("pending"),
        v.literal("claimed"),
        v.literal("revoked"),
        v.literal("expired")
      ),
    })
  ),
  /** Why staff cannot invite this Traveller, or null when they can. */
  inviteBlockedReason: v.union(
    v.null(),
    v.literal("access_taken_away"),
    v.literal("minor"),
    v.literal("age_not_recorded")
  ),
  isMinor: v.boolean(),
  travellerId: v.id("travellers"),
});

export function inviteBlockedReason(traveller: Doc<"travellers">) {
  if (traveller.isMinor === true) {
    return "minor" as const;
  }
  // ADR 0018: an unset minor flag means the age was not recorded, never that the person is adult.
  return traveller.isMinor === false ? null : ("age_not_recorded" as const);
}

/**
 * The Job Card and the travellers the caller may see on it: a Tour Manager-only grant narrows to
 * their own groups, as on the CRM traveller list.
 */
export async function loadInviteJob(
  ctx: QueryCtx | MutationCtx,
  access: PortalAccess,
  rawId: string
) {
  if (isExternalTourManagerAccess(access)) {
    throw new ConvexError("FORBIDDEN");
  }
  const jobCardId = ctx.db.normalizeId("jobCards", rawId);
  const job = jobCardId ? await ctx.db.get("jobCards", jobCardId) : null;
  const linkedQuery = job?.queryId ? await ctx.db.get("queries", job.queryId) : null;
  if (!(job && canSeeJobCardRecord(access, job, linkedQuery))) {
    throw new ConvexError("Job Card not found");
  }
  const travellerAccess = await resolveTravellerAccess(ctx, access, job, linkedQuery);
  if (!travellerAccess) {
    throw new ConvexError("Job Card not found");
  }
  return {
    inScope: (traveller: Pick<Doc<"travellers">, "travelBatchId">) =>
      travellerInGroupScope(travellerAccess.scope, traveller),
    job,
    /** Not only a tour manager's own group. */
    wholeJob: travellerAccess.scope.kind === "jobCard",
  };
}

async function latestInvite(ctx: QueryCtx | MutationCtx, travellerId: Id<"travellers">) {
  return await ctx.db
    .query("customerTripInvites")
    .withIndex("by_travellerId_and_createdAt", (q) => q.eq("travellerId", travellerId))
    .order("desc")
    .first();
}

/** The rows that open this Traveller's trip in the app now, however many ended before them. */
function activeAccess(ctx: QueryCtx | MutationCtx, travellerId: Id<"travellers">) {
  return ctx.db
    .query("customerJourneyEntitlements")
    .withIndex("by_travellerId_and_revokedAt", (q) =>
      q.eq("travellerId", travellerId).eq("revokedAt", undefined)
    );
}

export async function activeTravellerEntitlement(
  ctx: QueryCtx | MutationCtx,
  travellerId: Id<"travellers">
) {
  return await activeAccess(ctx, travellerId).first();
}

/**
 * The Travellers of a Job Card whose trip is open in the app, in one read: a lookup for each of 2,000
 * Travellers, beside their invite and its email, is more than Convex allows one call. Claiming an
 * invite sets `jobCardId` with `travellerId`, so this finds the same rows.
 */
export async function travellersInApp(ctx: QueryCtx | MutationCtx, jobCardId: Id<"jobCards">) {
  const rows = await ctx.db
    .query("customerJourneyEntitlements")
    .withIndex("by_jobCardId_and_revokedAt", (q) =>
      q.eq("jobCardId", jobCardId).eq("revokedAt", undefined)
    )
    .collect();
  return new Set(rows.map((row) => row.travellerId));
}

/** All of them: claiming allows one account per Traveller, and ending access must leave none. */
export async function activeTravellerEntitlements(ctx: MutationCtx, travellerId: Id<"travellers">) {
  return await activeAccess(ctx, travellerId).collect();
}

/** An invite's own access ends. An operator grant keeps its role and only lets go of the Traveller. */
async function endEntitlements(
  ctx: MutationCtx,
  entitlements: Doc<"customerJourneyEntitlements">[],
  now: number
) {
  await Promise.all(
    entitlements.map((entitlement) =>
      ctx.db.patch(
        "customerJourneyEntitlements",
        entitlement._id,
        entitlement.source === "trip_invite"
          ? { revokedAt: now, updatedAt: now }
          : { travellerId: undefined, updatedAt: now }
      )
    )
  );
  // The trip's places leave their passport too, and with them the link to the Traveller.
  await Promise.all(
    [...new Set(entitlements.map(({ authUserId }) => authUserId))].map((authUserId) =>
      ctx.scheduler.runAfter(0, internal.sacredBharatTripStamps.syncPersonStamps, { authUserId })
    )
  );
}

/** For a Traveller being deleted, so that the same person can join again on a new row. */
export async function endTravellerAppAccess(ctx: MutationCtx, travellerId: Id<"travellers">) {
  await endEntitlements(ctx, await activeTravellerEntitlements(ctx, travellerId), Date.now());
}

/** Ends the Traveller's unused invite; its link stops working. False when they had none. */
export async function endUnusedInvite(
  ctx: MutationCtx,
  travellerId: Id<"travellers">,
  endedByName: string,
  now: number
) {
  const invite = await latestInvite(ctx, travellerId);
  if (invite?.status !== "pending") {
    return false;
  }
  await ctx.db.patch("customerTripInvites", invite._id, {
    revokedAt: now,
    revokedByName: endedByName,
    status: "revoked",
    updatedAt: now,
  });
  return true;
}

/**
 * Call before saving a Traveller's email. The unused link may be in the mailbox of the address
 * they had, which was perhaps never theirs, so it ends when that address changes or is removed.
 */
export async function endInviteOnEmailChange(
  ctx: MutationCtx,
  access: PortalAccess,
  {
    job,
    nextEmail,
    traveller,
  }: {
    job: Doc<"jobCards">;
    nextEmail: string | undefined;
    traveller: Doc<"travellers">;
  }
) {
  const current = normalizeEmail(traveller.email);
  if (!current || nextEmail === undefined || normalizeEmail(nextEmail) === current) {
    return;
  }
  if (await endUnusedInvite(ctx, traveller._id, access.name, Date.now())) {
    await createActivity(ctx, access, {
      action: "customer_app_invite_revoked",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode}: a customer app invite ended because the traveller's email changed`,
    });
  }
}

/** The same for a number: a link sent to the phone they had ends when that number changes. */
export async function endInviteOnPhoneChange(
  ctx: MutationCtx,
  access: PortalAccess,
  {
    job,
    nextPhone,
    traveller,
  }: {
    job: Doc<"jobCards">;
    nextPhone: string | undefined;
    traveller: Pick<Doc<"travellers">, "_id" | "contactNo">;
  }
) {
  const [current, next] = [traveller.contactNo ?? "", nextPhone ?? ""].map(readPhoneNumber);
  const same = next.kind === "international" && current.kind === "international";
  if (nextPhone === undefined || (same && next.number === current.number)) {
    return;
  }
  const invite = await latestInvite(ctx, traveller._id);
  const message = invite
    ? await ctx.db
        .query("customerPhoneMessages")
        .withIndex("by_inviteId", (q) => q.eq("inviteId", invite._id))
        .first()
    : null;
  if (message && (await endUnusedInvite(ctx, traveller._id, access.name, Date.now()))) {
    await createActivity(ctx, access, {
      action: "customer_app_invite_revoked",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode}: a customer app invite ended because the traveller's phone number changed`,
    });
  }
}

/** Makes one Traveller's invite, ending their earlier unused one. The caller checked they may. */
export async function issueInvite(
  ctx: MutationCtx,
  input: {
    channel: Doc<"customerTripInvites">["channel"];
    clientSendId?: string;
    createdByName: string;
    createdByStaffId: Id<"staffUsers">;
    now: number;
    /** The hash of the token this invite answers to; a server-made token depends on the id. */
    tokenHashFor: (inviteId: Id<"customerTripInvites">) => Promise<string>;
    traveller: Doc<"travellers">;
  }
) {
  const { now, traveller } = input;
  await endUnusedInvite(ctx, traveller._id, input.createdByName, now);
  const expiresAt = now + TRIP_INVITE_TTL_MS;
  const inviteId = await ctx.db.insert("customerTripInvites", {
    channel: input.channel,
    clientSendId: input.clientSendId,
    createdAt: now,
    createdByName: input.createdByName,
    createdByStaffId: input.createdByStaffId,
    expiresAt,
    jobCardId: traveller.jobCardId,
    status: "pending",
    tokenHash: "",
    travellerId: traveller._id,
    updatedAt: now,
  });
  await ctx.db.patch("customerTripInvites", inviteId, {
    tokenHash: await input.tokenHashFor(inviteId),
  });
  return { expiresAt, inviteId };
}

function inviteStatus(invite: Doc<"customerTripInvites">, now: number) {
  if (invite.status === "pending" && invite.expiresAt <= now) {
    return "expired" as const;
  }
  return invite.status;
}

/**
 * Each Traveller on the Job Card with their invite and app-access state, for the invite panel,
 * and whether the caller may create invites.
 */
export const listForJobCard = query({
  args: { jobCardId: v.string(), referenceNow: v.number() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_TRAVELLERS);
    const { inScope, job } = await loadInviteJob(ctx, access, args.jobCardId);
    const [travellers, inApp, holds] = await Promise.all([
      ctx.db
        .query("travellers")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
        .take(2000),
      travellersInApp(ctx, job._id),
      openHolds(ctx, job._id),
    ]);
    const rows = await Promise.all(
      travellers
        .filter((row) => !row.cancellation && inScope(row))
        .map(async (traveller) => {
          const invite = await latestInvite(ctx, traveller._id);
          let appAccess: "none" | "invited" | "joined" = "none";
          if (inApp.has(traveller._id)) {
            appAccess = "joined";
          } else if (invite && inviteStatus(invite, args.referenceNow) === "pending") {
            appAccess = "invited";
          }
          return {
            appAccess,
            delivery: invite ? await inviteDelivery(ctx, invite) : null,
            fullName: traveller.fullName,
            invite: invite
              ? {
                  channel: invite.channel,
                  claimedAt: invite.claimedAt ?? null,
                  createdAt: invite.createdAt,
                  createdByName: invite.createdByName,
                  expiresAt: invite.expiresAt,
                  id: invite._id,
                  status: inviteStatus(invite, args.referenceNow),
                }
              : null,
            inviteBlockedReason: (await isTravellerHeld(ctx, holds, traveller))
              ? ("access_taken_away" as const)
              : inviteBlockedReason(traveller),
            isMinor: traveller.isMinor === true,
            travellerId: traveller._id,
          };
        })
    );
    return {
      canInvite: access.permissions.includes(PERMISSIONS.MANAGE_TRAVELLERS),
      rows: rows.sort((a, b) => a.fullName.localeCompare(b.fullName)),
    };
  },
  returns: v.object({ canInvite: v.boolean(), rows: v.array(inviteRowValidator) }),
});

/**
 * Creates single-use invites. Each item names an adult, not cancelled Traveller on this Job Card
 * and the SHA-256 hash of a fresh token. A new invite revokes that Traveller's earlier pending
 * one. Minors never get an invite: their guardians see them (ADR 0018).
 */
export const createInvites = mutation({
  args: {
    channel: channelValidator,
    invites: v.array(v.object({ tokenHash: v.string(), travellerId: v.id("travellers") })),
    jobCardId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    if (!access.staffId) {
      throw new ConvexError("FORBIDDEN");
    }
    // The batch size depends only on the arguments, so check it before reading the Job Card.
    if (args.invites.length === 0 || args.invites.length > TRIP_INVITE_BATCH_LIMIT) {
      throw new ConvexError(`Send between 1 and ${TRIP_INVITE_BATCH_LIMIT} invites at a time`);
    }
    const { inScope, job } = await loadInviteJob(ctx, access, args.jobCardId);
    const holds = await openHolds(ctx, job._id);
    const seen = new Set<string>();
    const now = Date.now();
    const created: {
      expiresAt: number;
      inviteId: Id<"customerTripInvites">;
      travellerId: Id<"travellers">;
    }[] = [];
    // The page shows each traveller's state by name. An error is logged, so it names nobody.
    const who = args.invites.length === 1 ? "This traveller" : "One traveller";
    for (const item of args.invites) {
      if (!TRIP_INVITE_HASH_PATTERN.test(item.tokenHash) || seen.has(item.travellerId)) {
        throw new ConvexError("Each invite needs its own traveller and token");
      }
      seen.add(item.travellerId);
      // biome-ignore lint/performance/noAwaitInLoops: each invite revokes the previous one in order
      const traveller = await ctx.db.get("travellers", item.travellerId);
      if (
        !traveller ||
        traveller.jobCardId !== job._id ||
        traveller.cancellation ||
        !inScope(traveller)
      ) {
        throw new ConvexError("Traveller not found on this Job Card");
      }
      const blocked = inviteBlockedReason(traveller);
      if (blocked === "minor") {
        throw new ConvexError(`${who} is a minor; invite their guardian instead`);
      }
      if (blocked === "age_not_recorded") {
        throw new ConvexError(
          "Record whether each traveller is an adult before inviting them to the app"
        );
      }
      if (await isTravellerHeld(ctx, holds, traveller)) {
        throw new ConvexError(`${who}'s access was taken away. Give it back before inviting them`);
      }
      const reused = await ctx.db
        .query("customerTripInvites")
        .withIndex("by_tokenHash", (q) => q.eq("tokenHash", item.tokenHash))
        .first();
      if (reused) {
        throw new ConvexError("Each invite needs its own traveller and token");
      }
      const { expiresAt, inviteId } = await issueInvite(ctx, {
        channel: args.channel,
        createdByName: access.name,
        createdByStaffId: access.staffId,
        now,
        tokenHashFor: () => Promise.resolve(item.tokenHash),
        traveller,
      });
      created.push({ expiresAt, inviteId, travellerId: traveller._id });
    }
    await createActivity(ctx, access, {
      action: "customer_app_invites_created",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode}: ${created.length} customer app invite${created.length === 1 ? "" : "s"} created`,
    });
    return created;
  },
  returns: v.array(
    v.object({
      expiresAt: v.number(),
      inviteId: v.id("customerTripInvites"),
      travellerId: v.id("travellers"),
    })
  ),
});

/** Revokes a pending invite. A claimed invite is ended with `revokeTravellerAccess` instead. */
export const revokeInvite = mutation({
  args: { inviteId: v.id("customerTripInvites") },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    const invite = await ctx.db.get("customerTripInvites", args.inviteId);
    if (!invite) {
      throw new ConvexError("Invite not found");
    }
    // Both are reads; the access check below still runs before the early return.
    const [{ inScope, job }, invited] = await Promise.all([
      loadInviteJob(ctx, access, invite.jobCardId),
      ctx.db.get("travellers", invite.travellerId),
    ]);
    if (!(invited && inScope(invited))) {
      throw new ConvexError("Invite not found");
    }
    if (invite.status !== "pending") {
      return null;
    }
    const now = Date.now();
    await ctx.db.patch("customerTripInvites", invite._id, {
      revokedAt: now,
      revokedByName: access.name,
      status: "revoked",
      updatedAt: now,
    });
    await createActivity(ctx, access, {
      action: "customer_app_invite_revoked",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode}: a customer app invite was revoked`,
    });
    return null;
  },
  returns: v.null(),
});

/**
 * Ends a Traveller's app access to this trip: revokes the entitlement their claimed invite made.
 * An operator grant the claim only linked to the Traveller keeps its own access (its website
 * view) and loses just the Traveller link. The account itself stays; other trips are untouched.
 */
export const revokeTravellerAccess = mutation({
  args: { travellerId: v.id("travellers") },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    const traveller = await ctx.db.get("travellers", args.travellerId);
    if (!traveller) {
      throw new ConvexError("Traveller not found");
    }
    // Both are reads; if the Job Card check throws, the mutation fails and nothing is written.
    const [{ inScope, job }, entitlements] = await Promise.all([
      loadInviteJob(ctx, access, traveller.jobCardId),
      activeTravellerEntitlements(ctx, traveller._id),
    ]);
    if (!inScope(traveller)) {
      throw new ConvexError("Traveller not found");
    }
    if (entitlements.length === 0) {
      return null;
    }
    const now = Date.now();
    await endEntitlements(ctx, entitlements, now);
    await createActivity(ctx, access, {
      action: "customer_app_access_revoked",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode}: customer app access ended for one traveller`,
    });
    return null;
  },
  returns: v.null(),
});
