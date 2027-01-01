import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { type MutationCtx, mutation, type QueryCtx, query } from "../_generated/server";
import { activeTravellerEntitlement } from "../customerTripInvites";
import {
  knownIds,
  loadOfficeReadableJobCard,
  loadScopedTravellers,
  loadWritableJobCard,
  MAX_ANNOUNCEMENT_LENGTH,
  requireClientId,
  requireIdListSize,
  requireRecorder,
  resolveScopedBatch,
} from "./fieldSync";
import { createActivity, PERMISSIONS, requireStaff } from "./lib";
import { insertWithE2eOwnership } from "./lib/e2eOwnership";
import { isTravelling } from "./lib/travellerCounting";
import { loadRowsByIdInBatches } from "./paginationPolicy";

/**
 * Operations write to travellers from the Job Card. The announcement goes in the same table, under
 * the same rules, as one a tour manager sends from Citius Connect: travellers read both in the
 * customer app, and it cannot be changed once sent. Nothing buzzes a phone.
 */

const audienceArgs = {
  jobCardId: v.string(),
  /** One Travel Batch; without it, the whole trip. */
  travelBatchId: v.optional(v.string()),
  /** Only these travellers. */
  travellerIds: v.optional(v.array(v.string())),
};

/** Announcements belong to people who work on the whole trip, while it is open in the app. */
async function requireWholeOpenTrip(ctx: QueryCtx | MutationCtx, rawJobCardId: string) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_OPERATIONS);
  const { jobCardId, scope } = await loadWritableJobCard(ctx, access, rawJobCardId);
  if (scope.kind !== "jobCard") {
    throw new ConvexError("FORBIDDEN");
  }
  return { access, jobCardId, scope };
}

async function resolveAudience(
  ctx: QueryCtx | MutationCtx,
  args: { jobCardId: string; travelBatchId?: string; travellerIds?: string[] }
) {
  const { access, jobCardId, scope } = await requireWholeOpenTrip(ctx, args.jobCardId);
  const travelBatchId = await resolveScopedBatch(ctx, args.travelBatchId, jobCardId, scope);
  const travelling = (await loadScopedTravellers(ctx, jobCardId, scope, travelBatchId)).filter(
    isTravelling
  );
  let recipients = travelling;
  if (args.travellerIds) {
    requireIdListSize(args.travellerIds);
    const chosen = knownIds(
      args.travellerIds,
      new Map(travelling.map((traveller) => [String(traveller._id), traveller._id]))
    );
    if (chosen.ignored > 0) {
      throw new ConvexError(
        "Someone you chose is no longer travelling. Choose the travellers again"
      );
    }
    const ids = new Set(chosen.ids);
    recipients = travelling.filter((traveller) => ids.has(traveller._id));
  }
  return {
    access,
    jobCardId,
    recipients,
    travelBatchId,
    wholeTrip: !(travelBatchId || args.travellerIds),
  };
}

/** Whose app shows a traveller's trip: their own, or for a child their guardians'. */
export function appReadersOf(traveller: Doc<"travellers">): Id<"travellers">[] {
  const readers = traveller.isMinor
    ? [traveller.firstGuardianTravellerId, traveller.secondGuardianTravellerId]
    : [traveller._id];
  return readers.filter((id) => id !== undefined);
}

/** Who has the trip in their app: the traveller signed in through an invite, or their guardian. */
async function openedTheApp(ctx: QueryCtx, travellers: readonly Doc<"travellers">[]) {
  const reached = await Promise.all(
    travellers.map(async (traveller) => {
      const entitlements = await Promise.all(
        appReadersOf(traveller).map((id) => activeTravellerEntitlement(ctx, id))
      );
      return entitlements.some(Boolean);
    })
  );
  return reached.filter(Boolean).length;
}

const personValidator = v.object({
  fullName: v.string(),
  travelBatchId: v.union(v.id("travelBatches"), v.null()),
  travellerId: v.id("travellers"),
});
const personOf = ({ _id, fullName, travelBatchId }: Doc<"travellers">) => ({
  fullName,
  travelBatchId: travelBatchId ?? null,
  travellerId: _id,
});
const byName = (left: { fullName: string }, right: { fullName: string }) =>
  left.fullName.localeCompare(right.fullName);

/** Everyone an announcement can be sent to by name: who dropped out is not among them. */
export const choices = query({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    const { jobCardId, scope } = await requireWholeOpenTrip(ctx, args.jobCardId);
    const travellers = await loadScopedTravellers(ctx, jobCardId, scope, undefined);
    return travellers.filter(isTravelling).map(personOf).sort(byName);
  },
  returns: v.array(personValidator),
});

/**
 * Who a sent announcement went to, for the readers of the Sent list. `gone` counts those whose
 * records were deleted since.
 */
export const sentTo = query({
  args: { announcementId: v.id("fieldAnnouncements") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get("fieldAnnouncements", args.announcementId);
    const job = row && (await loadOfficeReadableJobCard(ctx, String(row.jobCardId)));
    if (!(row?.source === "office" && job)) {
      throw new ConvexError("FORBIDDEN");
    }
    const found = await loadRowsByIdInBatches(
      ctx,
      "travellers",
      row.recipientTravellerIds,
      Math.max(1, row.recipientTravellerIds.length)
    );
    return {
      gone: row.recipientTravellerIds.length - found.length,
      people: found.map(personOf).sort(byName),
    };
  },
  returns: v.object({ gone: v.number(), people: v.array(personValidator) }),
});

/** For the confirm step: how many people this goes to, and how many of them can read it now. */
export const preview = query({
  args: audienceArgs,
  handler: async (ctx, args) => {
    const { recipients } = await resolveAudience(ctx, args);
    return {
      recipientCount: recipients.length,
      withAppCount: await openedTheApp(ctx, recipients),
    };
  },
  returns: v.object({ recipientCount: v.number(), withAppCount: v.number() }),
});

/**
 * Sends it. `expectedRecipientCount` is the number the sender confirmed: if people joined or left
 * since, nothing is sent. A repeat with the same `clientAnnouncementId` returns the first one.
 */
export const send = mutation({
  args: {
    ...audienceArgs,
    body: v.string(),
    clientAnnouncementId: v.string(),
    expectedRecipientCount: v.number(),
  },
  handler: async (ctx, args) => {
    const body = args.body.trim();
    if (!body || body.length > MAX_ANNOUNCEMENT_LENGTH) {
      throw new ConvexError("An announcement must be 1 to 4000 characters");
    }
    const clientAnnouncementId = requireClientId(args.clientAnnouncementId, "announcement");
    const { access, jobCardId, recipients, travelBatchId, wholeTrip } = await resolveAudience(
      ctx,
      args
    );
    const authorStaffId = requireRecorder(access);
    const existing = await ctx.db
      .query("fieldAnnouncements")
      .withIndex("by_authorStaffId_and_jobCardId_and_clientAnnouncementId", (q) =>
        q
          .eq("authorStaffId", authorStaffId)
          .eq("jobCardId", jobCardId)
          .eq("clientAnnouncementId", clientAnnouncementId)
      )
      .unique();
    if (existing) {
      if (existing.body !== body) {
        throw new ConvexError("An announcement's text cannot change after it is sent");
      }
      return { id: existing._id, recipientCount: existing.recipientTravellerIds.length };
    }
    if (recipients.length === 0) {
      throw new ConvexError("Nobody travelling is in this choice");
    }
    if (recipients.length !== args.expectedRecipientCount) {
      throw new ConvexError(
        `The list of travellers changed: this would now go to ${recipients.length}. Check it and send again`
      );
    }
    const now = Date.now();
    const id = await insertWithE2eOwnership(ctx, "fieldAnnouncements", {
      audience: wholeTrip ? "trip" : undefined,
      authorName: access.name,
      authorStaffId,
      body,
      clientAnnouncementId,
      createdAt: now,
      jobCardId,
      recipientTravellerIds: recipients.map((traveller) => traveller._id),
      seenByTravellerIds: [],
      sharedAt: now,
      source: "office",
      travelBatchId,
      updatedAt: now,
    });
    await createActivity(ctx, access, {
      action: "created",
      entityId: jobCardId,
      entityType: "jobCard",
      message: `Announcement sent to ${recipients.length} traveller${recipients.length === 1 ? "" : "s"}`,
    });
    return { id, recipientCount: recipients.length };
  },
  returns: v.object({ id: v.id("fieldAnnouncements"), recipientCount: v.number() }),
});
