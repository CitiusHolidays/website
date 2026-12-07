import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, internalQuery, mutation, query } from "../_generated/server";
import { connectionStateValidator, googleDriveConnectionState } from "./googleDriveConnection";
import { jobCardRecordGrant, PERMISSIONS, type PortalAccess, requireStaff } from "./lib";
import { parseDriveFolderId } from "./lib/driveFolderLink";
import { DRIVE_OCR_MIME_TYPES } from "./lib/googleDriveApi";
import { normalizeNamePart, passportFullName } from "./lib/passportNameExtraction";
import { suggestTravellerForPassportName } from "./lib/passportNameMatching";
import {
  PASSPORT_NAME_SCAN_BATCH_SIZE,
  PASSPORT_NAME_SCAN_FILE_CAP,
  scanFileFailureValidator,
  scanNameSourceValidator,
  scanNameWarningValidator,
  scanOcrStatusValidator,
  scanReviewStatusValidator,
  scanRunFailureValidator,
  scanRunStatusValidator,
} from "./passportNameScanValidators";
import { canScanPassportNamesInStaffWorkspace } from "./passportPolicy";
import { applyTravellerNames, TRAVELLER_NAME_MAX_LENGTH } from "./travellers";

/**
 * Passport Name Scan (ADR 0021): read names from a Google Drive folder of passport scans for one
 * Job Card, suggest the matching traveller, and apply only the names a staff member confirms.
 * Authority is the passport upload authority on that Job Card, checked on the server for every
 * call; nothing the browser sends is authority.
 */

const STALE_RUN_MS = 15 * 60 * 1000;
const MAX_ROWS_PER_RUN = 2000;
const MAX_TRAVELLERS_FOR_MATCH = 1000;
const MAX_APPLY_ITEMS = 100;
const RATE_LIMIT_PAUSE_MS = 30 * 1000;
const FILE_NAME_MAX_LENGTH = 200;
const ACTIVE_STATUSES = ["listing", "scanning"] as const;

const NOT_CONFIGURED = "Google Drive is not set up for the CRM yet. Ask an Admin.";
const NOT_CONNECTED =
  "The CRM Google account is not connected. Ask an Admin to connect it in Settings, Integrations.";
const NEEDS_RECONNECT =
  "The CRM Google account needs to be reconnected. Ask an Admin to reconnect it in Settings, Integrations.";

async function scanAuthority(
  ctx: QueryCtx | MutationCtx,
  access: PortalAccess,
  jobCardId: Id<"jobCards">
) {
  const job = await ctx.db.get("jobCards", jobCardId);
  if (!job) {
    throw new ConvexError("FORBIDDEN");
  }
  const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
  if (!canScanPassportNamesInStaffWorkspace(access, jobCardRecordGrant(access, job, linkedQuery))) {
    throw new ConvexError("FORBIDDEN");
  }
  return job;
}

/** The caller's passport upload authority on one Job Card, or FORBIDDEN. */
async function requireScanAccess(ctx: QueryCtx | MutationCtx, jobCardIdRaw: string) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_VISA);
  const jobCardId = ctx.db.normalizeId("jobCards", jobCardIdRaw);
  if (!jobCardId) {
    throw new ConvexError("FORBIDDEN");
  }
  const job = await scanAuthority(ctx, access, jobCardId);
  return { access, job };
}

async function activeRun(ctx: QueryCtx | MutationCtx, jobCardId: Id<"jobCards">) {
  for (const status of ACTIVE_STATUSES) {
    // biome-ignore lint/performance/noAwaitInLoops: two indexed lookups, one per active status.
    const run = await ctx.db
      .query("passportNameScanRuns")
      .withIndex("by_jobCardId_and_status", (q) =>
        q.eq("jobCardId", jobCardId).eq("status", status)
      )
      .first();
    if (run) {
      return run;
    }
  }
  return null;
}

export const getScanAvailability = query({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    await requireScanAccess(ctx, args.jobCardId);
    return { connection: await googleDriveConnectionState(ctx) };
  },
  returns: v.object({ connection: connectionStateValidator }),
});

export const startScan = mutation({
  args: { folder: v.string(), jobCardId: v.string() },
  handler: async (ctx, args) => {
    const { access, job } = await requireScanAccess(ctx, args.jobCardId);
    const folderId = parseDriveFolderId(args.folder);
    if (!folderId) {
      throw new ConvexError("Paste a Google Drive folder link or folder ID.");
    }
    const connection = await googleDriveConnectionState(ctx);
    if (connection === "not_configured") {
      throw new ConvexError(NOT_CONFIGURED);
    }
    if (connection === "not_connected") {
      throw new ConvexError(NOT_CONNECTED);
    }
    if (connection === "needs_reconnect") {
      throw new ConvexError(NEEDS_RECONNECT);
    }
    const now = Date.now();
    const running = await activeRun(ctx, job._id);
    if (running && now - running.updatedAt < STALE_RUN_MS) {
      if (running.folderId === folderId) {
        return { runId: running._id };
      }
      throw new ConvexError("A scan is already running for this Job Card. Wait for it to finish.");
    }
    if (running) {
      // A run that stopped reporting progress (its action died) no longer blocks the Job Card.
      await ctx.db.patch("passportNameScanRuns", running._id, {
        completedAt: now,
        failureCode: "unexpected_error",
        status: "failed",
        updatedAt: now,
      });
    }
    // Scanning the same folder again reuses its run, so its rows are updated, not duplicated.
    const existing = await ctx.db
      .query("passportNameScanRuns")
      .withIndex("by_jobCardId_and_folderId", (q) =>
        q.eq("jobCardId", job._id).eq("folderId", folderId)
      )
      .first();
    const { staffId } = access;
    if (!staffId) {
      throw new ConvexError("FORBIDDEN");
    }
    const started = {
      completedAt: undefined,
      failureCode: undefined,
      moreThanCap: false,
      startedAt: now,
      status: "listing" as const,
      updatedAt: now,
    };
    let runId: Id<"passportNameScanRuns">;
    if (existing) {
      runId = existing._id;
      await ctx.db.patch("passportNameScanRuns", runId, { ...started, createdBy: staffId });
    } else {
      runId = await ctx.db.insert("passportNameScanRuns", {
        ...started,
        cleanupFailures: 0,
        createdAt: now,
        createdBy: staffId,
        failedFiles: 0,
        folderId,
        jobCardId: job._id,
        namedFiles: 0,
        processedFiles: 0,
        totalFiles: 0,
      });
    }
    await ctx.scheduler.runAfter(0, internal.crm.passportNameScanActions.listFolder, { runId });
    return { runId };
  },
  returns: v.object({ runId: v.id("passportNameScanRuns") }),
});

const scanRunView = v.object({
  completedAt: v.optional(v.number()),
  failedFiles: v.number(),
  failureCode: v.optional(scanRunFailureValidator),
  id: v.id("passportNameScanRuns"),
  moreThanCap: v.boolean(),
  namedFiles: v.number(),
  processedFiles: v.number(),
  startedAt: v.number(),
  status: scanRunStatusValidator,
  totalFiles: v.number(),
});

const scanResultView = v.object({
  appliedTravellerId: v.optional(v.id("travellers")),
  driveFileName: v.string(),
  failureCode: v.optional(scanFileFailureValidator),
  givenNames: v.optional(v.string()),
  id: v.id("passportNameScanResults"),
  mrzChecksumValid: v.optional(v.boolean()),
  ocrStatus: scanOcrStatusValidator,
  possiblyTruncated: v.optional(v.boolean()),
  reviewStatus: scanReviewStatusValidator,
  source: v.optional(scanNameSourceValidator),
  suggestedTravellerId: v.optional(v.id("travellers")),
  surname: v.optional(v.string()),
  tempDocNotDeleted: v.optional(v.boolean()),
  warnings: v.array(scanNameWarningValidator),
});

/** The latest scan for a Job Card with its rows and the Job Card's travellers to match against. */
export const getLatestScan = query({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    const { job } = await requireScanAccess(ctx, args.jobCardId);
    const run = await ctx.db
      .query("passportNameScanRuns")
      .withIndex("by_jobCardId_and_startedAt", (q) => q.eq("jobCardId", job._id))
      .order("desc")
      .first();
    if (!run) {
      return null;
    }
    const [rows, travellers] = await Promise.all([
      ctx.db
        .query("passportNameScanResults")
        .withIndex("by_runId_and_driveFileId", (q) => q.eq("runId", run._id))
        .take(MAX_ROWS_PER_RUN),
      ctx.db
        .query("travellers")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
        .take(MAX_TRAVELLERS_FOR_MATCH),
    ]);
    return {
      results: rows
        .sort((left, right) => left.driveFileName.localeCompare(right.driveFileName))
        .map((row) => ({
          appliedTravellerId: row.appliedTravellerId,
          driveFileName: row.driveFileName,
          failureCode: row.failureCode,
          givenNames: row.givenNames,
          id: row._id,
          mrzChecksumValid: row.mrzChecksumValid,
          ocrStatus: row.ocrStatus,
          possiblyTruncated: row.possiblyTruncated,
          reviewStatus: row.reviewStatus,
          source: row.source,
          suggestedTravellerId: row.suggestedTravellerId,
          surname: row.surname,
          tempDocNotDeleted: row.tempDocNotDeleted,
          warnings: row.warnings,
        })),
      run: {
        completedAt: run.completedAt,
        failedFiles: run.failedFiles,
        failureCode: run.failureCode,
        id: run._id,
        moreThanCap: run.moreThanCap,
        namedFiles: run.namedFiles,
        processedFiles: run.processedFiles,
        startedAt: run.startedAt,
        status: run.status,
        totalFiles: run.totalFiles,
      },
      travellers: travellers.map((traveller) => ({
        fullName: traveller.fullName,
        id: traveller._id,
      })),
    };
  },
  returns: v.union(
    v.null(),
    v.object({
      results: v.array(scanResultView),
      run: scanRunView,
      travellers: v.array(v.object({ fullName: v.string(), id: v.id("travellers") })),
    })
  ),
});

const applyOutcomeValidator = v.object({
  outcome: v.union(v.literal("applied"), v.literal("already_applied"), v.literal("refused")),
  reason: v.optional(
    v.union(
      v.literal("name_required"),
      v.literal("name_too_long"),
      v.literal("not_in_scan"),
      v.literal("traveller_not_on_job_card")
    )
  ),
  resultId: v.string(),
});

/**
 * Applies the names a staff member confirmed. Every row is re-checked on the server: the row
 * must belong to this scan, the traveller must be on the scan's Job Card, and the caller must
 * hold passport upload and traveller edit authority there. Re-applying a row changes nothing.
 */
export const applyNames = mutation({
  args: {
    items: v.array(
      v.object({
        givenNames: v.string(),
        resultId: v.string(),
        surname: v.string(),
        travellerId: v.string(),
      })
    ),
    runId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    if (!access.permissions.includes(PERMISSIONS.MANAGE_VISA)) {
      throw new ConvexError("FORBIDDEN");
    }
    if (args.items.length > MAX_APPLY_ITEMS) {
      throw new ConvexError(`Apply at most ${MAX_APPLY_ITEMS} names at a time.`);
    }
    const runId = ctx.db.normalizeId("passportNameScanRuns", args.runId);
    const run = runId ? await ctx.db.get("passportNameScanRuns", runId) : null;
    if (!run) {
      throw new ConvexError("FORBIDDEN");
    }
    const outcomes: Array<{
      outcome: "already_applied" | "applied" | "refused";
      reason?: "name_required" | "name_too_long" | "not_in_scan" | "traveller_not_on_job_card";
      resultId: string;
    }> = [];
    for (const item of args.items) {
      // biome-ignore lint/performance/noAwaitInLoops: each row is authorized and written in order.
      outcomes.push(await applyOne(ctx, access, run, item));
    }
    return { outcomes };
  },
  returns: v.object({ outcomes: v.array(applyOutcomeValidator) }),
});

async function applyOne(
  ctx: MutationCtx,
  access: PortalAccess,
  run: Doc<"passportNameScanRuns">,
  item: { givenNames: string; resultId: string; surname: string; travellerId: string }
) {
  const refuse = (
    reason: "name_required" | "name_too_long" | "not_in_scan" | "traveller_not_on_job_card"
  ) => ({ outcome: "refused" as const, reason, resultId: item.resultId });
  // Authority on the scan's Job Card, re-checked for every row.
  const job = await scanAuthority(ctx, access, run.jobCardId);
  const resultId = ctx.db.normalizeId("passportNameScanResults", item.resultId);
  const result = resultId ? await ctx.db.get("passportNameScanResults", resultId) : null;
  if (!(result && result.runId === run._id)) {
    return refuse("not_in_scan");
  }
  if (result.reviewStatus === "applied") {
    return { outcome: "already_applied" as const, resultId: item.resultId };
  }
  const travellerId = ctx.db.normalizeId("travellers", item.travellerId);
  const traveller = travellerId ? await ctx.db.get("travellers", travellerId) : null;
  if (!(traveller && traveller.jobCardId === run.jobCardId)) {
    return refuse("traveller_not_on_job_card");
  }
  const givenNames = normalizeNamePart(item.givenNames);
  const surname = normalizeNamePart(item.surname);
  const fullName = passportFullName(givenNames, surname);
  if (!fullName) {
    return refuse("name_required");
  }
  if (fullName.length > TRAVELLER_NAME_MAX_LENGTH) {
    return refuse("name_too_long");
  }
  await applyTravellerNames(ctx, access, traveller, job, {
    fullName,
    givenName: givenNames,
    surname,
  });
  const now = Date.now();
  await ctx.db.patch("passportNameScanResults", result._id, {
    appliedAt: now,
    appliedBy: access.staffId,
    appliedTravellerId: traveller._id,
    givenNames,
    reviewStatus: "applied",
    surname,
    updatedAt: now,
  });
  return { outcome: "applied" as const, resultId: item.resultId };
}

export const dismissResult = mutation({
  args: { resultId: v.string() },
  handler: async (ctx, args) => {
    const resultId = ctx.db.normalizeId("passportNameScanResults", args.resultId);
    const result = resultId ? await ctx.db.get("passportNameScanResults", resultId) : null;
    if (!result) {
      throw new ConvexError("FORBIDDEN");
    }
    await requireScanAccess(ctx, result.jobCardId);
    if (result.reviewStatus === "pending") {
      await ctx.db.patch("passportNameScanResults", result._id, {
        reviewStatus: "dismissed",
        updatedAt: Date.now(),
      });
    }
    return null;
  },
  returns: v.null(),
});

// ---------------------------------------------------------------------------------------------
// Internal pipeline. Actions in `passportNameScanActions` call these; they carry no OCR text.

export const getRunForListing = internalQuery({
  args: { runId: v.id("passportNameScanRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get("passportNameScanRuns", args.runId);
    return run && run.status === "listing" ? { folderId: run.folderId } : null;
  },
  returns: v.union(v.null(), v.object({ folderId: v.string() })),
});

async function recount(ctx: MutationCtx, runId: Id<"passportNameScanRuns">) {
  const rows = await ctx.db
    .query("passportNameScanResults")
    .withIndex("by_runId_and_driveFileId", (q) => q.eq("runId", runId))
    .take(MAX_ROWS_PER_RUN);
  return {
    failedFiles: rows.filter((row) => row.ocrStatus === "failed").length,
    namedFiles: rows.filter((row) => row.ocrStatus === "done").length,
    processedFiles: rows.filter((row) => row.ocrStatus !== "queued").length,
    queued: rows.filter((row) => row.ocrStatus === "queued").length,
    totalFiles: rows.length,
  };
}

async function upsertListedFile(
  ctx: MutationCtx,
  run: Doc<"passportNameScanRuns">,
  file: { id: string; mimeType: string; name: string },
  now: number
) {
  const supported = DRIVE_OCR_MIME_TYPES.has(file.mimeType);
  const existing = await ctx.db
    .query("passportNameScanResults")
    .withIndex("by_runId_and_driveFileId", (q) => q.eq("runId", run._id).eq("driveFileId", file.id))
    .unique();
  const driveFileName = file.name.slice(0, FILE_NAME_MAX_LENGTH) || "Untitled file";
  if (!existing) {
    await ctx.db.insert("passportNameScanResults", {
      createdAt: now,
      driveFileId: file.id,
      driveFileName,
      driveMimeType: file.mimeType,
      failureCode: supported ? undefined : "unsupported_type",
      jobCardId: run.jobCardId,
      ocrStatus: supported ? "queued" : "failed",
      reviewStatus: "pending",
      runId: run._id,
      updatedAt: now,
      warnings: [],
    });
    return;
  }
  if (supported && existing.ocrStatus === "failed" && existing.reviewStatus === "pending") {
    await ctx.db.patch("passportNameScanResults", existing._id, {
      driveFileName,
      driveMimeType: file.mimeType,
      failureCode: undefined,
      ocrStatus: "queued",
      tempDocNotDeleted: undefined,
      updatedAt: now,
    });
  }
}

/**
 * Records a folder listing: a new row per new file, a retry for files that failed last time,
 * and nothing for files already read. Unsupported types are recorded as failed rows so staff see
 * them, not silently skipped.
 */
export const recordListing = internalMutation({
  args: {
    files: v.array(v.object({ id: v.string(), mimeType: v.string(), name: v.string() })),
    moreThanCap: v.boolean(),
    runId: v.id("passportNameScanRuns"),
  },
  handler: async (ctx, args) => {
    const run = await ctx.db.get("passportNameScanRuns", args.runId);
    if (!(run && run.status === "listing")) {
      return null;
    }
    const now = Date.now();
    // Drive file ids are unique within one listing, so each upsert touches its own row.
    await Promise.all(
      args.files
        .slice(0, PASSPORT_NAME_SCAN_FILE_CAP)
        .map((file) => upsertListedFile(ctx, run, file, now))
    );
    const counts = await recount(ctx, run._id);
    const { queued, ...totals } = counts;
    const done = queued === 0;
    await ctx.db.patch("passportNameScanRuns", run._id, {
      ...totals,
      completedAt: done ? now : undefined,
      moreThanCap: args.moreThanCap,
      status: done ? "completed" : "scanning",
      updatedAt: now,
    });
    if (!done) {
      await ctx.scheduler.runAfter(0, internal.crm.passportNameScanActions.processBatch, {
        runId: run._id,
      });
    }
    return null;
  },
  returns: v.null(),
});

export const failRun = internalMutation({
  args: { failureCode: scanRunFailureValidator, runId: v.id("passportNameScanRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get("passportNameScanRuns", args.runId);
    if (run && (run.status === "listing" || run.status === "scanning")) {
      const now = Date.now();
      await ctx.db.patch("passportNameScanRuns", run._id, {
        completedAt: now,
        failureCode: args.failureCode,
        status: "failed",
        updatedAt: now,
      });
    }
    return null;
  },
  returns: v.null(),
});

export const nextQueuedFiles = internalQuery({
  args: { runId: v.id("passportNameScanRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get("passportNameScanRuns", args.runId);
    if (!(run && run.status === "scanning")) {
      return null;
    }
    const rows = await ctx.db
      .query("passportNameScanResults")
      .withIndex("by_runId_and_ocrStatus", (q) => q.eq("runId", run._id).eq("ocrStatus", "queued"))
      .take(PASSPORT_NAME_SCAN_BATCH_SIZE);
    return rows.map((row) => ({
      driveFileId: row.driveFileId,
      mimeType: row.driveMimeType ?? "application/octet-stream",
      resultId: row._id,
    }));
  },
  returns: v.union(
    v.null(),
    v.array(
      v.object({
        driveFileId: v.string(),
        mimeType: v.string(),
        resultId: v.id("passportNameScanResults"),
      })
    )
  ),
});

export const fileOutcomeValidator = v.union(
  v.object({
    givenNames: v.string(),
    kind: v.literal("name"),
    mrzChecksumValid: v.boolean(),
    possiblyTruncated: v.boolean(),
    source: scanNameSourceValidator,
    surname: v.string(),
    tempDocNotDeleted: v.boolean(),
    warnings: v.array(scanNameWarningValidator),
  }),
  v.object({
    failureCode: scanFileFailureValidator,
    kind: v.literal("failure"),
    tempDocNotDeleted: v.boolean(),
  })
);

/** Records one file's names (or failure) and suggests a traveller; never sees OCR text. */
export const recordFileOutcome = internalMutation({
  args: { outcome: fileOutcomeValidator, resultId: v.id("passportNameScanResults") },
  handler: async (ctx, args) => {
    const result = await ctx.db.get("passportNameScanResults", args.resultId);
    if (!(result && result.ocrStatus === "queued")) {
      return null;
    }
    const run = await ctx.db.get("passportNameScanRuns", result.runId);
    if (!(run && run.status === "scanning")) {
      return null;
    }
    const now = Date.now();
    const { outcome } = args;
    if (outcome.kind === "name") {
      const travellers = await ctx.db
        .query("travellers")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", run.jobCardId))
        .take(MAX_TRAVELLERS_FOR_MATCH);
      const suggested = suggestTravellerForPassportName(
        outcome,
        travellers.map((traveller) => ({
          fullName: traveller.fullName,
          givenName: traveller.givenName,
          id: traveller._id,
          surname: traveller.surname,
        }))
      );
      await ctx.db.patch("passportNameScanResults", result._id, {
        failureCode: undefined,
        givenNames: outcome.givenNames,
        mrzChecksumValid: outcome.mrzChecksumValid,
        ocrStatus: "done",
        possiblyTruncated: outcome.possiblyTruncated,
        source: outcome.source,
        suggestedTravellerId: suggested ?? undefined,
        surname: outcome.surname,
        tempDocNotDeleted: outcome.tempDocNotDeleted || undefined,
        updatedAt: now,
        warnings: outcome.warnings,
      });
    } else {
      await ctx.db.patch("passportNameScanResults", result._id, {
        failureCode: outcome.failureCode,
        ocrStatus: "failed",
        tempDocNotDeleted: outcome.tempDocNotDeleted || undefined,
        updatedAt: now,
      });
    }
    await ctx.db.patch("passportNameScanRuns", run._id, {
      cleanupFailures: run.cleanupFailures + (outcome.tempDocNotDeleted ? 1 : 0),
      failedFiles: run.failedFiles + (outcome.kind === "failure" ? 1 : 0),
      namedFiles: run.namedFiles + (outcome.kind === "name" ? 1 : 0),
      processedFiles: run.processedFiles + 1,
      updatedAt: now,
    });
    return null;
  },
  returns: v.null(),
});

/** After a batch: schedule the next one, or finish the run when nothing is queued. */
export const continueOrFinish = internalMutation({
  args: { rateLimited: v.boolean(), runId: v.id("passportNameScanRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get("passportNameScanRuns", args.runId);
    if (!(run && run.status === "scanning")) {
      return null;
    }
    const next = await ctx.db
      .query("passportNameScanResults")
      .withIndex("by_runId_and_ocrStatus", (q) => q.eq("runId", run._id).eq("ocrStatus", "queued"))
      .first();
    const now = Date.now();
    if (next) {
      await ctx.db.patch("passportNameScanRuns", run._id, { updatedAt: now });
      await ctx.scheduler.runAfter(
        args.rateLimited ? RATE_LIMIT_PAUSE_MS : 0,
        internal.crm.passportNameScanActions.processBatch,
        { runId: run._id }
      );
    } else {
      await ctx.db.patch("passportNameScanRuns", run._id, {
        completedAt: now,
        status: "completed",
        updatedAt: now,
      });
    }
    return null;
  },
  returns: v.null(),
});
