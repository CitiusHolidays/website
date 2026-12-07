import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, internalQuery, mutation, query } from "../_generated/server";
import { connectionStateValidator, googleDriveConnectionState } from "./googleDriveConnection";
import { jobCardRecordGrant, PERMISSIONS, type PortalAccess, requireStaff } from "./lib";
import { parseDriveFolderId } from "./lib/driveFolderLink";
import { DRIVE_OCR_MIME_TYPES, MAX_OCR_SOURCE_BYTES } from "./lib/googleDriveApi";
import { normalizeNamePart, passportFullName } from "./lib/passportNameExtraction";
import { suggestTravellerForPassportName } from "./lib/passportNameMatching";
import { redactedFileLabel } from "./lib/passportScanFileLabel";
import {
  PASSPORT_NAME_SCAN_BATCH_SIZE,
  PASSPORT_NAME_SCAN_FILE_CAP,
  PASSPORT_NAME_SCAN_FILE_LABEL_MAX,
  PASSPORT_NAME_SCAN_STALL_MS,
  scanFileFailureValidator,
  scanNameSourceValidator,
  scanNameWarningValidator,
  scanOcrStatusValidator,
  scanReviewStatusValidator,
  scanRunFailureValidator,
  scanRunStatusValidator,
} from "./passportNameScanValidators";
import {
  canRebindPassportScanFolder,
  canScanPassportNamesInStaffWorkspace,
} from "./passportPolicy";
import { applyTravellerNames, TRAVELLER_NAME_MAX_LENGTH } from "./travellers";

/**
 * Passport Name Scan (ADR 0021): read names from a Google Drive folder of passport scans for one
 * Job Card, suggest the matching traveller, and apply only the names a staff member confirms.
 * Authority is the passport upload authority on that Job Card, checked on the server for every
 * call; nothing the browser sends is authority.
 *
 * A folder is bound to one Job Card at its first successful listing, and a Job Card to one
 * folder. Every scheduled step carries the run's `attempt`; a step from an older attempt does
 * nothing, so a restarted scan never races the stalled one it replaced.
 */

const MAX_TRAVELLERS_FOR_MATCH = 1000;
/** The most names one apply call takes; the portal sends smaller batches. */
export const MAX_APPLY_ITEMS = 100;
const RATE_LIMIT_PAUSE_MS = 30 * 1000;
const ACTIVE_STATUSES = ["listing", "scanning"] as const;

const NOT_CONFIGURED = "Google Drive is not set up for the CRM yet. Ask an Admin.";
const NOT_CONNECTED =
  "The CRM Google account is not connected. Ask an Admin to connect it in Settings, Integrations.";
const NEEDS_RECONNECT =
  "The CRM Google account needs to be reconnected. Ask an Admin to reconnect it in Settings, Integrations.";
const DISCONNECTING =
  "The CRM Google account is being disconnected. Ask an Admin to finish or reconnect it in Settings, Integrations.";
const FOLDER_BOUND_ELSEWHERE =
  "This Drive folder is already linked to another Job Card. Use the folder that holds this Job Card's passports.";
const REBIND_REFUSED =
  "This Job Card already reads passports from a different Drive folder. Only an Admin or Operations Head can switch it.";
const BINDING_LOST =
  "This scan's Drive folder is no longer linked to this Job Card. Scan the Job Card's folder again.";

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
  const grant = jobCardRecordGrant(access, job, linkedQuery);
  if (!canScanPassportNamesInStaffWorkspace(access, grant)) {
    throw new ConvexError("FORBIDDEN");
  }
  return { canRebind: canRebindPassportScanFolder(access, grant), job };
}

/** The caller's passport upload authority on one Job Card, or FORBIDDEN. */
async function requireScanAccess(ctx: QueryCtx | MutationCtx, jobCardIdRaw: string) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_VISA);
  const jobCardId = ctx.db.normalizeId("jobCards", jobCardIdRaw);
  if (!jobCardId) {
    throw new ConvexError("FORBIDDEN");
  }
  return { access, ...(await scanAuthority(ctx, access, jobCardId)) };
}

async function bindingForFolder(ctx: QueryCtx | MutationCtx, folderId: string) {
  return await ctx.db
    .query("passportNameScanFolderBindings")
    .withIndex("by_folderId", (q) => q.eq("folderId", folderId))
    .first();
}

async function bindingForJobCard(ctx: QueryCtx | MutationCtx, jobCardId: Id<"jobCards">) {
  return await ctx.db
    .query("passportNameScanFolderBindings")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .first();
}

/** Whether the folder is (still) the one bound to the Job Card. */
async function folderBoundTo(
  ctx: QueryCtx | MutationCtx,
  folderId: string,
  jobCardId: Id<"jobCards">
) {
  return (await bindingForFolder(ctx, folderId))?.jobCardId === jobCardId;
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

/** An active run whose background work has stopped reporting progress. */
export function isStalled(run: Doc<"passportNameScanRuns">, now: number) {
  return (
    (run.status === "listing" || run.status === "scanning") &&
    now - run.heartbeatAt > PASSPORT_NAME_SCAN_STALL_MS
  );
}

export const getScanAvailability = query({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    const { canRebind, job } = await requireScanAccess(ctx, args.jobCardId);
    const binding = await bindingForJobCard(ctx, job._id);
    return {
      boundFolderId: binding?.folderId ?? null,
      canRebind,
      connection: await googleDriveConnectionState(ctx),
    };
  },
  returns: v.object({
    boundFolderId: v.union(v.string(), v.null()),
    canRebind: v.boolean(),
    connection: connectionStateValidator,
  }),
});

function connectionRefusal(connection: Awaited<ReturnType<typeof googleDriveConnectionState>>) {
  switch (connection) {
    case "not_configured":
      return NOT_CONFIGURED;
    case "not_connected":
      return NOT_CONNECTED;
    case "needs_reconnect":
      return NEEDS_RECONNECT;
    case "revoke_pending":
      return DISCONNECTING;
    default:
      return null;
  }
}

/** Starts (or restarts) a scan of one folder for one Job Card, after every authority check. */
async function beginScan(
  ctx: MutationCtx,
  input: { access: PortalAccess; canRebind: boolean; folderId: string; job: Doc<"jobCards"> }
) {
  const { access, canRebind, folderId, job } = input;
  const refusal = connectionRefusal(await googleDriveConnectionState(ctx));
  if (refusal) {
    throw new ConvexError(refusal);
  }
  const folderBinding = await bindingForFolder(ctx, folderId);
  if (folderBinding && folderBinding.jobCardId !== job._id) {
    throw new ConvexError(FOLDER_BOUND_ELSEWHERE);
  }
  const jobBinding = await bindingForJobCard(ctx, job._id);
  const rebind = Boolean(jobBinding && jobBinding.folderId !== folderId);
  if (rebind && !canRebind) {
    throw new ConvexError(REBIND_REFUSED);
  }
  const { staffId } = access;
  if (!staffId) {
    throw new ConvexError("FORBIDDEN");
  }
  const now = Date.now();
  const running = await activeRun(ctx, job._id);
  if (running && !isStalled(running, now)) {
    if (running.folderId === folderId) {
      return running._id;
    }
    throw new ConvexError("A scan is already running for this Job Card. Wait for it to finish.");
  }
  if (running && running.folderId !== folderId) {
    // A stalled run of another folder no longer blocks the Job Card; its late work is ignored.
    await ctx.db.patch("passportNameScanRuns", running._id, {
      attempt: running.attempt + 1,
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
  const started = {
    completedAt: undefined,
    createdBy: staffId,
    failureCode: undefined,
    heartbeatAt: now,
    rebindAllowed: rebind || undefined,
    startedAt: now,
    status: "listing" as const,
    updatedAt: now,
  };
  let runId: Id<"passportNameScanRuns">;
  let attempt = 1;
  if (existing) {
    runId = existing._id;
    attempt = existing.attempt + 1;
    await ctx.db.patch("passportNameScanRuns", runId, { ...started, attempt });
  } else {
    runId = await ctx.db.insert("passportNameScanRuns", {
      ...started,
      attempt,
      cleanupPending: 0,
      createdAt: now,
      failedFiles: 0,
      folderId,
      jobCardId: job._id,
      moreThanCap: false,
      namedFiles: 0,
      omittedFiles: 0,
      processedFiles: 0,
      totalFiles: 0,
    });
  }
  await ctx.scheduler.runAfter(0, internal.crm.passportNameScanActions.listFolder, {
    attempt,
    runId,
  });
  return runId;
}

export const startScan = mutation({
  args: { folder: v.string(), jobCardId: v.string() },
  handler: async (ctx, args) => {
    const { access, canRebind, job } = await requireScanAccess(ctx, args.jobCardId);
    const folderId = parseDriveFolderId(args.folder);
    if (!folderId) {
      throw new ConvexError("Paste a Google Drive folder link or folder ID.");
    }
    return { runId: await beginScan(ctx, { access, canRebind, folderId, job }) };
  },
  returns: v.object({ runId: v.id("passportNameScanRuns") }),
});

/** Restarts a scan whose background work stopped reporting progress. */
export const restartScan = mutation({
  args: { runId: v.string() },
  handler: async (ctx, args) => {
    const runId = ctx.db.normalizeId("passportNameScanRuns", args.runId);
    const run = runId ? await ctx.db.get("passportNameScanRuns", runId) : null;
    if (!run) {
      throw new ConvexError("FORBIDDEN");
    }
    const { access, canRebind, job } = await requireScanAccess(ctx, run.jobCardId);
    if (!isStalled(run, Date.now())) {
      throw new ConvexError("This scan is not stalled.");
    }
    return {
      runId: await beginScan(ctx, { access, canRebind, folderId: run.folderId, job }),
    };
  },
  returns: v.object({ runId: v.id("passportNameScanRuns") }),
});

const scanRunView = v.object({
  cleanupPending: v.number(),
  completedAt: v.optional(v.number()),
  failedFiles: v.number(),
  failureCode: v.optional(scanRunFailureValidator),
  id: v.id("passportNameScanRuns"),
  moreThanCap: v.boolean(),
  namedFiles: v.number(),
  omittedFiles: v.number(),
  processedFiles: v.number(),
  stalled: v.boolean(),
  startedAt: v.number(),
  status: scanRunStatusValidator,
  totalFiles: v.number(),
});

const scanResultView = v.object({
  appliedTravellerId: v.optional(v.id("travellers")),
  failureCode: v.optional(scanFileFailureValidator),
  fileLabel: v.string(),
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

async function runRows(ctx: QueryCtx | MutationCtx, runId: Id<"passportNameScanRuns">) {
  // Writes keep a run at or under the cap, so this reads every row.
  return await ctx.db
    .query("passportNameScanResults")
    .withIndex("by_runId_and_driveFileId", (q) => q.eq("runId", runId))
    .take(PASSPORT_NAME_SCAN_FILE_CAP);
}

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
      runRows(ctx, run._id),
      ctx.db
        .query("travellers")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
        .take(MAX_TRAVELLERS_FOR_MATCH),
    ]);
    return {
      results: rows
        .filter((row) => !row.removedFromFolder)
        .sort((left, right) => left.fileLabel.localeCompare(right.fileLabel))
        .map((row) => ({
          appliedTravellerId: row.appliedTravellerId,
          failureCode: row.failureCode,
          fileLabel: row.fileLabel,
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
        cleanupPending: run.cleanupPending,
        completedAt: run.completedAt,
        failedFiles: run.failedFiles,
        failureCode: run.failureCode,
        id: run._id,
        moreThanCap: run.moreThanCap,
        namedFiles: run.namedFiles,
        omittedFiles: run.omittedFiles,
        processedFiles: run.processedFiles,
        stalled: isStalled(run, Date.now()),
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

const refusalReasonValidator = v.union(
  v.literal("duplicate_traveller"),
  v.literal("name_required"),
  v.literal("name_too_long"),
  v.literal("not_in_scan"),
  v.literal("not_pending"),
  v.literal("traveller_already_named"),
  v.literal("traveller_not_on_job_card"),
  v.literal("would_clear_name")
);

type RefusalReason =
  | "duplicate_traveller"
  | "name_required"
  | "name_too_long"
  | "not_in_scan"
  | "not_pending"
  | "traveller_already_named"
  | "traveller_not_on_job_card"
  | "would_clear_name";

interface ApplyOutcome {
  outcome: "already_applied" | "applied" | "refused";
  reason?: RefusalReason;
  resultId: string;
}

interface ApplyItem {
  confirmClear?: boolean;
  givenNames: string;
  reconfirm?: boolean;
  resultId: string;
  surname: string;
  travellerId: string;
}

const applyOutcomeValidator = v.object({
  outcome: v.union(v.literal("applied"), v.literal("already_applied"), v.literal("refused")),
  reason: v.optional(refusalReasonValidator),
  resultId: v.string(),
});

/** Travellers named by more than one row of one request: all those rows are refused. */
function duplicateTravellers(items: ApplyItem[]) {
  const counts = new Map<string, number>();
  for (const item of items) {
    counts.set(item.travellerId, (counts.get(item.travellerId) ?? 0) + 1);
  }
  return new Set([...counts].filter(([, count]) => count > 1).map(([travellerId]) => travellerId));
}

/**
 * Applies the names a staff member confirmed. Every row is re-checked on the server: the row must
 * belong to this scan, be read and still pending review, and name a traveller on the scan's Job
 * Card that no other row of the request names. A traveller already named by another applied row,
 * or a name that would clear a stored given name or surname, needs the row's explicit
 * confirmation. The caller must hold passport upload and traveller edit authority there.
 * Re-applying the same row with the same names changes nothing.
 */
export const applyNames = mutation({
  args: {
    items: v.array(
      v.object({
        confirmClear: v.optional(v.boolean()),
        givenNames: v.string(),
        reconfirm: v.optional(v.boolean()),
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
    const { job } = await scanAuthority(ctx, access, run.jobCardId);
    if (!(await folderBoundTo(ctx, run.folderId, run.jobCardId))) {
      throw new ConvexError(BINDING_LOST);
    }
    const duplicates = duplicateTravellers(args.items);
    const outcomes: ApplyOutcome[] = [];
    for (const item of args.items) {
      if (duplicates.has(item.travellerId)) {
        outcomes.push({
          outcome: "refused",
          reason: "duplicate_traveller",
          resultId: item.resultId,
        });
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: each row is authorized and written in order.
      outcomes.push(await applyOne(ctx, { access, item, job, run }));
    }
    return { outcomes };
  },
  returns: v.object({ outcomes: v.array(applyOutcomeValidator) }),
});

function namesMatch(row: Doc<"passportNameScanResults">, givenNames: string, surname: string) {
  return row.givenNames === givenNames && row.surname === surname;
}

/** A stored name part the new name would leave empty. */
function clearsStoredName(traveller: Doc<"travellers">, givenNames: string, surname: string) {
  return (
    (Boolean(traveller.givenName?.trim()) && !givenNames) ||
    (Boolean(traveller.surname?.trim()) && !surname)
  );
}

async function namedByAnotherRow(
  ctx: MutationCtx,
  result: Doc<"passportNameScanResults">,
  travellerId: Id<"travellers">
) {
  const applied = await ctx.db
    .query("passportNameScanResults")
    .withIndex("by_jobCardId_and_appliedTravellerId", (q) =>
      q.eq("jobCardId", result.jobCardId).eq("appliedTravellerId", travellerId)
    )
    .take(2);
  return applied.some((row) => row._id !== result._id);
}

async function applyOne(
  ctx: MutationCtx,
  input: {
    access: PortalAccess;
    item: ApplyItem;
    job: Doc<"jobCards">;
    run: Doc<"passportNameScanRuns">;
  }
): Promise<ApplyOutcome> {
  const { access, item, job, run } = input;
  const refuse = (reason: RefusalReason): ApplyOutcome => ({
    outcome: "refused",
    reason,
    resultId: item.resultId,
  });
  const resultId = ctx.db.normalizeId("passportNameScanResults", item.resultId);
  const result = resultId ? await ctx.db.get("passportNameScanResults", resultId) : null;
  if (!(result && result.runId === run._id && !result.removedFromFolder)) {
    return refuse("not_in_scan");
  }
  const travellerId = ctx.db.normalizeId("travellers", item.travellerId);
  const traveller = travellerId ? await ctx.db.get("travellers", travellerId) : null;
  if (!(traveller && traveller.jobCardId === run.jobCardId)) {
    return refuse("traveller_not_on_job_card");
  }
  const givenNames = normalizeNamePart(item.givenNames);
  const surname = normalizeNamePart(item.surname);
  if (result.reviewStatus === "applied") {
    const replay =
      result.appliedTravellerId === traveller._id && namesMatch(result, givenNames, surname);
    return replay ? { outcome: "already_applied", resultId: item.resultId } : refuse("not_pending");
  }
  if (!(result.ocrStatus === "done" && result.reviewStatus === "pending")) {
    return refuse("not_pending");
  }
  const fullName = passportFullName(givenNames, surname);
  if (!fullName) {
    return refuse("name_required");
  }
  if (fullName.length > TRAVELLER_NAME_MAX_LENGTH) {
    return refuse("name_too_long");
  }
  if (!item.reconfirm && (await namedByAnotherRow(ctx, result, traveller._id))) {
    return refuse("traveller_already_named");
  }
  if (!item.confirmClear && clearsStoredName(traveller, givenNames, surname)) {
    return refuse("would_clear_name");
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
  return { outcome: "applied", resultId: item.resultId };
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

const attemptArgs = { attempt: v.number(), runId: v.id("passportNameScanRuns") };

/** The run, only while it is in `status` and still on `attempt`. */
async function currentRun(
  ctx: QueryCtx | MutationCtx,
  args: { attempt: number; runId: Id<"passportNameScanRuns"> },
  status: "listing" | "scanning"
) {
  const run = await ctx.db.get("passportNameScanRuns", args.runId);
  return run && run.status === status && run.attempt === args.attempt ? run : null;
}

export const getRunForListing = internalQuery({
  args: attemptArgs,
  handler: async (ctx, args) => {
    const run = await currentRun(ctx, args, "listing");
    return run ? { folderId: run.folderId } : null;
  },
  returns: v.union(v.null(), v.object({ folderId: v.string() })),
});

/** Recomputes a run's counts from its rows; removed files are left out. */
export async function refreshRunCounts(
  ctx: MutationCtx,
  run: Doc<"passportNameScanRuns">,
  extra: Partial<Doc<"passportNameScanRuns">> = {}
) {
  const rows = await runRows(ctx, run._id);
  const listed = rows.filter((row) => !row.removedFromFolder);
  const counts = {
    cleanupPending: rows.filter((row) => row.tempDocNotDeleted).length,
    failedFiles: listed.filter((row) => row.ocrStatus === "failed").length,
    namedFiles: listed.filter((row) => row.ocrStatus === "done").length,
    processedFiles: listed.filter((row) => row.ocrStatus !== "queued").length,
    totalFiles: listed.length,
  };
  await ctx.db.patch("passportNameScanRuns", run._id, { ...counts, ...extra });
  return { queued: listed.length - counts.processedFiles };
}

async function failCurrentRun(
  ctx: MutationCtx,
  run: Doc<"passportNameScanRuns">,
  failureCode: Doc<"passportNameScanRuns">["failureCode"]
) {
  const now = Date.now();
  await ctx.db.patch("passportNameScanRuns", run._id, {
    completedAt: now,
    failureCode,
    heartbeatAt: now,
    status: "failed",
    updatedAt: now,
  });
}

/**
 * Binds the run's folder to its Job Card at the first successful listing, re-checking what
 * `startScan` checked: the folder must not belong to another Job Card, and moving the Job Card
 * to a new folder needs the rebind authority recorded when the scan started.
 */
async function bindFolder(ctx: MutationCtx, run: Doc<"passportNameScanRuns">, now: number) {
  const folderBinding = await bindingForFolder(ctx, run.folderId);
  if (folderBinding) {
    return folderBinding.jobCardId === run.jobCardId ? "ok" : ("folder_bound_elsewhere" as const);
  }
  const jobBinding = await bindingForJobCard(ctx, run.jobCardId);
  if (jobBinding && !run.rebindAllowed) {
    return "folder_binding_changed" as const;
  }
  if (jobBinding) {
    await ctx.db.patch("passportNameScanFolderBindings", jobBinding._id, {
      boundAt: now,
      boundBy: run.createdBy,
      folderId: run.folderId,
    });
  } else {
    await ctx.db.insert("passportNameScanFolderBindings", {
      boundAt: now,
      boundBy: run.createdBy,
      folderId: run.folderId,
      jobCardId: run.jobCardId,
    });
  }
  return "ok";
}

interface ListedFile {
  id: string;
  mimeType: string;
  name: string;
  revision?: string;
  size?: number;
}

function initialStatus(file: ListedFile) {
  if (!DRIVE_OCR_MIME_TYPES.has(file.mimeType)) {
    return { failureCode: "unsupported_type" as const, ocrStatus: "failed" as const };
  }
  if ((file.size ?? 0) > MAX_OCR_SOURCE_BYTES) {
    return { failureCode: "too_large_for_drive_ocr" as const, ocrStatus: "failed" as const };
  }
  return { failureCode: undefined, ocrStatus: "queued" as const };
}

/** A row read again from scratch: names, suggestion and any earlier apply are cleared. */
const FRESH_READ = {
  appliedAt: undefined,
  appliedBy: undefined,
  appliedTravellerId: undefined,
  givenNames: undefined,
  mrzChecksumValid: undefined,
  possiblyTruncated: undefined,
  removedFromFolder: undefined,
  reviewStatus: "pending" as const,
  source: undefined,
  suggestedTravellerId: undefined,
  surname: undefined,
  warnings: [],
};

/** What one listing does to one existing row, or null when the row stays as it is. */
function listedRowUpdate(row: Doc<"passportNameScanResults">, file: ListedFile, now: number) {
  const label = {
    driveMimeType: file.mimeType,
    fileLabel: redactedFileLabel(file.name, PASSPORT_NAME_SCAN_FILE_LABEL_MAX),
    updatedAt: now,
  };
  const status = initialStatus(file);
  if (row.removedFromFolder || row.driveRevision !== file.revision) {
    // The file came back or changed in Drive: read it again and review it again.
    return { ...FRESH_READ, ...label, ...status, driveRevision: file.revision };
  }
  if (
    status.ocrStatus === "queued" &&
    row.ocrStatus === "failed" &&
    row.reviewStatus === "pending"
  ) {
    return { ...label, ...status };
  }
  return row.fileLabel === label.fileLabel ? null : label;
}

/**
 * Records a folder listing against the run's rows. New files get a row while the run is under
 * the cap; a file that changed in Drive is read and reviewed again; a file that failed is
 * retried; a file gone from the folder is marked removed and hidden. Rows for removed files that
 * were never applied make room for new files. Files that still do not fit are counted in
 * `omittedFiles`, never silently dropped.
 */
export const recordListing = internalMutation({
  args: {
    ...attemptArgs,
    files: v.array(
      v.object({
        id: v.string(),
        mimeType: v.string(),
        name: v.string(),
        revision: v.optional(v.string()),
        size: v.optional(v.number()),
      })
    ),
    moreThanCap: v.boolean(),
  },
  handler: async (ctx, args) => {
    const run = await currentRun(ctx, args, "listing");
    if (!run) {
      return null;
    }
    const now = Date.now();
    const binding = await bindFolder(ctx, run, now);
    if (binding !== "ok") {
      await failCurrentRun(ctx, run, binding);
      return null;
    }
    const rows = await runRows(ctx, run._id);
    const byFileId = new Map(rows.map((row) => [row.driveFileId, row]));
    const listedIds = new Set(args.files.map((file) => file.id));
    const writes: Promise<unknown>[] = [];
    // Removed rows nobody applied can be deleted to make room for new files.
    const reclaimable = rows.filter(
      (row) =>
        !listedIds.has(row.driveFileId) && row.reviewStatus !== "applied" && !row.tempDocNotDeleted
    );
    const reclaimed = new Set<Id<"passportNameScanResults">>();
    let rowCount = rows.length;
    let omittedFiles = 0;
    for (const file of args.files) {
      const existing = byFileId.get(file.id);
      if (existing) {
        const update = listedRowUpdate(existing, file, now);
        if (update) {
          writes.push(ctx.db.patch("passportNameScanResults", existing._id, update));
        }
        continue;
      }
      if (rowCount >= PASSPORT_NAME_SCAN_FILE_CAP) {
        const freed = reclaimable.pop();
        if (!freed) {
          omittedFiles += 1;
          continue;
        }
        reclaimed.add(freed._id);
        writes.push(ctx.db.delete("passportNameScanResults", freed._id));
        rowCount -= 1;
      }
      rowCount += 1;
      writes.push(
        ctx.db.insert("passportNameScanResults", {
          createdAt: now,
          driveFileId: file.id,
          driveMimeType: file.mimeType,
          driveRevision: file.revision,
          fileLabel: redactedFileLabel(file.name, PASSPORT_NAME_SCAN_FILE_LABEL_MAX),
          jobCardId: run.jobCardId,
          ...initialStatus(file),
          reviewStatus: "pending",
          runId: run._id,
          updatedAt: now,
          warnings: [],
        })
      );
    }
    const gone = rows.filter(
      (row) => !(listedIds.has(row.driveFileId) || row.removedFromFolder || reclaimed.has(row._id))
    );
    for (const row of gone) {
      // A removed file is never read again, so it must not stay queued.
      const unqueue =
        row.ocrStatus === "queued"
          ? { failureCode: "file_not_accessible" as const, ocrStatus: "failed" as const }
          : {};
      writes.push(
        ctx.db.patch("passportNameScanResults", row._id, {
          ...unqueue,
          removedFromFolder: true,
          updatedAt: now,
        })
      );
    }
    await Promise.all(writes);
    const { queued } = await refreshRunCounts(ctx, run);
    const done = queued === 0;
    await ctx.db.patch("passportNameScanRuns", run._id, {
      completedAt: done ? now : undefined,
      heartbeatAt: now,
      moreThanCap: args.moreThanCap || omittedFiles > 0,
      omittedFiles,
      status: done ? "completed" : "scanning",
      updatedAt: now,
    });
    if (!done) {
      await ctx.scheduler.runAfter(0, internal.crm.passportNameScanActions.processBatch, {
        attempt: run.attempt,
        runId: run._id,
      });
    }
    return null;
  },
  returns: v.null(),
});

export const failRun = internalMutation({
  args: { ...attemptArgs, failureCode: scanRunFailureValidator },
  handler: async (ctx, args) => {
    const run = await ctx.db.get("passportNameScanRuns", args.runId);
    if (
      run &&
      run.attempt === args.attempt &&
      (run.status === "listing" || run.status === "scanning")
    ) {
      await failCurrentRun(ctx, run, args.failureCode);
    }
    return null;
  },
  returns: v.null(),
});

/**
 * Claims the next files for a batch. The folder must still be bound to the run's Job Card;
 * otherwise the run fails before any file is read. Records a heartbeat.
 */
export const claimBatch = internalMutation({
  args: attemptArgs,
  handler: async (ctx, args) => {
    const run = await currentRun(ctx, args, "scanning");
    if (!run) {
      return null;
    }
    if (!(await folderBoundTo(ctx, run.folderId, run.jobCardId))) {
      await failCurrentRun(ctx, run, "folder_binding_changed");
      return null;
    }
    const now = Date.now();
    await ctx.db.patch("passportNameScanRuns", run._id, { heartbeatAt: now, updatedAt: now });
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
  args: {
    ...attemptArgs,
    outcome: fileOutcomeValidator,
    resultId: v.id("passportNameScanResults"),
  },
  handler: async (ctx, args) => {
    const [run, result] = await Promise.all([
      currentRun(ctx, args, "scanning"),
      ctx.db.get("passportNameScanResults", args.resultId),
    ]);
    if (!(run && result && result.runId === run._id && result.ocrStatus === "queued")) {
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
        tempDocNotDeleted: outcome.tempDocNotDeleted || result.tempDocNotDeleted || undefined,
        updatedAt: now,
        warnings: outcome.warnings,
      });
    } else {
      await ctx.db.patch("passportNameScanResults", result._id, {
        failureCode: outcome.failureCode,
        ocrStatus: "failed",
        tempDocNotDeleted: outcome.tempDocNotDeleted || result.tempDocNotDeleted || undefined,
        updatedAt: now,
      });
    }
    await refreshRunCounts(ctx, run, { heartbeatAt: now, updatedAt: now });
    return null;
  },
  returns: v.null(),
});

/** After a batch: schedule the next one, or finish the run when nothing is queued. */
export const continueOrFinish = internalMutation({
  args: { ...attemptArgs, rateLimited: v.boolean() },
  handler: async (ctx, args) => {
    const run = await currentRun(ctx, args, "scanning");
    if (!run) {
      return null;
    }
    const next = await ctx.db
      .query("passportNameScanResults")
      .withIndex("by_runId_and_ocrStatus", (q) => q.eq("runId", run._id).eq("ocrStatus", "queued"))
      .first();
    const now = Date.now();
    if (next) {
      await ctx.db.patch("passportNameScanRuns", run._id, { heartbeatAt: now, updatedAt: now });
      await ctx.scheduler.runAfter(
        args.rateLimited ? RATE_LIMIT_PAUSE_MS : 0,
        internal.crm.passportNameScanActions.processBatch,
        { attempt: run.attempt, runId: run._id }
      );
    } else {
      await ctx.db.patch("passportNameScanRuns", run._id, {
        completedAt: now,
        heartbeatAt: now,
        status: "completed",
        updatedAt: now,
      });
    }
    return null;
  },
  returns: v.null(),
});
