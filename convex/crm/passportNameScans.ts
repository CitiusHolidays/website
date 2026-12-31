import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, internalQuery, mutation, query } from "../_generated/server";
import {
  connectionStateValidator,
  googleDriveConnectionState,
  MAX_AUTOMATIC_REVOKE_ATTEMPTS,
  nextRevokeAttemptAt,
  tempDocsMadeHere,
} from "./googleDriveConnection";
import { jobCardRecordGrant, PERMISSIONS, type PortalAccess, requireStaff } from "./lib";
import { parseDriveFolderId } from "./lib/driveFolderLink";
import { thisServer } from "./lib/driveServer";
import { DRIVE_OCR_MIME_TYPES, MAX_OCR_SOURCE_BYTES } from "./lib/googleDriveApi";
import { passportFieldNames } from "./lib/passportFields";
import { checkPassportName } from "./lib/passportNameExtraction";
import { suggestTravellerForPassportName } from "./lib/passportNameMatching";
import { portalAccessForStaff } from "./lib/staffAccess";
import {
  passportDetailsOf,
  readPassportPayload,
  savePassportDetails,
  storedDetailsOf,
} from "./passportDetailsWrite";
import {
  PASSPORT_NAME_SCAN_BATCH_SIZE,
  PASSPORT_NAME_SCAN_FILE_CAP,
  PASSPORT_NAME_SCAN_STALL_MS,
  passportDetailFieldValidator,
  passportDetailWarningValidator,
  scanFileFailureValidator,
  scanNameSourceValidator,
  scanNameWarningValidator,
  scannedPassportDetailsFields,
  scanOcrStatusValidator,
  scanReviewStatusValidator,
  scanRunFailureValidator,
  scanRunStatusValidator,
} from "./passportNameScanValidators";
import {
  canRebindPassportScanFolder,
  canScanPassportNamesInStaffWorkspace,
} from "./passportPolicy";
import { NO_ROW_DETAILS } from "./passportScanRowDetails";
import { applyTravellerNames } from "./travellers";

/**
 * Passport Name Scan (ADR 0021, ADR 0022): read a Google Drive folder of passport scans for one
 * Job Card, suggest the matching traveller, and apply the names a staff member confirms. The other
 * passport fields travel with the names, encrypted, and reach the traveller unchecked.
 * Authority is the passport upload authority on that Job Card, checked on the server for every
 * call; nothing the browser sends is authority. The invariants this module keeps, and the tests
 * that enforce them, are in docs/passport-name-scan-invariants.md.
 *
 * A folder is bound to one Job Card at its first successful listing, and a Job Card to one
 * folder. Every scheduled step carries the run's `attempt`; a step from an older attempt does
 * nothing, so a restarted scan never races the stalled one it replaced.
 */

const MAX_TRAVELLERS_FOR_MATCH = 1000;
/** The most names one apply call takes; the portal sends smaller batches. */
export const MAX_APPLY_ITEMS = 100;
/** Applications read for one run: a few per row at most. */
const MAX_APPLICATIONS_PER_RUN = PASSPORT_NAME_SCAN_FILE_CAP * 4;
const MAX_APPLICATIONS_PER_ROW = 50;
const RATE_LIMIT_PAUSE_MS = 30 * 1000;
const ACTIVE_STATUSES = ["listing", "scanning"] as const;
/** A temporary Doc older than this is left over: no scan step runs this long. */
export const TEMP_DOC_STALE_MS = 30 * 60 * 1000;

const NOT_CONFIGURED = "Google Drive is not set up for the CRM yet. Ask an Admin.";
const NOT_CONNECTED =
  "The CRM Google account is not connected. Ask an Admin to connect it in Settings, Integrations.";
const NEEDS_RECONNECT =
  "The CRM Google account needs to be reconnected. Ask an Admin to reconnect it in Settings, Integrations.";
const DISCONNECTING =
  "The CRM Google account is being disconnected. Ask an Admin to finish it in Settings, Integrations.";
const FOLDER_BOUND_ELSEWHERE =
  "This Drive folder is already linked to another Job Card. Use the folder that holds this Job Card's passports.";
const REBIND_REFUSED =
  "This Job Card already reads passports from a different Drive folder. Only an Admin or Operations Head can switch it.";
const BINDING_LOST =
  "This scan's Drive folder is no longer linked to this Job Card. Scan the Job Card's folder again.";

/** Scan and rebind authority of `access` on one existing Job Card. */
async function authorityOn(
  ctx: QueryCtx | MutationCtx,
  access: PortalAccess,
  job: Doc<"jobCards">
) {
  const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
  const grant = jobCardRecordGrant(access, job, linkedQuery);
  return {
    canRebind:
      access.permissions.includes(PERMISSIONS.MANAGE_VISA) &&
      canRebindPassportScanFolder(access, grant),
    canScan:
      access.permissions.includes(PERMISSIONS.MANAGE_VISA) &&
      canScanPassportNamesInStaffWorkspace(access, grant),
  };
}

async function scanAuthority(
  ctx: QueryCtx | MutationCtx,
  access: PortalAccess,
  jobCardId: Id<"jobCards">
) {
  const job = await ctx.db.get("jobCards", jobCardId);
  if (!job) {
    throw new ConvexError("FORBIDDEN");
  }
  const { canRebind, canScan } = await authorityOn(ctx, access, job);
  if (!canScan) {
    throw new ConvexError("FORBIDDEN");
  }
  return { canRebind, job };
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
  const tripFolder = await ctx.db
    .query("tripPassportFolders")
    .withIndex("by_folderId", (q) => q.eq("folderId", folderId))
    .first();
  if (tripFolder && tripFolder.jobCardId !== job._id) {
    throw new ConvexError(FOLDER_BOUND_ELSEWHERE);
  }
  const jobBinding = await bindingForJobCard(ctx, job._id);
  if (jobBinding && jobBinding.folderId !== folderId && !canRebind) {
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
  /** Temporary OCR Docs of this run that Drive has not yet confirmed deleted. */
  cleanupPending: v.number(),
  completedAt: v.optional(v.number()),
  failedFiles: v.number(),
  failureCode: v.optional(scanRunFailureValidator),
  /** The portal re-evaluates "stalled" on a timer from here; the server check still decides. */
  heartbeatAt: v.number(),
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
  /** The traveller this row was applied to at its current review revision. */
  appliedTravellerId: v.optional(v.id("travellers")),
  /** Passport fields other than the name that were read; their values are never returned here. */
  detailsRead: v.array(passportDetailFieldValidator),
  detailsWarnings: v.array(passportDetailWarningValidator),
  /** Staff with Drive access open the file from this id; the file name is never stored. */
  driveFileId: v.string(),
  failureCode: v.optional(scanFileFailureValidator),
  givenNames: v.optional(v.string()),
  id: v.id("passportNameScanResults"),
  mrzChecksumValid: v.optional(v.boolean()),
  ocrStatus: scanOcrStatusValidator,
  ordinal: v.number(),
  possiblyTruncated: v.optional(v.boolean()),
  /** The traveller an earlier review of this row applied, before the file was read again. */
  previouslyAppliedTravellerId: v.optional(v.id("travellers")),
  reviewRevision: v.number(),
  reviewStatus: scanReviewStatusValidator,
  source: v.optional(scanNameSourceValidator),
  suggestedTravellerId: v.optional(v.id("travellers")),
  surname: v.optional(v.string()),
  warnings: v.array(scanNameWarningValidator),
});

async function runRows(ctx: QueryCtx | MutationCtx, runId: Id<"passportNameScanRuns">) {
  // Writes keep a run at or under the cap, so this reads every row.
  return await ctx.db
    .query("passportNameScanResults")
    .withIndex("by_runId_and_driveFileId", (q) => q.eq("runId", runId))
    .take(PASSPORT_NAME_SCAN_FILE_CAP);
}

async function runApplications(ctx: QueryCtx | MutationCtx, runId: Id<"passportNameScanRuns">) {
  return await ctx.db
    .query("passportNameScanApplications")
    .withIndex("by_runId", (q) => q.eq("runId", runId))
    .take(MAX_APPLICATIONS_PER_RUN);
}

async function runTempDocCount(ctx: QueryCtx, runId: Id<"passportNameScanRuns">) {
  const docs = await ctx.db
    .query("passportNameScanTempDocs")
    .withIndex("by_runId", (q) => q.eq("runId", runId))
    .take(PASSPORT_NAME_SCAN_FILE_CAP);
  return docs.length;
}

/** For each row: the traveller applied at its current revision, and the last one before it. */
function applicationsByRow(
  rows: Doc<"passportNameScanResults">[],
  applications: Doc<"passportNameScanApplications">[]
) {
  const revisions = new Map(rows.map((row) => [row._id, row.reviewRevision]));
  const byRow = new Map<
    Id<"passportNameScanResults">,
    { current?: Id<"travellers">; previous?: Id<"travellers"> }
  >();
  const ordered = [...applications].sort((left, right) => left.appliedAt - right.appliedAt);
  for (const application of ordered) {
    const entry = byRow.get(application.resultId) ?? {};
    if (application.reviewRevision === revisions.get(application.resultId)) {
      entry.current = application.travellerId;
    } else {
      entry.previous = application.travellerId;
    }
    byRow.set(application.resultId, entry);
  }
  return byRow;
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
    const [rows, applications, cleanupPending, travellers] = await Promise.all([
      runRows(ctx, run._id),
      runApplications(ctx, run._id),
      runTempDocCount(ctx, run._id),
      ctx.db
        .query("travellers")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
        .take(MAX_TRAVELLERS_FOR_MATCH),
    ]);
    const applied = applicationsByRow(rows, applications);
    return {
      results: rows
        .filter((row) => !row.removedFromFolder)
        .sort((left, right) => left.ordinal - right.ordinal)
        .map((row) => ({
          appliedTravellerId: applied.get(row._id)?.current,
          detailsRead: row.detailsRead ?? [],
          detailsWarnings: row.detailsWarnings ?? [],
          driveFileId: row.driveFileId,
          failureCode: row.failureCode,
          givenNames: row.givenNames,
          id: row._id,
          mrzChecksumValid: row.mrzChecksumValid,
          ocrStatus: row.ocrStatus,
          ordinal: row.ordinal,
          possiblyTruncated: row.possiblyTruncated,
          previouslyAppliedTravellerId: applied.get(row._id)?.previous,
          reviewRevision: row.reviewRevision,
          reviewStatus: row.reviewStatus,
          source: row.source,
          suggestedTravellerId: row.suggestedTravellerId,
          surname: row.surname,
          warnings: row.warnings,
        })),
      run: {
        cleanupPending,
        completedAt: run.completedAt,
        failedFiles: run.failedFiles,
        failureCode: run.failureCode,
        heartbeatAt: run.heartbeatAt,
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
  v.literal("invalid_name"),
  v.literal("name_required"),
  v.literal("name_too_long"),
  v.literal("not_in_scan"),
  v.literal("not_pending"),
  v.literal("review_changed"),
  v.literal("traveller_already_named"),
  v.literal("traveller_not_on_job_card"),
  v.literal("would_clear_name")
);

type RefusalReason =
  | "duplicate_traveller"
  | "invalid_name"
  | "name_required"
  | "name_too_long"
  | "not_in_scan"
  | "not_pending"
  | "review_changed"
  | "traveller_already_named"
  | "traveller_not_on_job_card"
  | "would_clear_name";

/**
 * What became of the row's other passport fields, as a content-free word: `saved` as the
 * traveller's details, to be checked; `kept_existing` because the traveller already had some,
 * which a scan never replaces; `none_read` because the row holds none.
 */
type DetailsOutcome = "kept_existing" | "none_read" | "saved";

interface ApplyOutcome {
  details?: DetailsOutcome;
  outcome: "already_applied" | "applied" | "refused";
  reason?: RefusalReason;
  resultId: string;
}

interface ApplyItem {
  confirmClear?: boolean;
  givenNames: string;
  reconfirm?: boolean;
  resultId: string;
  reviewRevision: number;
  surname: string;
  travellerId: string;
}

const applyOutcomeValidator = v.object({
  /** Present only when this call applied the row. */
  details: v.optional(
    v.union(v.literal("saved"), v.literal("kept_existing"), v.literal("none_read"))
  ),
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
 * belong to this scan, still be at the review revision the staff member reviewed, be read and
 * pending review, and name a traveller on the scan's Job Card that no other row of the request
 * names. The names pass the passport name validator before anything is written. A traveller an
 * earlier application from another row named, or a name that would clear a stored given name or
 * surname, needs the row's explicit confirmation. The caller must hold passport upload and
 * traveller edit authority there. Re-applying the same row with the same names changes nothing.
 * The row's other passport fields are saved in the same transaction, waiting for the staff check,
 * unless the traveller already has passport details. Either way the row then holds them no longer.
 */
export const applyNames = mutation({
  args: {
    items: v.array(
      v.object({
        confirmClear: v.optional(v.boolean()),
        givenNames: v.string(),
        reconfirm: v.optional(v.boolean()),
        resultId: v.string(),
        reviewRevision: v.number(),
        surname: v.string(),
        travellerId: v.string(),
      })
    ),
    runId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    if (!(access.permissions.includes(PERMISSIONS.MANAGE_VISA) && access.staffId)) {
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
      outcomes.push(await applyOne(ctx, { access, appliedBy: access.staffId, item, job, run }));
    }
    return { outcomes };
  },
  returns: v.object({ outcomes: v.array(applyOutcomeValidator) }),
});

/** A stored name part the new name would leave empty. */
function clearsStoredName(traveller: Doc<"travellers">, givenNames: string, surname: string) {
  return (
    (Boolean(traveller.givenName?.trim()) && !givenNames) ||
    (Boolean(traveller.surname?.trim()) && !surname)
  );
}

async function rowApplications(ctx: MutationCtx, resultId: Id<"passportNameScanResults">) {
  return await ctx.db
    .query("passportNameScanApplications")
    .withIndex("by_resultId", (q) => q.eq("resultId", resultId))
    .take(MAX_APPLICATIONS_PER_ROW);
}

/** Whether another row ever applied this traveller, even if that row was read again since. */
async function namedByAnotherRow(
  ctx: MutationCtx,
  result: Doc<"passportNameScanResults">,
  travellerId: Id<"travellers">
) {
  const applications = await ctx.db
    .query("passportNameScanApplications")
    .withIndex("by_jobCardId_and_travellerId", (q) =>
      q.eq("jobCardId", result.jobCardId).eq("travellerId", travellerId)
    )
    .take(MAX_APPLICATIONS_PER_ROW);
  return applications.some((application) => application.resultId !== result._id);
}

/** Saves the row's encrypted details as the traveller's unchecked passport details. */
async function applyScannedDetails(
  ctx: MutationCtx,
  access: PortalAccess,
  result: Doc<"passportNameScanResults">,
  travellerId: Id<"travellers">
): Promise<DetailsOutcome> {
  const ciphertext = result.detailsCiphertext;
  const fields = ciphertext ? await readPassportPayload(ciphertext) : null;
  if (!(ciphertext && fields)) {
    return "none_read";
  }
  const existing = await passportDetailsOf(ctx, travellerId);
  if (existing) {
    const stored = await readPassportPayload(existing.encryptedPayload);
    // Details that cannot be opened may still be real ones.
    if (!stored || passportFieldNames(stored).length > 0) {
      return "kept_existing";
    }
  }
  await savePassportDetails(ctx, {
    createdBy: access.authUserId || "unknown",
    details: await storedDetailsOf(ciphertext, fields, result.driveFileId),
    existing,
    now: Date.now(),
    travellerId,
    warnings: result.detailsWarnings,
  });
  return "saved";
}

async function applyOne(
  ctx: MutationCtx,
  input: {
    access: PortalAccess;
    appliedBy: Id<"staffUsers">;
    item: ApplyItem;
    job: Doc<"jobCards">;
    run: Doc<"passportNameScanRuns">;
  }
): Promise<ApplyOutcome> {
  const { access, appliedBy, item, job, run } = input;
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
  // The names are validated before any write: result, traveller or activity message.
  const names = checkPassportName(item.givenNames, item.surname);
  if (!names.ok) {
    return refuse(names.reason);
  }
  if (item.reviewRevision !== result.reviewRevision) {
    return refuse("review_changed");
  }
  if (result.reviewStatus === "applied") {
    const current = (await rowApplications(ctx, result._id)).find(
      (application) => application.reviewRevision === result.reviewRevision
    );
    const replay =
      current?.travellerId === traveller._id &&
      result.givenNames === names.givenNames &&
      result.surname === names.surname;
    return replay ? { outcome: "already_applied", resultId: item.resultId } : refuse("not_pending");
  }
  if (!(result.ocrStatus === "done" && result.reviewStatus === "pending")) {
    return refuse("not_pending");
  }
  if (!item.reconfirm && (await namedByAnotherRow(ctx, result, traveller._id))) {
    return refuse("traveller_already_named");
  }
  if (!item.confirmClear && clearsStoredName(traveller, names.givenNames, names.surname)) {
    return refuse("would_clear_name");
  }
  await applyTravellerNames(ctx, access, traveller, job, {
    givenNames: names.givenNames,
    surname: names.surname,
  });
  const details = await applyScannedDetails(ctx, access, result, traveller._id);
  const now = Date.now();
  await Promise.all([
    ctx.db.patch("passportNameScanResults", result._id, {
      detailsCiphertext: undefined,
      givenNames: names.givenNames,
      reviewStatus: "applied",
      surname: names.surname,
      updatedAt: now,
    }),
    ctx.db.insert("passportNameScanApplications", {
      appliedAt: now,
      appliedBy,
      jobCardId: run.jobCardId,
      resultId: result._id,
      reviewRevision: result.reviewRevision,
      runId: run._id,
      travellerId: traveller._id,
    }),
  ]);
  return { details, outcome: "applied", resultId: item.resultId };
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
        detailsCiphertext: undefined,
        reviewStatus: "dismissed",
        updatedAt: Date.now(),
      });
    }
    return null;
  },
  returns: v.null(),
});

// ---------------------------------------------------------------------------------------------
// Internal pipeline. Actions in `passportNameScanActions` call these; they carry no OCR text, no
// Drive file names, and passport fields other than the name only as ciphertext.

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

/**
 * Whether a batch's attempt is still the run's current scanning attempt, asked just before a
 * file is read. When it is, the queued row is marked as being read by this attempt, so a read
 * that never finishes (the worker hung or died) is skipped by the next batch instead of
 * stopping every restart on the same file.
 */
export const beginFileRead = internalMutation({
  args: { ...attemptArgs, resultId: v.id("passportNameScanResults") },
  handler: async (ctx, args) => {
    const run = await currentRun(ctx, args, "scanning");
    if (!run) {
      return false;
    }
    const result = await ctx.db.get("passportNameScanResults", args.resultId);
    if (result?.runId === run._id && result.ocrStatus === "queued") {
      await ctx.db.patch("passportNameScanResults", result._id, { readingAttempt: args.attempt });
    }
    return true;
  },
  returns: v.boolean(),
});

/** Clears the reading mark of a read that finished after its attempt ended: not interrupted. */
async function releaseFileRead(
  ctx: MutationCtx,
  result: Doc<"passportNameScanResults"> | null,
  attempt: number
) {
  if (result?.ocrStatus === "queued" && result.readingAttempt === attempt) {
    await ctx.db.patch("passportNameScanResults", result._id, { readingAttempt: undefined });
  }
}

/** A batch superseded mid-read lets go of the file, so the newer attempt reads it. */
export const abandonFileRead = internalMutation({
  args: { ...attemptArgs, resultId: v.id("passportNameScanResults") },
  handler: async (ctx, args) => {
    await releaseFileRead(
      ctx,
      await ctx.db.get("passportNameScanResults", args.resultId),
      args.attempt
    );
    return null;
  },
  returns: v.null(),
});

/** Recomputes a run's counts from its rows; removed files are left out. */
async function refreshRunCounts(
  ctx: MutationCtx,
  run: Doc<"passportNameScanRuns">,
  extra: Partial<Doc<"passportNameScanRuns">> = {}
) {
  const rows = await runRows(ctx, run._id);
  const listed = rows.filter((row) => !row.removedFromFolder);
  const counts = {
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

/** The scan starter's authority on the run's Job Card now, or null when either is gone. */
async function starterAuthorityNow(ctx: MutationCtx, run: Doc<"passportNameScanRuns">) {
  const [staff, job] = await Promise.all([
    ctx.db.get("staffUsers", run.createdBy),
    ctx.db.get("jobCards", run.jobCardId),
  ]);
  if (!(staff?.active && job)) {
    return null;
  }
  return await authorityOn(ctx, portalAccessForStaff(staff), job);
}

/**
 * Binds the run's folder to its Job Card at the first successful listing. Re-checks, now, what
 * `startScan` checked when the scan started: the Job Card still exists, the starter still holds
 * passport upload authority there (office grant and `manage:visa`), the folder belongs to no
 * other Job Card, and moving the Job Card to a new folder still has the starter's rebind
 * authority (Admin or Operations Head).
 */
async function bindFolder(ctx: MutationCtx, run: Doc<"passportNameScanRuns">, now: number) {
  const authority = await starterAuthorityNow(ctx, run);
  if (!authority?.canScan) {
    return "access_changed" as const;
  }
  const folderBinding = await bindingForFolder(ctx, run.folderId);
  if (folderBinding) {
    return folderBinding.jobCardId === run.jobCardId ? "ok" : ("folder_bound_elsewhere" as const);
  }
  const jobBinding = await bindingForJobCard(ctx, run.jobCardId);
  if (jobBinding && !authority.canRebind) {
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
  ordinal: number;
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

/** A row read again from scratch: names, details, suggestion and review state are cleared. */
const FRESH_READ = {
  ...NO_ROW_DETAILS,
  givenNames: undefined,
  mrzChecksumValid: undefined,
  possiblyTruncated: undefined,
  readingAttempt: undefined,
  removedFromFolder: undefined,
  reviewStatus: "pending" as const,
  source: undefined,
  suggestedTravellerId: undefined,
  surname: undefined,
  warnings: [],
};

/** What one listing does to one existing row, or null when the row stays as it is. */
function listedRowUpdate(row: Doc<"passportNameScanResults">, file: ListedFile, now: number) {
  const listed = { driveMimeType: file.mimeType, ordinal: file.ordinal, updatedAt: now };
  const status = initialStatus(file);
  if (row.removedFromFolder || row.driveRevision !== file.revision) {
    // The file came back or changed in Drive: read it again and review it again. Who applied
    // it before stays in its applications. A new version of the file may be another passport, so
    // it can bring details again; the same file put back cannot.
    const isNewVersion = Boolean(
      row.driveRevision && file.revision && row.driveRevision !== file.revision
    );
    return {
      ...FRESH_READ,
      keepsNoDetails: isNewVersion ? undefined : row.keepsNoDetails,
      ...listed,
      ...status,
      driveRevision: file.revision,
      reviewRevision: row.reviewRevision + 1,
    };
  }
  if (
    status.ocrStatus === "queued" &&
    row.ocrStatus === "failed" &&
    row.reviewStatus === "pending" &&
    // A file whose read never finished is not retried until it changes in Drive.
    row.failureCode !== "read_interrupted"
  ) {
    return { ...listed, ...status };
  }
  return row.ordinal === file.ordinal && row.driveMimeType === file.mimeType ? null : listed;
}

/**
 * Marks the rows a complete listing no longer has as removed. A removed file is never read again,
 * so a row still queued is failed as inaccessible. Nobody can review a removed row, so its
 * encrypted details go.
 */
function markRemovedRows(
  ctx: MutationCtx,
  gone: Doc<"passportNameScanResults">[],
  now: number
): Promise<unknown>[] {
  return gone.map((row) => {
    const unqueue =
      row.ocrStatus === "queued"
        ? {
            failureCode: "file_not_accessible" as const,
            ocrStatus: "failed" as const,
            readingAttempt: undefined,
          }
        : {};
    return ctx.db.patch("passportNameScanResults", row._id, {
      ...unqueue,
      detailsCiphertext: undefined,
      removedFromFolder: true,
      updatedAt: now,
    });
  });
}

/**
 * Records a folder listing against the run's rows. New files get a row while the run is under
 * the cap; a file that changed in Drive is read and reviewed again; a file that failed is
 * retried. Only a complete listing (every page read, under the cap) may mark a file gone from
 * the folder as removed, or delete a removed row nobody applied to make room for a new file.
 * Files that do not fit are counted in `omittedFiles`, never silently dropped.
 */
export const recordListing = internalMutation({
  args: {
    ...attemptArgs,
    complete: v.boolean(),
    files: v.array(
      v.object({
        id: v.string(),
        mimeType: v.string(),
        ordinal: v.number(),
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
    const [rows, applications] = await Promise.all([
      runRows(ctx, run._id),
      runApplications(ctx, run._id),
    ]);
    const byFileId = new Map(rows.map((row) => [row.driveFileId, row]));
    const listedIds = new Set(args.files.map((file) => file.id));
    const everApplied = new Set(applications.map((application) => application.resultId));
    const writes: Promise<unknown>[] = [];
    const reclaimable = args.complete
      ? rows.filter((row) => !(listedIds.has(row.driveFileId) || everApplied.has(row._id)))
      : [];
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
          jobCardId: run.jobCardId,
          ordinal: file.ordinal,
          ...initialStatus(file),
          reviewRevision: 1,
          reviewStatus: "pending",
          runId: run._id,
          updatedAt: now,
          warnings: [],
        })
      );
    }
    if (args.complete) {
      const gone = rows.filter(
        (row) =>
          !(listedIds.has(row.driveFileId) || row.removedFromFolder || reclaimed.has(row._id))
      );
      writes.push(...markRemovedRows(ctx, gone, now));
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
    const queued = await ctx.db
      .query("passportNameScanResults")
      .withIndex("by_runId_and_ocrStatus", (q) => q.eq("runId", run._id).eq("ocrStatus", "queued"))
      .take(PASSPORT_NAME_SCAN_BATCH_SIZE);
    // Batches of one attempt run one after another, and each records every file it began. A
    // file still marked as being read was never finished: its read hung or killed the worker.
    // It fails here so the scan moves on; a new version of the file in Drive is read again.
    const interrupted = queued.filter((row) => row.readingAttempt !== undefined);
    if (interrupted.length > 0) {
      await Promise.all(
        interrupted.map((row) =>
          ctx.db.patch("passportNameScanResults", row._id, {
            failureCode: "read_interrupted",
            ocrStatus: "failed",
            readingAttempt: undefined,
            reviewRevision: row.reviewRevision + 1,
            updatedAt: now,
          })
        )
      );
      await refreshRunCounts(ctx, run);
    }
    const rows = queued.filter((row) => row.readingAttempt === undefined);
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

/**
 * Records a temporary OCR Doc the moment Drive creates it, before its text is read, with the
 * account and connection generation that created it. Always recorded, whatever the attempt;
 * returns whether the attempt is still current.
 */
export const recordTempDoc = internalMutation({
  args: {
    ...attemptArgs,
    accountEmail: v.string(),
    driveFileId: v.string(),
    generation: v.number(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const tempDocId = await ctx.db.insert("passportNameScanTempDocs", {
      accountEmail: args.accountEmail,
      attempts: 0,
      createdAt: now,
      driveFileId: args.driveFileId,
      exhausted: false,
      generation: args.generation,
      // Older than any scan step before the cleanup job may touch it.
      nextAttemptAt: now + TEMP_DOC_STALE_MS,
      runId: args.runId,
      server: thisServer(),
    });
    return { current: (await currentRun(ctx, args, "scanning")) !== null, tempDocId };
  },
  returns: v.object({ current: v.boolean(), tempDocId: v.id("passportNameScanTempDocs") }),
});

/**
 * Records temporary Docs found in Drive by their marks, for the cleanup job to delete. One that is
 * recorded already keeps its record, with the tries it has had.
 */
export const recordFoundTempDocs = internalMutation({
  args: { accountEmail: v.string(), driveFileIds: v.array(v.string()), generation: v.number() },
  handler: async (ctx, args) => {
    const now = Date.now();
    await Promise.all(
      args.driveFileIds.map(async (driveFileId) => {
        const recorded = await ctx.db
          .query("passportNameScanTempDocs")
          .withIndex("by_driveFileId", (q) => q.eq("driveFileId", driveFileId))
          .first();
        if (!recorded) {
          await ctx.db.insert("passportNameScanTempDocs", {
            accountEmail: args.accountEmail,
            attempts: 0,
            createdAt: now,
            driveFileId,
            exhausted: false,
            generation: args.generation,
            nextAttemptAt: now,
            server: thisServer(),
          });
        }
      })
    );
    return null;
  },
  returns: v.null(),
});

/** Forgets temporary Docs Drive confirmed deleted (or already gone). Nothing else clears them. */
export const forgetTempDocs = internalMutation({
  args: { tempDocIds: v.array(v.id("passportNameScanTempDocs")) },
  handler: async (ctx, args) => {
    const rows = await Promise.all(
      args.tempDocIds.map((id) => ctx.db.get("passportNameScanTempDocs", id))
    );
    await Promise.all(
      rows.flatMap((row) => (row ? [ctx.db.delete("passportNameScanTempDocs", row._id)] : []))
    );
    return null;
  },
  returns: v.null(),
});

/**
 * Records one cleanup pass: Docs Drive confirmed deleted (or already gone) are forgotten; the
 * rest back off like the revoke queue, and after the last automatic try are shown to Admins to
 * delete by hand.
 */
export const settleTempDocCleanup = internalMutation({
  args: {
    deleted: v.array(v.id("passportNameScanTempDocs")),
    failed: v.array(v.id("passportNameScanTempDocs")),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const [deleted, failed] = await Promise.all([
      Promise.all(args.deleted.map((id) => ctx.db.get("passportNameScanTempDocs", id))),
      Promise.all(args.failed.map((id) => ctx.db.get("passportNameScanTempDocs", id))),
    ]);
    await Promise.all([
      ...deleted.flatMap((row) =>
        row ? [ctx.db.delete("passportNameScanTempDocs", row._id)] : []
      ),
      ...failed.flatMap((row) => {
        if (!row) {
          return [];
        }
        const attempts = row.attempts + 1;
        return [
          ctx.db.patch("passportNameScanTempDocs", row._id, {
            attempts,
            exhausted: attempts >= MAX_AUTOMATIC_REVOKE_ATTEMPTS,
            nextAttemptAt: nextRevokeAttemptAt(attempts, now),
          }),
        ];
      }),
    ]);
    return null;
  },
  returns: v.null(),
});

/**
 * Leftover temporary Docs the given account created that are due for cleanup: past any scan
 * step, not backed off, not given up on. The index selects only those before the bounded take,
 * so Docs Drive keeps refusing never crowd out the rest. The cleanup job deletes exactly these
 * ids, with that account; Docs another account created are left for an Admin.
 */
export const leftoverTempDocsFor = internalQuery({
  args: { accountEmail: v.string(), limit: v.number(), now: v.number() },
  handler: async (ctx, args) => {
    const stale = await tempDocsMadeHere(
      ctx.db
        .query("passportNameScanTempDocs")
        .withIndex("by_accountEmail_and_exhausted_and_nextAttemptAt", (q) =>
          q
            .eq("accountEmail", args.accountEmail)
            .eq("exhausted", false)
            .lte("nextAttemptAt", args.now)
        )
    ).take(args.limit);
    return stale.map((row) => ({ driveFileId: row.driveFileId, tempDocId: row._id }));
  },
  returns: v.array(
    v.object({ driveFileId: v.string(), tempDocId: v.id("passportNameScanTempDocs") })
  ),
});

export const fileOutcomeValidator = v.union(
  v.object({
    ...scannedPassportDetailsFields,
    givenNames: v.string(),
    kind: v.literal("name"),
    mrzChecksumValid: v.boolean(),
    possiblyTruncated: v.boolean(),
    source: scanNameSourceValidator,
    surname: v.string(),
    warnings: v.array(scanNameWarningValidator),
  }),
  v.object({
    failureCode: scanFileFailureValidator,
    kind: v.literal("failure"),
  })
);

/**
 * Records one file's names and encrypted details (or its failure) and suggests a traveller; never
 * sees OCR text or a detail in the clear. A name the passport name validator refuses is recorded
 * as no name found, and nothing of that reading is stored. The row of a guest who was deleted or
 * anonymised gets the names alone until its file changes in Drive.
 */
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
      // The read finished after its attempt ended: not interrupted, so a rescan reads it again.
      await releaseFileRead(ctx, result, args.attempt);
      return null;
    }
    const now = Date.now();
    const { outcome } = args;
    const names =
      outcome.kind === "name" ? checkPassportName(outcome.givenNames, outcome.surname) : null;
    const reviewRevision = result.reviewRevision + 1;
    if (outcome.kind === "name" && names?.ok) {
      const travellers = await ctx.db
        .query("travellers")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", run.jobCardId))
        .take(MAX_TRAVELLERS_FOR_MATCH);
      const suggested = suggestTravellerForPassportName(
        { givenNames: names.givenNames, surname: names.surname },
        travellers.map((traveller) => ({
          fullName: traveller.fullName,
          givenName: traveller.givenName,
          id: traveller._id,
          surname: traveller.surname,
        }))
      );
      await ctx.db.patch("passportNameScanResults", result._id, {
        ...(result.keepsNoDetails
          ? NO_ROW_DETAILS
          : {
              detailsCiphertext: outcome.detailsCiphertext,
              detailsRead: outcome.detailsRead,
              detailsWarnings: outcome.detailsWarnings,
            }),
        failureCode: undefined,
        givenNames: names.givenNames,
        mrzChecksumValid: outcome.mrzChecksumValid,
        ocrStatus: "done",
        possiblyTruncated: outcome.possiblyTruncated,
        readingAttempt: undefined,
        reviewRevision,
        source: outcome.source,
        suggestedTravellerId: suggested ?? undefined,
        surname: names.surname,
        updatedAt: now,
        warnings: outcome.warnings,
      });
    } else {
      await ctx.db.patch("passportNameScanResults", result._id, {
        failureCode: outcome.kind === "failure" ? outcome.failureCode : "no_name_found",
        ocrStatus: "failed",
        readingAttempt: undefined,
        reviewRevision,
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
