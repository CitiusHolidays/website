import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, mutation, query } from "../_generated/server";
import { isVisaSettled } from "./figureLists";
import { googleDriveConnectionState } from "./googleDriveConnection";
import { hotelsOfTrip, withoutHotelTexts } from "./hotelTexts";
import { createActivity, PERMISSIONS, requireStaff } from "./lib";
import { isMadeHere, thisServer } from "./lib/driveServer";
import { hotelTextsAmong } from "./lib/hotelText";
import { travellerPassportCheck } from "./lib/passportCheckRules";
import { passportConflicts } from "./lib/passportDecision";
import { checkPassportName } from "./lib/passportNameExtraction";
import { portalFileRateLimitedError } from "./lib/portalFileDownloadLimit";
import { tripEndLookup } from "./lib/retentionTrips";
import { writtenRoom } from "./lib/roomText";
import { isTravelling, type TripCountKey } from "./lib/travellerCounting";
import { requirePassportTraveller } from "./passport";
import { passportDetailsOf, readPassportPayload } from "./passportDetailsWrite";
import { classifyPassportExpiryUrgency } from "./passportExpiry";
import { TEMP_DOC_STALE_MS } from "./passportNameScans";
import { consumePortalFileDownloadWindow } from "./rateLimitMaintenance";
import { guardianIdsOf } from "./travellerGuardians";
import { loadCompleteCounts } from "./tripCounts";
import { DISMISSED_KEPT_MS } from "./tripPassportCleanup";
import {
  departureValidator,
  failureWords,
  openedPassportValidator,
  reasonWords,
  settleResultValidator,
  settleTargetValidator,
  TAKEN_BACK_WORDS,
  tripFileValidator,
  tripProgressValidator,
  waitingPassportValidator,
} from "./tripPassportContracts";
import { takeFileOffTrip } from "./tripPassportErase";
import { ensureFolder } from "./tripPassportFolders";
import {
  finishDrop,
  moveFile,
  NO_COUNTS,
  NO_READING,
  requireFileWork,
  requireSwitchedOn,
  requireTripRead,
  requireTripWork,
  tripCounts,
  tripPassportsOn,
  wakeLanes,
} from "./tripPassportState";
import { TRIP_PASSPORT_DROP_LIMIT, tripFolderStatusValidator } from "./tripPassportTables";
import { applyPassport, type UndoResult, undoPassport } from "./tripPassportWrites";

/**
 * What the screens call for a trip's passports (ADR 0023). Uploading, settling and undoing need the
 * authority that uploads passports today; seeing the list needs the one that reads them. Names are
 * the only passport data any query returns; the other fields come from `openWaiting` alone, which
 * leaves an access record.
 */

const WAITING_SHOWN = 100;
const TRIPS_AT_ONCE = 50;
const DEPARTURE_LIMIT = 1500;
const MAX_BATCHES = 200;
const STALE_REVISION = "This passport changed while you were looking at it. Open it again.";

type File = Doc<"tripPassportFiles">;

/** Starts a drop, or answers with the one this browser started already. */
export const startDrop = mutation({
  args: {
    /** Made once by the browser for this drop, and sent again with a repeat. */
    clientDropId: v.string(),
    fileCount: v.number(),
    jobCardId: v.string(),
    /** The travel batch the travellers are in, for a trip with several. */
    travelBatchId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { job, staffId } = await requireTripWork(ctx, args.jobCardId);
    await requireSwitchedOn(ctx);
    if (!(args.fileCount >= 1 && args.fileCount <= TRIP_PASSPORT_DROP_LIMIT)) {
      throw new ConvexError(`Drop up to ${TRIP_PASSPORT_DROP_LIMIT} files at a time.`);
    }
    const started = await ctx.db
      .query("tripPassportDrops")
      .withIndex("by_createdBy_and_clientDropId", (q) =>
        q.eq("createdBy", staffId).eq("clientDropId", args.clientDropId)
      )
      .first();
    if (started) {
      if (started.jobCardId !== job._id) {
        throw new ConvexError("FORBIDDEN");
      }
      return { dropId: started._id };
    }
    const travelBatchId = args.travelBatchId
      ? ctx.db.normalizeId("travelBatches", args.travelBatchId)
      : null;
    const batch = travelBatchId ? await ctx.db.get("travelBatches", travelBatchId) : null;
    if (args.travelBatchId && batch?.jobCardId !== job._id) {
      throw new ConvexError("Travel Batch must belong to the selected Job Card");
    }
    const now = Date.now();
    await ensureFolder(ctx, job._id);
    return {
      dropId: await ctx.db.insert("tripPassportDrops", {
        arrived: 0,
        clientDropId: args.clientDropId,
        counts: NO_COUNTS,
        createdAt: now,
        createdBy: staffId,
        expected: Math.floor(args.fileCount),
        jobCardId: job._id,
        lastActivityAt: now,
        travelBatchId: batch?._id,
      }),
    };
  },
  returns: v.object({ dropId: v.id("tripPassportDrops") }),
});

/** The browser has sent every file it could. The bell rings once the last one is settled. */
export const endDrop = mutation({
  args: { dropId: v.string() },
  handler: async (ctx, args) => {
    const dropId = ctx.db.normalizeId("tripPassportDrops", args.dropId);
    const drop = dropId ? await ctx.db.get("tripPassportDrops", dropId) : null;
    const { staffId } = await requireTripWork(ctx, drop?.jobCardId ?? "");
    if (!drop || drop.createdBy !== staffId) {
      throw new ConvexError("FORBIDDEN");
    }
    if (!drop.sealedAt) {
      const sealedAt = Date.now();
      await ctx.db.patch("tripPassportDrops", drop._id, { sealedAt });
      await finishDrop(ctx, { ...drop, sealedAt });
    }
    return null;
  },
  returns: v.null(),
});

async function namesOf(ctx: QueryCtx, ids: readonly Id<"travellers">[]) {
  const travellers = await Promise.all(ids.map((id) => ctx.db.get("travellers", id)));
  return travellers.flatMap((row) => (row ? [{ fullName: row.fullName, id: row._id }] : []));
}

async function droppedByName(ctx: QueryCtx, file: File) {
  const staff = file.actorStaffId ? await ctx.db.get("staffUsers", file.actorStaffId) : null;
  return staff?.name ?? "";
}

/** Every file of a trip, newest first, each with where it stands. */
export const listFiles = query({
  args: {
    /** One drop's files, for the drop being watched. */
    dropId: v.optional(v.string()),
    jobCardId: v.string(),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const { job } = await requireTripRead(ctx, args.jobCardId);
    const dropId = args.dropId ? ctx.db.normalizeId("tripPassportDrops", args.dropId) : null;
    const drop = dropId ? await ctx.db.get("tripPassportDrops", dropId) : null;
    if (args.dropId && drop?.jobCardId !== job._id) {
      throw new ConvexError("FORBIDDEN");
    }
    const source = ctx.db.query("tripPassportFiles");
    const page = await (drop
      ? source.withIndex("by_dropId", (q) => q.eq("dropId", drop._id))
      : source.withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
    )
      .order("desc")
      .paginate(args.paginationOpts);
    return {
      ...page,
      page: await Promise.all(
        page.page.map(async (file) => ({
          addedAt: file.createdAt,
          canTakeBack:
            file.status === "dismissed" &&
            Boolean(file.storageId || (file.actorStaffId && file.inDrive)),
          dropId: file.dropId,
          droppedByName: await droppedByName(ctx, file),
          failure:
            file.status === "failed" && file.failureCode
              ? { code: file.failureCode, words: failureWords(file.failureCode) }
              : null,
          id: file._id,
          isAutomatic: file.status === "done" && !file.settledBy,
          mimeType: file.mimeType,
          outcome: file.outcome ?? null,
          revision: file.revision,
          size: file.size,
          status: file.status,
          traveller: file.travellerId
            ? ((await namesOf(ctx, [file.travellerId]))[0] ?? null)
            : null,
        }))
      ),
    };
  },
  returns: paginationResultValidator(tripFileValidator),
});

/** The passports of a trip that need a person, oldest first, with why. The picture: `getPicture`. */
export const listWaiting = query({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    const { job } = await requireTripRead(ctx, args.jobCardId);
    const rows = await ctx.db
      .query("tripPassportFiles")
      .withIndex("by_jobCardId_and_status", (q) =>
        q.eq("jobCardId", job._id).eq("status", "waiting")
      )
      .take(WAITING_SHOWN + 1);
    return {
      hasMore: rows.length > WAITING_SHOWN,
      passports: await Promise.all(
        rows.slice(0, WAITING_SHOWN).map(async (file) => {
          const code = file.reason ?? "undone";
          const words = file.reason ? reasonWords(code, file.reasonFields) : TAKEN_BACK_WORDS;
          return {
            addedAt: file.createdAt,
            candidates: await namesOf(ctx, file.candidateTravellerIds ?? []),
            givenNames: file.givenNames ?? "",
            id: file._id,
            mimeType: file.mimeType,
            reason: { code, words },
            revision: file.revision,
            surname: file.surname ?? "",
          };
        })
      ),
    };
  },
  returns: v.object({ hasMore: v.boolean(), passports: v.array(waitingPassportValidator) }),
});

/** The result of an undo that happened; one that could not is an error the person reads. */
function undone(result: UndoResult) {
  if (result === "changed_since") {
    throw new ConvexError(
      "Somebody changed this traveller's passport details since. Correct them on the traveller instead."
    );
  }
  if (result === "left_trip") {
    throw new ConvexError(
      "The person who has this passport is on another trip now. Correct it on that trip instead."
    );
  }
  if (result === "copy_gone") {
    throw new ConvexError(
      "The picture was deleted after this was marked as not a passport. Upload the file again."
    );
  }
  if (result === "nothing_to_undo") {
    throw new ConvexError("There is nothing to undo for this passport.");
  }
  return result;
}

const SETTLEABLE = new Set<File["status"]>(["failed", "waiting"]);

/** Opens one waiting or failed passport: the fields read. Leaves an access record. */
export const openWaiting = mutation({
  args: { fileId: v.string() },
  handler: async (ctx, args) => {
    const { access, file, job } = await requireFileWork(ctx, args.fileId);
    const limit = await consumePortalFileDownloadWindow(ctx, access.authUserId ?? "");
    if (!limit.allowed) {
      throw portalFileRateLimitedError(limit.retryAfterSeconds);
    }
    if (!SETTLEABLE.has(file.status)) {
      throw new ConvexError(STALE_REVISION);
    }
    const [fields, candidates, batches] = await Promise.all([
      file.detailsCiphertext ? readPassportPayload(file.detailsCiphertext) : {},
      namesOf(ctx, file.candidateTravellerIds ?? []),
      ctx.db
        .query("travelBatches")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
        .take(MAX_BATCHES),
    ]);
    await createActivity(ctx, access, {
      action: "passport_details_opened",
      entityId: job._id,
      entityType: "passport",
      message: "Passport details opened",
      metadata: { operation: "settle", sourceType: "trip_passport" },
    });
    const waitsFor = file.reason ? reasonWords(file.reason, file.reasonFields) : TAKEN_BACK_WORDS;
    return {
      candidates,
      differingFields: file.reasonFields ?? [],
      fields: fields ?? {},
      givenNames: file.givenNames ?? "",
      id: file._id,
      reason:
        file.failureCode && file.status === "failed" ? failureWords(file.failureCode) : waitsFor,
      revision: file.revision,
      surname: file.surname ?? "",
      travelBatches: batches.map((batch) => ({
        id: batch._id,
        label: batch.batchReference || batch.batchCode || "Travel batch",
      })),
      warnings: file.detailsWarnings ?? [],
    };
  },
  returns: openedPassportValidator,
});

async function settleTarget(
  ctx: MutationCtx,
  job: Doc<"jobCards">,
  target: { kind: "existing"; travellerId: string } | { kind: "new"; travelBatchId?: string }
) {
  if (target.kind === "existing") {
    const id = ctx.db.normalizeId("travellers", target.travellerId);
    const traveller = id ? await ctx.db.get("travellers", id) : null;
    if (traveller?.jobCardId !== job._id) {
      throw new ConvexError("Choose a traveller of this trip.");
    }
    return { kind: "complete" as const, traveller };
  }
  const id = target.travelBatchId
    ? ctx.db.normalizeId("travelBatches", target.travelBatchId)
    : null;
  const [batch, batches] = await Promise.all([
    id ? ctx.db.get("travelBatches", id) : null,
    ctx.db
      .query("travelBatches")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
      .take(2),
  ]);
  if (target.travelBatchId ? batch?.jobCardId !== job._id : batches.length > 1) {
    throw new ConvexError("Choose the travel batch this traveller is in.");
  }
  return { kind: "create" as const, travelBatch: batch ?? batches[0] ?? null };
}

/** The write behind `tripPassportActions.settlePassport`. */
export const settle = internalMutation({
  args: {
    encryptedPayload: v.string(),
    fileId: v.string(),
    givenNames: v.string(),
    mergedPayload: v.optional(v.string()),
    replaceDiffering: v.optional(v.boolean()),
    revision: v.number(),
    surname: v.string(),
    target: settleTargetValidator,
  },
  handler: async (ctx, args) => {
    const { access, file, job, staffId } = await requireFileWork(ctx, args.fileId);
    if (!(SETTLEABLE.has(file.status) && file.revision === args.revision)) {
      throw new ConvexError(STALE_REVISION);
    }
    const names = checkPassportName(args.givenNames, args.surname);
    if (!names.ok) {
      throw new ConvexError("Enter the name as letters, the way the passport prints it.");
    }
    const target = await settleTarget(ctx, job, args.target);
    const fields = (await readPassportPayload(args.encryptedPayload)) ?? {};
    if (target.kind === "complete" && !args.replaceDiffering) {
      const existing = await passportDetailsOf(ctx, target.traveller._id);
      const stored = existing && (await readPassportPayload(existing.encryptedPayload));
      const differs = stored ? passportConflicts(stored, fields) : [];
      if (differs.length > 0) {
        return { differs, status: "needs_answer" as const };
      }
    }
    const result = await applyPassport(ctx, {
      access,
      decidedBy: staffId,
      details: { ciphertext: args.encryptedPayload, fields },
      file,
      job,
      mergedPayload: args.mergedPayload,
      names,
      target,
    });
    if (result.kind === "needsMerge") {
      return { mergeWith: result.storedPayload };
    }
    if (result.kind === "unreadable") {
      throw new ConvexError("The details saved for this traveller cannot be opened.");
    }
    await wakeLanes(ctx);
    const { notCheckedBecause, travellerId } = result;
    const saved = await ctx.db.get("tripPassportFiles", file._id);
    return {
      notCheckedBecause,
      revision: saved?.revision ?? file.revision,
      status: "saved" as const,
      travellerId,
    };
  },
  returns: v.union(v.object({ mergeWith: v.string() }), settleResultValidator),
});

/**
 * This file is not a passport. Its reading, the CRM's copy and the file the CRM put into Drive go together
 * a few minutes later, so that a wrong click can be undone. Until then no answer holds what was read. A traveller who had it loses the
 * passport and stays on the trip (owner, 31 December 2026).
 */
export const markNotPassport = mutation({
  args: {
    fileId: v.string(),
    /** The revision `listFiles`, `listWaiting` or `openWaiting` returned with what they looked at. */
    revision: v.number(),
  },
  handler: async (ctx, args) => {
    const { access, file: asked, job, staffId } = await requireFileWork(ctx, args.fileId);
    if (asked.status === "dismissed") {
      return { revision: asked.revision };
    }
    if (asked.revision !== args.revision) {
      throw new ConvexError(STALE_REVISION);
    }
    if (asked.status === "done") {
      undone(await undoPassport(ctx, { access, file: asked, job, keepTraveller: true }));
    }
    const file = (await ctx.db.get("tripPassportFiles", asked._id)) ?? asked;
    if (!SETTLEABLE.has(file.status)) {
      throw new ConvexError(STALE_REVISION);
    }
    await moveFile(ctx, file, {
      dueAt: undefined,
      failureCode: undefined,
      settledBy: staffId,
      status: "dismissed",
    });
    const dismissed = await ctx.db.get("tripPassportFiles", file._id);
    if (dismissed) {
      await ctx.scheduler.runAfter(
        DISMISSED_KEPT_MS,
        internal.crm.tripPassportCleanup.clearDismissed,
        { fileId: dismissed._id, revision: dismissed.revision }
      );
    }
    return { revision: dismissed?.revision ?? file.revision };
  },
  /** `revision`: the file's own now, which `undo` asks for. */
  returns: v.object({ revision: v.number() }),
});

const MORE_COPIES = 50;

/**
 * This passport is not for this trip. The CRM's copy, the file it put into Drive and everything read
 * from it go at once, for good. A traveller made from it goes too, unless staff worked on them; one
 * staff had listed is as before. A file somebody put into the folder themselves stays in Drive.
 */
export const notForThisTrip = mutation({
  args: {
    fileId: v.string(),
    /** The revision `listFiles`, `listWaiting` or `openWaiting` returned with what they looked at. */
    revision: v.number(),
  },
  handler: async (ctx, args) => {
    const { access, file: asked, job, staffId } = await requireFileWork(ctx, args.fileId);
    if (asked.revision !== args.revision) {
      throw new ConvexError(STALE_REVISION);
    }
    const { travellerId, undo: applied } = asked;
    if (travellerId && !applied && asked.outcome !== "same_passport") {
      throw new ConvexError(
        "This passport was uploaded to the traveller. Delete it on the traveller instead."
      );
    }
    let travellerKept = false;
    if (travellerId && applied) {
      // More pictures of the same passport are no reason to keep the traveller.
      const more = await ctx.db
        .query("tripPassportFiles")
        .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
        .take(MORE_COPIES);
      for (const file of more) {
        if (file.outcome === "same_passport") {
          // biome-ignore lint/performance/noAwaitInLoops: each removal moves the same counts.
          await takeFileOffTrip(ctx, file, staffId);
        }
      }
      const result = undone(
        await undoPassport(ctx, {
          access,
          evenIfChanged: true,
          file: asked,
          job,
          keepTraveller: false,
        })
      );
      travellerKept = result === "kept_traveller";
    }
    const file = await ctx.db.get("tripPassportFiles", asked._id);
    if (file) {
      await takeFileOffTrip(ctx, file, staffId);
    }
    await createActivity(ctx, access, {
      action: "passport_not_for_trip",
      entityId: job._id,
      entityType: "passport",
      message: `A passport was taken off ${job.jobCode}: it is not for this trip`,
      metadata: { source: "trip_passport", travellerKept },
    });
    await ctx.scheduler.runAfter(0, internal.crm.tripPassportActions.cleanDrive, {});
    return { travellerKept };
  },
  /** `travellerKept`: made from this passport, but staff worked on them, so they stay without it. */
  returns: v.object({ travellerKept: v.boolean() }),
});

/** Takes back what a passport did, automatic or not. The passport then waits for a person. */
export const undo = mutation({
  args: {
    fileId: v.string(),
    /** The revision `listFiles`, `listWaiting` or `openWaiting` returned with what they looked at. */
    revision: v.number(),
  },
  handler: async (ctx, args) => {
    const { access, file, job } = await requireFileWork(ctx, args.fileId);
    if (file.revision !== args.revision) {
      throw new ConvexError(STALE_REVISION);
    }
    const result = undone(await undoPassport(ctx, { access, file, job, keepTraveller: false }));
    return { travellerKept: result === "kept_traveller" };
  },
  /** `travellerKept`: they stay on the list, without the passport, because more hangs on them. */
  returns: v.object({ travellerKept: v.boolean() }),
});

/** Reads a failed or waiting file again, on the caller's authority from here on. */
export const tryAgain = mutation({
  args: { fileId: v.string() },
  handler: async (ctx, args) => {
    const { file, staffId } = await requireFileWork(ctx, args.fileId);
    await requireSwitchedOn(ctx);
    if (!SETTLEABLE.has(file.status)) {
      throw new ConvexError(STALE_REVISION);
    }
    let status: File["status"] = "reading";
    if (!file.storageId) {
      status = "fetching";
    } else if (!file.inDrive) {
      status = "saving";
    }
    if (status === "fetching" && !file.inDrive) {
      throw new ConvexError(failureWords("copy_missing"));
    }
    await moveFile(ctx, file, {
      ...NO_READING,
      // A file put into the folder in Drive stays nobody's; one that was dropped is now theirs.
      actorStaffId: file.actorStaffId ? staffId : undefined,
      attempts: 0,
      dueAt: Date.now(),
      failureCode: undefined,
      status,
    });
    await wakeLanes(ctx);
    return null;
  },
  returns: v.null(),
});

/** The CRM's own picture of a traveller, for reading it while they check it. Leaves a record. */
export const openForReading = internalMutation({
  args: { travellerId: v.string() },
  handler: async (ctx, args) => {
    const { access, details, traveller } = await requirePassportTraveller(
      ctx,
      args.travellerId,
      PERMISSIONS.MANAGE_VISA
    );
    if (!details?.storageId) {
      return null;
    }
    await createActivity(ctx, access, {
      action: "passport_details_opened",
      entityId: traveller._id,
      entityType: "passport",
      message: "Passport details read from the picture",
      metadata: { operation: "read", sourceType: "passport" },
    });
    return { mimeType: details.mimeType ?? "image/jpeg", storageId: details.storageId };
  },
  returns: v.union(v.null(), v.object({ mimeType: v.string(), storageId: v.id("_storage") })),
});

/** Records the temporary OCR Doc of such a reading, so that cleanup can find it. */
export const recordCheckTempDoc = internalMutation({
  args: { accountEmail: v.string(), driveFileId: v.string(), generation: v.number() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const tempDocId = await ctx.db.insert("passportNameScanTempDocs", {
      ...args,
      attempts: 0,
      createdAt: now,
      exhausted: false,
      nextAttemptAt: now + TEMP_DOC_STALE_MS,
      server: thisServer(),
    });
    return { current: true, tempDocId };
  },
  returns: v.object({ current: v.boolean(), tempDocId: v.id("passportNameScanTempDocs") }),
});

/** Which copy a picture comes from, for a caller who may see it. Leaves an access record. */
export const openPicture = internalMutation({
  args: {
    of: v.union(
      v.object({ fileId: v.string(), kind: v.literal("file") }),
      v.object({ kind: v.literal("traveller"), travellerId: v.string() })
    ),
    /** The small picture of the wall, which the access record names as such. */
    small: v.optional(v.boolean()),
  },
  handler: async (ctx, { of, small }) => {
    const message = small ? "Small passport picture shown" : "Passport picture opened";
    if (of.kind === "traveller") {
      const { access, details, traveller } = await requirePassportTraveller(
        ctx,
        of.travellerId,
        PERMISSIONS.VIEW_VISA
      );
      if (details?.storageId || details?.driveFileId) {
        await createActivity(ctx, access, {
          action: "viewed",
          entityId: traveller._id,
          entityType: "passport",
          message,
          metadata: { operation: "preview", sourceType: "passport" },
        });
      }
      return {
        driveFileId: details?.driveFileId,
        mimeType: details?.mimeType ?? "",
        storageId: details?.storageId,
      };
    }
    const fileId = ctx.db.normalizeId("tripPassportFiles", of.fileId);
    const file = fileId ? await ctx.db.get("tripPassportFiles", fileId) : null;
    const { access, job } = await requireTripRead(ctx, file?.jobCardId ?? "");
    const details = file?.travellerId ? await passportDetailsOf(ctx, file.travellerId) : null;
    await createActivity(ctx, access, {
      action: "viewed",
      entityId: job._id,
      entityType: "passport",
      message,
      metadata: { operation: "preview", sourceType: "trip_passport" },
    });
    return {
      driveFileId: file?.inDrive ? file.driveFileId : undefined,
      mimeType: file?.mimeType ?? "",
      // Once a traveller has it, the CRM's copy is theirs.
      storageId: file?.undo?.tookCopy ? details?.storageId : file?.storageId,
    };
  },
  returns: v.object({
    driveFileId: v.optional(v.string()),
    mimeType: v.string(),
    storageId: v.optional(v.id("_storage")),
  }),
});

function progressOf(jobCardId: Id<"jobCards">, trip: Doc<"tripPassportTrips"> | null) {
  const { completed, created, dismissed, failed, processing, same, waiting } =
    trip?.counts ?? NO_COUNTS;
  const settled = completed + created + same + waiting + dismissed;
  return {
    alreadyThere: same,
    completed,
    dropped: settled + failed + processing,
    failed,
    jobCardId,
    made: created,
    notPassports: dismissed,
    processing,
    read: settled,
    waiting,
  };
}

const missingValidator = v.object({
  /** The numbers of this trip are not made yet: the others are 0 and mean nothing. */
  counting: v.boolean(),
  passports: v.number(),
  /** Passports typed or imported without a picture of them. */
  pictures: v.number(),
  rooms: v.number(),
  tourManager: v.boolean(),
  travellers: v.number(),
  visas: v.number(),
});

/** What is missing, from the numbers saved per departing group (`crm/tripCounts`): the same as the to-do list's. */
async function missingFor(ctx: QueryCtx, job: Doc<"jobCards">) {
  const [counts, hotels] = await Promise.all([
    loadCompleteCounts(ctx, job._id),
    hotelsOfTrip(ctx, job._id),
  ]);
  const saved = await withoutHotelTexts(ctx, job._id, counts, hotels);
  const groups = saved ?? [];
  const sum = (key: TripCountKey) => groups.reduce((total, group) => total + group[key], 0);
  const travellers = sum("active");
  return {
    counting: saved === null,
    passports: travellers - sum("passportsAdded"),
    pictures: sum("passportsWithoutPicture"),
    rooms: travellers - sum("withRoom"),
    tourManager: !job.tourManagerName,
    travellers,
    visas: sum("visasNeeded") - sum("visasDone"),
  };
}

/** The numbers of one trip: its files, its folder and what is missing for departure. */
export const getProgress = query({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    const { job } = await requireTripRead(ctx, args.jobCardId);
    const [trip, folder, missing, isOn] = await Promise.all([
      tripCounts(ctx, job._id),
      ctx.db
        .query("tripPassportFolders")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
        .order("desc")
        .collect()
        .then((rows) => rows.find(isMadeHere) ?? null),
      missingFor(ctx, job),
      tripPassportsOn(ctx),
    ]);
    return {
      ...progressOf(job._id, trip),
      filesInside: folder?.filesInside ?? 0,
      folder: folder?.status ?? null,
      isOn,
      missing,
    };
  },
  returns: tripProgressValidator.extend({
    /** Files in a folder inside the trip's folder: not read until somebody moves them up. */
    filesInside: v.number(),
    /** `waiting` while Drive has yet to make it; null when the trip has none. */
    folder: v.union(tripFolderStatusValidator, v.null()),
    isOn: v.boolean(),
    missing: missingValidator,
  }),
});

/** Whether passports can be dropped at all: the switch, and the CRM's Google Drive. */
export const getAvailability = query({
  args: {},
  handler: async (ctx) => {
    await requireStaff(ctx, PERMISSIONS.VIEW_VISA);
    const [connection, isOn] = await Promise.all([
      googleDriveConnectionState(ctx),
      tripPassportsOn(ctx),
    ]);
    return { isConnected: connection === "connected", isOn };
  },
  returns: v.object({ isConnected: v.boolean(), isOn: v.boolean() }),
});

/** The same numbers for up to 50 trips at once; trips the caller may not see are left out. */
export const listProgress = query({
  args: { jobCardIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    if (args.jobCardIds.length > TRIPS_AT_ONCE) {
      throw new ConvexError(`Ask for up to ${TRIPS_AT_ONCE} trips at a time.`);
    }
    await requireStaff(ctx, PERMISSIONS.VIEW_VISA);
    const trips = await Promise.all(
      [...new Set(args.jobCardIds)].map(async (jobCardId) => {
        const seen = await requireTripRead(ctx, jobCardId).catch(() => null);
        if (!seen) {
          return null;
        }
        const [trip, missing] = await Promise.all([
          tripCounts(ctx, seen.job._id),
          missingFor(ctx, seen.job),
        ]);
        return { ...progressOf(seen.job._id, trip), missing };
      })
    );
    return trips.filter((trip) => trip !== null);
  },
  returns: v.array(tripProgressValidator.extend({ missing: missingValidator })),
});

/** Everything still to do before one trip leaves, counted from its travellers. */
export const getDeparture = query({
  args: {
    jobCardId: v.string(),
    /** The day it is, YYYY-MM-DD, from the browser. */
    today: v.string(),
  },
  handler: async (ctx, args) => {
    const { job } = await requireTripRead(ctx, args.jobCardId);
    const [rows, tripEnd, hotels] = await Promise.all([
      ctx.db
        .query("travellers")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
        .take(DEPARTURE_LIMIT + 1),
      tripEndLookup(ctx).forJobCard(job._id),
      hotelsOfTrip(ctx, job._id),
    ]);
    const going = rows.slice(0, DEPARTURE_LIMIT).filter(isTravelling);
    const isHotelText = hotelTextsAmong(going, hotels);
    const count = (is: (traveller: Doc<"travellers">) => boolean) => going.filter(is).length;
    const urgency = (traveller: Doc<"travellers">) =>
      classifyPassportExpiryUrgency({
        expiryDate: traveller.passportExpiryDate,
        referenceDate: args.today,
        travelDate: tripEnd,
      });
    // A number without a picture: nothing to compare it with yet.
    const isTyped = (traveller: Doc<"travellers">) =>
      traveller.passportPictureMissing === true && travellerPassportCheck(traveller) === "pending";
    const minors = going.filter(({ isMinor }) => isMinor === true);
    return {
      confirmedPax: job.confirmedPax,
      isPartial: rows.length > DEPARTURE_LIMIT,
      minorsWithoutConsent: minors.filter(({ parentalConsent }) => !parentalConsent).length,
      minorsWithoutGuardian: minors.filter((minor) => guardianIdsOf(minor).length === 0).length,
      notRecorded: count(({ notRecordedFields }) => Boolean(notRecordedFields?.length)),
      passportsExpired: count((traveller) => urgency(traveller) === "expired"),
      passportsExpiringSoon: count((traveller) => urgency(traveller) === "critical"),
      passportsMissing: count((traveller) => travellerPassportCheck(traveller) === "none"),
      passportsNotChecked: count(
        (traveller) =>
          !(["none", "verified"].includes(travellerPassportCheck(traveller)) || isTyped(traveller))
      ),
      passportsWithoutPicture: count(isTyped),
      roomsMissing: count((traveller) => writtenRoom(traveller) === null || isHotelText(traveller)),
      tourManagerMissing: !job.tourManagerName,
      travellers: going.length,
      travellersOverConfirmed: Math.max(0, going.length - job.confirmedPax),
      visasMissing: count(
        ({ visaRequired, visaStatus }) => visaRequired && !isVisaSettled(visaStatus)
      ),
    };
  },
  returns: departureValidator,
});
