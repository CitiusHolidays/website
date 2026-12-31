import { ConvexError, v } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, internalQuery, query } from "../_generated/server";
import {
  invalidateDocumentPreviewSource,
  scheduleDocumentPreviewPreparation,
} from "./documentPreviewLifecycle";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import { jobCardRecordGrant, PERMISSIONS, requireStaff } from "./lib";
import { insertWithE2eOwnership } from "./lib/e2eOwnership";
import { passportMetadataResultValidator } from "./operationsReturnContracts";
import {
  passportDetailsOf,
  patchPassportTraveller,
  planPassportWrite,
  savePassportDetails,
} from "./passportDetailsWrite";
import { normalizePassportExpiryDate } from "./passportExpiry";
import { canReadPassportInStaffWorkspace } from "./passportPolicy";
import { forgetScannedDetails } from "./passportScanRowDetails";
import { forgetKeptOf } from "./personalHashKept";
import { syncTravellerCounts } from "./tripCounts";
import { copyUploadToTrip, forgetTripPassports } from "./tripPassportErase";

/** The traveller, its Job Card and its passport details, once the caller may read them. */
export async function requirePassportTraveller(
  ctx: QueryCtx | MutationCtx,
  travellerIdRaw: string,
  permission: string
) {
  const access = await requireStaff(ctx, permission);
  const travellerId = ctx.db.normalizeId("travellers", travellerIdRaw);
  const traveller = travellerId ? await ctx.db.get("travellers", travellerId) : null;
  const job = traveller ? await ctx.db.get("jobCards", traveller.jobCardId) : null;
  if (!(traveller && job)) {
    throw new ConvexError("FORBIDDEN");
  }
  const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
  const grant = jobCardRecordGrant(access, job, linkedQuery);
  if (!canReadPassportInStaffWorkspace(access, grant)) {
    throw new ConvexError("FORBIDDEN");
  }
  return { access, details: await passportDetailsOf(ctx, traveller._id), grant, traveller };
}

export async function loadPassportMetadata(ctx: QueryCtx | MutationCtx, travellerIdRaw: string) {
  const { details: row } = await requirePassportTraveller(
    ctx,
    travellerIdRaw,
    PERMISSIONS.VIEW_VISA
  );
  if (!row) {
    return null;
  }
  return {
    createdAt: new Date(row.createdAt).toISOString(),
    expiryDate: row.expiryDate ?? "",
    fileName: row.fileName,
    id: row._id,
    lastFour: row.lastFour ?? "",
    mimeType: row.mimeType,
    status: row.status ?? "Received",
    storageId: row.storageId,
    travellerId: row.travellerId,
  };
}

export const getPassportMetadata = query({
  args: {
    travellerId: v.string(),
  },
  handler: async (ctx, args) => await loadPassportMetadata(ctx, args.travellerId),
  returns: passportMetadataResultValidator,
});

/**
 * Stores an uploaded scan and the details typed beside it. When staff typed only some of the stored
 * details, nothing is written and the stored payload comes back for the action to merge.
 */
export const savePassportMetadata = internalMutation({
  args: {
    createdBy: v.string(),
    encryptedPayload: v.string(),
    expiryDate: v.optional(v.string()),
    fileName: v.string(),
    lastFour: v.optional(v.string()),
    /** The typed details merged with the stored ones, once an earlier call asked for that. */
    mergedPayload: v.optional(v.string()),
    mimeType: v.string(),
    passportNumberHash: v.optional(v.string()),
    storageId: v.id("_storage"),
    travellerId: v.string(),
  },
  handler: async (ctx, args) => {
    const { details: existing, traveller } = await requirePassportTraveller(
      ctx,
      args.travellerId,
      PERMISSIONS.MANAGE_VISA
    );
    if (existing?.storageId === args.storageId) {
      // Sent twice: the first one saved it.
      return { displacedStorageId: null };
    }
    const typed = {
      encryptedPayload: args.encryptedPayload,
      expiryDate: normalizePassportExpiryDate(args.expiryDate),
      lastFour: args.lastFour,
      passportNumberHash: args.passportNumberHash,
    };
    // The file is new, so no earlier check protects the stored details from what staff type now.
    const plan = await planPassportWrite({
      existing,
      incoming: typed,
      mergedPayload: args.mergedPayload,
      verified: false,
    });
    if (plan.kind === "needsMerge") {
      return { mergeWith: plan.storedPayload };
    }
    const displacedStorageId = existing?.storageId ?? null;
    await invalidateDocumentPreviewSource(ctx, "passport", String(traveller._id));
    await savePassportDetails(ctx, {
      createdBy: args.createdBy,
      // Typed details replace stored ones that cannot be opened: nothing can be merged with those.
      details: plan.kind === "unreadable" ? typed : plan.details,
      existing,
      file: { fileName: args.fileName, mimeType: args.mimeType, storageId: args.storageId },
      now: Date.now(),
      travellerId: traveller._id,
      // Still true of the details that stay.
      warnings: plan.kind === "unreadable" ? undefined : plan.warnings,
    });
    await scheduleDocumentPreviewPreparation(ctx, "passport", String(traveller._id));
    await copyUploadToTrip(ctx, traveller, args.mimeType);

    return { displacedStorageId };
  },
  returns: v.union(
    v.object({ displacedStorageId: v.union(v.id("_storage"), v.null()) }),
    v.object({ mergeWith: v.string() })
  ),
});

export const deletePassportMetadata = internalMutation({
  args: {
    travellerId: v.string(),
  },
  handler: async (ctx, args) => {
    const { details: existing, traveller } = await requirePassportTraveller(
      ctx,
      args.travellerId,
      PERMISSIONS.MANAGE_VISA
    );
    if (existing) {
      await invalidateDocumentPreviewSource(ctx, "passport", String(traveller._id));
      await ctx.db.delete("passportDetails", existing._id);
      await forgetKeptOf(ctx, [existing._id]);
      await forgetScannedDetails(ctx, { guestLeaves: false, passports: [existing], traveller });
      await forgetTripPassports(ctx, { passports: [existing], traveller });
    }
    await patchPassportTraveller(ctx, traveller._id, {
      hasPassportScan: false,
      passportCheckStatus: undefined,
      passportDetailsOnly: undefined,
      passportExpiryDate: undefined,
      passportPictureMissing: undefined,
      passportStatus: "Pending",
      updatedAt: Date.now(),
    });
    return existing?.storageId ?? null;
  },
  returns: v.union(v.id("_storage"), v.null()),
});

export const listPassportDetailsForBackfill = internalQuery({
  args: {
    cursor: v.union(v.string(), v.null()),
    limit: v.number(),
  },
  handler: async (ctx, args) => {
    const numItems = Math.min(Math.max(Math.floor(args.limit), 1), 100);
    const page = await ctx.db
      .query("passportDetails")
      .order("asc")
      .paginate({ cursor: args.cursor, numItems });
    return {
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      page: page.page.flatMap((row) =>
        !row.expiryDate && row.encryptedPayload
          ? [
              {
                encryptedPayload: row.encryptedPayload,
                id: row._id,
              },
            ]
          : []
      ),
      scanned: page.page.length,
    };
  },
  returns: v.object({
    continueCursor: v.string(),
    isDone: v.boolean(),
    page: v.array(v.object({ encryptedPayload: v.string(), id: v.id("passportDetails") })),
    scanned: v.number(),
  }),
});

export const backfillPassportExpiryDate = internalMutation({
  args: {
    expiryDate: v.optional(v.string()),
    passportId: v.id("passportDetails"),
  },
  handler: async (ctx, args) => {
    const passport = await ctx.db.get("passportDetails", args.passportId);
    const expiryDate = normalizePassportExpiryDate(args.expiryDate);
    await ctx.db.patch("passportDetails", args.passportId, {
      expiryDate,
      updatedAt: Date.now(),
    });
    if (passport) {
      await ctx.db.patch("travellers", passport.travellerId, { passportExpiryDate: expiryDate });
      await syncTravellerCounts(ctx, passport.travellerId);
      await scheduleCrmMetricSync(ctx, "travellers", String(passport.travellerId));
    }
    return null;
  },
  returns: v.null(),
});

export const logViewActivity = internalMutation({
  args: {
    authUserId: v.string(),
    travellerId: v.string(),
    userName: v.string(),
  },
  handler: async (ctx, args) => {
    const travellerIdNormalized = ctx.db.normalizeId("travellers", args.travellerId);
    if (!travellerIdNormalized) {
      return null;
    }
    const traveller = await ctx.db.get("travellers", travellerIdNormalized);
    if (!traveller) {
      return null;
    }

    await insertWithE2eOwnership(
      ctx,
      "activityLogs",
      {
        action: "viewed",
        actorId: args.authUserId,
        actorName: args.userName,
        createdAt: Date.now(),
        entityId: args.travellerId,
        entityType: "passport",
        message: `Passport scanned document of ${traveller.fullName} viewed by ${args.userName}`,
      },
      { authUserId: args.authUserId }
    );
    return null;
  },
  returns: v.null(),
});
