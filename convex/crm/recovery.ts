import {
  type PaginationOptions,
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, type Infer, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { mutation, type QueryCtx, query } from "../_generated/server";
import { countStuckEmails } from "./emailRetry";
import { getOfficeVisibleJob } from "./importProcessor";
import { getVisibleJob } from "./jobCardVisibility";
import { createActivity } from "./lib/activity";
import { type PortalAccess, requireStaff } from "./lib/staffAccess";
import { isOperationStalled } from "./operationTimePolicy";
import { boundedPaginationOptions, compactPageItems } from "./paginationPolicy";
import { exportsVerifiedPassportsOnly } from "./passengerExportPolicy";
import { canManagePassengerKinds, canViewPassengerKinds } from "./passengerKindPolicy";
import { type RecoveryKind, recoveryKindsFor } from "./recoveryKinds";
import { assertReferenceNow } from "./referenceTimePolicy";
import { isNudgeRunStale, WORKFLOW_NUDGE_MAX_RETRIES } from "./workflowNudgeRun";

/**
 * Work that got stuck, one kind at a time (F118, F119). It only reads what each workflow records and
 * offers the retry that workflow already has; failed email is in `emailRetry`. Imports, exports and
 * deletions are the caller's own, as on the pages they started them from.
 */

const listedKindValidator = v.union(
  v.literal("exports"),
  v.literal("imports"),
  v.literal("job_card_clean_up"),
  v.literal("passport_clean_up"),
  v.literal("reminders")
);

const itemValidator = v.object({
  /** How far it came: rows left, rows done, records removed, tries made. */
  count: v.number(),
  href: v.union(v.string(), v.null()),
  id: v.string(),
  /** Of an import: the rows it refused. The same sheet is refused again until that is put right. */
  refused: v.optional(v.number()),
  retry: v.union(
    v.null(),
    v.object({
      commandId: v.string(),
      exportKind: v.string(),
      jobCardId: v.id("jobCards"),
      kind: v.literal("export"),
      verifiedPassportsOnly: v.optional(v.boolean()),
    }),
    v.object({ kind: v.literal("passport_file"), tempDocId: v.id("passportNameScanTempDocs") }),
    v.object({ kind: v.literal("reminders"), runKey: v.string() })
  ),
  /** `stopped`: no progress for a while. `used_up`: its retries are spent. */
  state: v.union(
    v.literal("failed"),
    v.literal("partly_done"),
    v.literal("stopped"),
    v.literal("used_up")
  ),
  /** The Job Card, or the kind of sheet, that it is about. */
  subject: v.union(v.string(), v.null()),
  total: v.union(v.number(), v.null()),
  updatedAt: v.number(),
});
type Item = Infer<typeof itemValidator>;

async function requireKind(ctx: QueryCtx, kind: RecoveryKind) {
  const access = await requireStaff(ctx);
  if (!recoveryKindsFor(access).includes(kind)) {
    throw new ConvexError("FORBIDDEN");
  }
  return access;
}

const jobHref = (jobCardId: string) => `/portal/job-cards/${encodeURIComponent(jobCardId)}`;
const startedBy = (access: PortalAccess) => access.authUserId ?? access.email;

const IMPORTS_LOOKED_AT = 200;

/** Nothing is left and nothing was refused. A refused row is not in, though nobody works on it any more. */
const isWholeIn = ({
  failed,
  remaining,
}: Pick<Doc<"passengerImportOperations">, "failed" | "remaining">) =>
  remaining === 0 && failed === 0;

/** Every row is in, by this import or by another of the same sheet on the same trip. */
async function isSheetIn(ctx: QueryCtx, operation: Doc<"passengerImportOperations">) {
  if (isWholeIn(operation)) {
    return true;
  }
  const ofTrip = await ctx.db
    .query("passengerImportOperations")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", operation.jobCardId))
    .order("desc")
    .take(IMPORTS_LOOKED_AT);
  return ofTrip.some(
    (other) =>
      other._id !== operation._id &&
      other.sourceDigest === operation.sourceDigest &&
      isWholeIn(other)
  );
}

async function stuckImport(
  ctx: QueryCtx,
  access: PortalAccess,
  operation: Doc<"passengerImportOperations">,
  now: number
): Promise<Item | null> {
  const stopped = isOperationStalled(operation.status, operation.updatedAt, now);
  if (
    !(
      (operation.status === "partial" || stopped) &&
      canManagePassengerKinds(access, operation.importKinds)
    )
  ) {
    return null;
  }
  const job = await getVisibleJob(ctx, access, operation.jobCardId);
  return job && !(await isSheetIn(ctx, operation))
    ? {
        // A row refused for good is done with, though it is not saved either.
        count:
          operation.remaining + Math.max(0, operation.failed - operation.errorSummary.retryable),
        href: jobHref(operation.jobCardId),
        id: operation._id,
        refused: operation.failed,
        // The sheet is only on the person's computer: opening it again imports what is left.
        retry: null,
        state: stopped ? "stopped" : "partly_done",
        subject: job.jobCode,
        total: operation.total,
        updatedAt: operation.updatedAt,
      }
    : null;
}

async function stuckExport(
  ctx: QueryCtx,
  access: PortalAccess,
  operation: Doc<"passengerExportOperations">,
  now: number
): Promise<Item | null> {
  const stopped = isOperationStalled(operation.status, operation.updatedAt, now);
  if (
    !(
      (operation.status === "failed" || stopped) &&
      canViewPassengerKinds(access, [operation.exportKind])
    )
  ) {
    return null;
  }
  const job = await getOfficeVisibleJob(ctx, access, operation.jobCardId);
  return job
    ? {
        count: operation.rowsProcessed,
        href: jobHref(operation.jobCardId),
        id: operation._id,
        retry: {
          commandId: operation.commandId,
          exportKind: operation.exportKind,
          jobCardId: operation.jobCardId,
          kind: "export",
          // The choice about passports made then decides this file too.
          verifiedPassportsOnly:
            operation.exportKind === "exceptions"
              ? undefined
              : exportsVerifiedPassportsOnly(operation),
        },
        state: stopped ? "stopped" : "failed",
        subject: `${job.jobCode} ${operation.exportKind}`,
        total: null,
        updatedAt: operation.updatedAt,
      }
    : null;
}

function stuckDeletion(operation: Doc<"jobCardDeletionOperations">, now: number): Item | null {
  const stopped = isOperationStalled(operation.status, operation.lastProgressAt, now);
  return operation.status === "failed" || stopped
    ? {
        count: operation.deletedCount,
        href: "/portal/job-cards",
        id: operation._id,
        retry: null,
        state: stopped ? "stopped" : "failed",
        subject: operation.jobCode,
        total: null,
        updatedAt: operation.lastProgressAt,
      }
    : null;
}

function stuckReminders(run: Doc<"portalWorkflowNudgeRuns">, now: number): Item | null {
  const stopped = run.status === "stale" || isNudgeRunStale(run, now);
  if (!(run.status === "failed" || stopped)) {
    return null;
  }
  const usedUp = (run.retryCount ?? 0) >= WORKFLOW_NUDGE_MAX_RETRIES;
  const state = stopped ? "stopped" : "failed";
  return {
    count: run.checked,
    href: "/portal/settings",
    id: run._id,
    retry: usedUp ? null : { kind: "reminders", runKey: run.key },
    state: usedUp ? "used_up" : state,
    subject: null,
    total: null,
    updatedAt: run.updatedAt,
  };
}

function stuckPassportFile(doc: Doc<"passportNameScanTempDocs">): Item | null {
  return doc.exhausted
    ? {
        count: doc.attempts,
        href: "/portal/settings",
        id: doc._id,
        retry: { kind: "passport_file", tempDocId: doc._id },
        state: "failed",
        subject: null,
        total: null,
        updatedAt: doc.nextAttemptAt,
      }
    : null;
}

/** Where each kind is read, newest first. `mine` is who started it; two kinds are the company's. */
const newestOf = {
  exports: (ctx: QueryCtx, mine: string) =>
    ctx.db
      .query("passengerExportOperations")
      .withIndex("by_initiatedBy_updatedAt", (q) => q.eq("initiatedBy", mine))
      .order("desc"),
  imports: (ctx: QueryCtx, mine: string) =>
    ctx.db
      .query("passengerImportOperations")
      .withIndex("by_initiatedBy_updatedAt", (q) => q.eq("initiatedBy", mine))
      .order("desc"),
  job_card_clean_up: (ctx: QueryCtx, mine: string) =>
    ctx.db
      .query("jobCardDeletionOperations")
      .withIndex("by_initiatedBy_startedAt", (q) => q.eq("initiatedBy", mine))
      .order("desc"),
  passport_clean_up: (ctx: QueryCtx) => ctx.db.query("passportNameScanTempDocs").order("desc"),
  reminders: (ctx: QueryCtx) => ctx.db.query("portalWorkflowNudgeRuns").order("desc"),
};

async function pageOf(
  ctx: QueryCtx,
  access: PortalAccess,
  kind: Infer<typeof listedKindValidator>,
  options: PaginationOptions,
  now: number
) {
  const opts = boundedPaginationOptions(options);
  const mine = startedBy(access);
  switch (kind) {
    case "imports": {
      const page = await newestOf.imports(ctx, mine).paginate(opts);
      const items = await Promise.all(page.page.map((row) => stuckImport(ctx, access, row, now)));
      return { ...page, page: items };
    }
    case "exports": {
      const page = await newestOf.exports(ctx, mine).paginate(opts);
      const items = await Promise.all(page.page.map((row) => stuckExport(ctx, access, row, now)));
      return { ...page, page: items };
    }
    case "job_card_clean_up": {
      const page = await newestOf.job_card_clean_up(ctx, mine).paginate(opts);
      return { ...page, page: page.page.map((row) => stuckDeletion(row, now)) };
    }
    case "reminders": {
      const page = await newestOf.reminders(ctx).paginate(opts);
      return { ...page, page: page.page.map((row) => stuckReminders(row, now)) };
    }
    case "passport_clean_up": {
      const page = await newestOf.passport_clean_up(ctx).paginate(opts);
      return { ...page, page: page.page.map(stuckPassportFile) };
    }
    default:
      return kind satisfies never;
  }
}

/** Newest first. A page can come back short, since it holds only what is stuck. */
export const list = query({
  args: {
    kind: listedKindValidator,
    paginationOpts: paginationOptsValidator,
    referenceNow: v.number(),
  },
  handler: async (ctx, args) => {
    const access = await requireKind(ctx, args.kind);
    const now = assertReferenceNow(args.referenceNow);
    const result = await pageOf(ctx, access, args.kind, args.paginationOpts, now);
    return { ...result, page: compactPageItems(result.page) };
  },
  returns: paginationResultValidator(itemValidator),
});

/** The list itself looks this far before it says that nothing recent is stuck. */
const COUNT_FROM = 200;

async function countOf(ctx: QueryCtx, access: PortalAccess, kind: RecoveryKind, now: number) {
  const mine = startedBy(access);
  const count = async <Row>(
    newest: { take: (limit: number) => Promise<Row[]> },
    stuck: (row: Row) => Item | null | Promise<Item | null>
  ) => {
    const rows = await newest.take(COUNT_FROM + 1);
    const items = await Promise.all(rows.slice(0, COUNT_FROM).map(stuck));
    return { complete: rows.length <= COUNT_FROM, count: compactPageItems(items).length };
  };
  switch (kind) {
    case "email":
      return await countStuckEmails(ctx, access, COUNT_FROM);
    case "imports":
      return await count(newestOf.imports(ctx, mine), (row) => stuckImport(ctx, access, row, now));
    case "exports":
      return await count(newestOf.exports(ctx, mine), (row) => stuckExport(ctx, access, row, now));
    case "job_card_clean_up":
      return await count(newestOf.job_card_clean_up(ctx, mine), (row) => stuckDeletion(row, now));
    case "reminders":
      return await count(newestOf.reminders(ctx), (row) => stuckReminders(row, now));
    case "passport_clean_up":
      return await count(newestOf.passport_clean_up(ctx), stuckPassportFile);
    default:
      return kind satisfies never;
  }
}

/** How much is stuck of each kind this person may see, in the order of the page. */
export const counts = query({
  args: { referenceNow: v.number() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx);
    const now = assertReferenceNow(args.referenceNow);
    return await Promise.all(
      recoveryKindsFor(access).map(async (kind) => ({
        kind,
        ...(await countOf(ctx, access, kind, now)),
      }))
    );
  },
  returns: v.array(
    v.object({
      /** False when older work was not looked at. */
      complete: v.boolean(),
      count: v.number(),
      kind: v.union(listedKindValidator, v.literal("email")),
    })
  ),
});

/**
 * Lets the next Google Drive clean-up try a temporary passport file once more, after it gave up. It
 * deletes nothing here: the job does, with the account that made the file.
 */
export const retryPassportFile = mutation({
  args: { tempDocId: v.id("passportNameScanTempDocs") },
  handler: async (ctx, { tempDocId }) => {
    const access = await requireKind(ctx, "passport_clean_up");
    const doc = await ctx.db.get("passportNameScanTempDocs", tempDocId);
    if (!doc?.exhausted) {
      return null;
    }
    await ctx.db.patch("passportNameScanTempDocs", tempDocId, {
      // One failure more ends it again, so a file Drive keeps refusing comes straight back here.
      attempts: Math.max(0, doc.attempts - 1),
      exhausted: false,
      nextAttemptAt: Date.now(),
    });
    await createActivity(ctx, access, {
      action: "passport_file_clean_up_retried",
      entityId: tempDocId,
      entityType: "googleDrive",
      message: "Clean-up of a temporary passport file was asked for again",
    });
    return null;
  },
  returns: v.null(),
});
