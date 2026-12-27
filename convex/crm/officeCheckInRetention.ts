import { makeFunctionReference } from "convex/server";
import { ConvexError, type ObjectType, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internalMutation } from "../_generated/server";
import { workDateFor } from "./officeCheckInVerification";

/**
 * Office check-in retention (decision 2026-11-05): attendance evidence is kept
 * for three months, implemented as 92 days. Check-ins are expired by their
 * office-default-time-zone work date; attendance audit events by their `at`
 * timestamp. Configuration history (`rule_saved`, `office_created`) is kept.
 */
export const OFFICE_CHECK_IN_RETENTION_DAYS = 92;
export const CHECK_IN_RETENTION_BATCH_SIZE = 100;
export const AUDIT_RETENTION_PAGE_SIZE = 200;
/** Shared receipt-deletion budget for one retention transaction. */
export const CHECK_IN_RETENTION_RECEIPT_BUDGET = 1000;
/** Press receipts scanned per orphan-cleanup page. */
export const ORPHAN_RECEIPT_RETENTION_PAGE_SIZE = 200;

const DAY_MS = 24 * 60 * 60 * 1000;
const WORK_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const PRESS_RECEIPT_DELETE_LIMIT = 2000;

type AuditKind = Doc<"officeCheckInAudit">["kind"];

export const RETAINED_CONFIGURATION_AUDIT_KINDS: ReadonlySet<AuditKind> = new Set<AuditKind>([
  "office_created",
  "rule_saved",
]);

const retentionCursorArgs = {
  auditBefore: v.number(),
  auditCursor: v.union(v.string(), v.null()),
  pressAfterCreatedAt: v.optional(v.number()),
  pressAfterCreationTime: v.optional(v.number()),
  workDateBefore: v.string(),
};

type RetentionCursor = ObjectType<typeof retentionCursorArgs>;

interface RetentionBatchResult {
  deletedAuditEvents: number;
  deletedCheckIns: number;
  scheduledContinuation: boolean;
}

interface PressReceiptEraseResult {
  deleted: number;
  hasMore: boolean;
}

interface OrphanReceiptCursor {
  createdAt: number;
  creationTime: number;
}

interface OrphanReceiptPurgeResult {
  deleted: number;
  nextCursor: OrphanReceiptCursor | null;
  remainingReceiptBudget: number;
}

const continuePurgeRef = makeFunctionReference<"mutation", RetentionCursor, RetentionBatchResult>(
  "crm/officeCheckInRetention:continuePurge"
);

/** The first work date that is still retained, in the office default time zone. */
export function retainedWorkDateFrom(now: number) {
  const today = workDateFor(now);
  const match = WORK_DATE_PATTERN.exec(today);
  if (!match) {
    throw new Error(`Unexpected office work date format: ${today}`);
  }
  const cutoff = new Date(
    Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]) - OFFICE_CHECK_IN_RETENTION_DAYS
    )
  );
  return cutoff.toISOString().slice(0, 10);
}

function retentionCursorFor(now: number): RetentionCursor {
  return {
    auditBefore: now - OFFICE_CHECK_IN_RETENTION_DAYS * DAY_MS,
    auditCursor: null,
    workDateBefore: retainedWorkDateFrom(now),
  };
}

/**
 * Deletes up to `maxReceipts` press receipts for one session. Reading one extra
 * row reports whether more remain, so exact limits never need an extra empty read.
 */
export async function erasePressReceiptsBatch(
  ctx: MutationCtx,
  checkInId: Id<"officeCheckIns">,
  maxReceipts: number
): Promise<PressReceiptEraseResult> {
  const limit = Math.max(0, Math.trunc(maxReceipts));
  const receipts = await ctx.db
    .query("officeCheckInPresses")
    .withIndex("by_checkInId", (q) => q.eq("checkInId", checkInId))
    .take(limit + 1);
  const toDelete = receipts.slice(0, limit);
  await Promise.all(toDelete.map((receipt) => ctx.db.delete("officeCheckInPresses", receipt._id)));
  return { deleted: toDelete.length, hasMore: receipts.length > limit };
}

/**
 * Removes every press receipt for one session in a single bounded read. Used
 * when a session is hard-deleted so no retry can target a missing row.
 */
export async function erasePressReceiptsForCheckIn(
  ctx: MutationCtx,
  checkInId: Id<"officeCheckIns">
) {
  const { hasMore } = await erasePressReceiptsBatch(ctx, checkInId, PRESS_RECEIPT_DELETE_LIMIT);
  if (hasMore) {
    throw new ConvexError("This session has too many press receipts to delete in one step.");
  }
}

async function purgeCheckInBatch(ctx: MutationCtx, workDateBefore: string, receiptBudget: number) {
  const expired = await ctx.db
    .query("officeCheckIns")
    .withIndex("by_workDate", (q) => q.lt("workDate", workDateBefore))
    .take(CHECK_IN_RETENTION_BATCH_SIZE);
  let deleted = 0;
  let hasMore = expired.length === CHECK_IN_RETENTION_BATCH_SIZE;
  let remainingReceiptBudget = receiptBudget;
  for (const row of expired) {
    if (remainingReceiptBudget <= 0) {
      hasMore = true;
      break;
    }
    // biome-ignore lint/performance/noAwaitInLoops: each expired session is processed in bounded order under one shared receipt budget.
    const receipts = await erasePressReceiptsBatch(ctx, row._id, remainingReceiptBudget);
    remainingReceiptBudget -= receipts.deleted;
    if (receipts.hasMore) {
      hasMore = true;
      break;
    }
    await ctx.db.delete("officeCheckIns", row._id);
    deleted += 1;
  }
  return { deleted, hasMore, remainingReceiptBudget };
}

async function purgeOrphanReceiptsPage(
  ctx: MutationCtx,
  auditBefore: number,
  after: OrphanReceiptCursor | null,
  receiptBudget: number
): Promise<OrphanReceiptPurgeResult> {
  if (receiptBudget <= 0) {
    return { deleted: 0, nextCursor: after, remainingReceiptBudget: receiptBudget };
  }
  const takeLimit = Math.min(ORPHAN_RECEIPT_RETENTION_PAGE_SIZE, receiptBudget);
  const cursor = after;
  const indexed = ctx.db
    .query("officeCheckInPresses")
    .withIndex("by_createdAt", (q) =>
      cursor
        ? q.gte("createdAt", cursor.createdAt).lt("createdAt", auditBefore)
        : q.lt("createdAt", auditBefore)
    );
  const fetched = cursor
    ? await indexed
        .filter((q) =>
          q.or(
            q.gt(q.field("createdAt"), cursor.createdAt),
            q.gt(q.field("_creationTime"), cursor.creationTime)
          )
        )
        .take(takeLimit + 1)
    : await indexed.take(takeLimit + 1);
  const receipts = fetched.slice(0, takeLimit);
  if (receipts.length === 0) {
    return { deleted: 0, nextCursor: null, remainingReceiptBudget: receiptBudget };
  }
  const parentIds = Array.from(new Set(receipts.map((receipt) => receipt.checkInId)));
  const parents = await Promise.all(
    parentIds.map(async (parentId) => ({
      exists: (await ctx.db.get("officeCheckIns", parentId)) !== null,
      parentId,
    }))
  );
  const retainedParents = new Set(
    parents.filter((parent) => parent.exists).map((parent) => parent.parentId)
  );
  const orphans = receipts.filter((receipt) => !retainedParents.has(receipt.checkInId));
  await Promise.all(orphans.map((receipt) => ctx.db.delete("officeCheckInPresses", receipt._id)));
  const [lastReceipt] = receipts.slice(-1);
  return {
    deleted: orphans.length,
    nextCursor:
      lastReceipt && fetched.length > takeLimit
        ? { createdAt: lastReceipt.createdAt, creationTime: lastReceipt._creationTime }
        : null,
    remainingReceiptBudget: receiptBudget - orphans.length,
  };
}

async function purgeAuditPage(ctx: MutationCtx, auditBefore: number, cursor: string | null) {
  // Retained configuration events stay inside the expired range, so the scan
  // advances by cursor instead of re-reading the head of the range each batch.
  const page = await ctx.db
    .query("officeCheckInAudit")
    .withIndex("by_at", (q) => q.lt("at", auditBefore))
    .paginate({ cursor, numItems: AUDIT_RETENTION_PAGE_SIZE });
  const expired = page.page.filter((row) => !RETAINED_CONFIGURATION_AUDIT_KINDS.has(row.kind));
  await Promise.all(expired.map((row) => ctx.db.delete("officeCheckInAudit", row._id)));
  return {
    deleted: expired.length,
    nextCursor: page.isDone ? null : page.continueCursor,
  };
}

async function purgeCheckInsAndOrphans(ctx: MutationCtx, cursor: RetentionCursor) {
  const checkIns = await purgeCheckInBatch(
    ctx,
    cursor.workDateBefore,
    CHECK_IN_RETENTION_RECEIPT_BUDGET
  );
  const pressCursor =
    cursor.pressAfterCreatedAt !== undefined && cursor.pressAfterCreationTime !== undefined
      ? {
          createdAt: cursor.pressAfterCreatedAt,
          creationTime: cursor.pressAfterCreationTime,
        }
      : null;
  const orphans = await purgeOrphanReceiptsPage(
    ctx,
    cursor.auditBefore,
    pressCursor,
    checkIns.remainingReceiptBudget
  );
  return { checkIns, orphans };
}

async function runRetentionBatch(
  ctx: MutationCtx,
  cursor: RetentionCursor
): Promise<RetentionBatchResult> {
  const [{ checkIns, orphans }, audit] = await Promise.all([
    purgeCheckInsAndOrphans(ctx, cursor),
    purgeAuditPage(ctx, cursor.auditBefore, cursor.auditCursor),
  ]);
  // A finished audit scan restarts from the beginning only while check-ins
  // remain; that rescan sees nothing but retained configuration rows.
  const scheduledContinuation =
    checkIns.hasMore ||
    orphans.nextCursor !== null ||
    audit.nextCursor !== null ||
    checkIns.remainingReceiptBudget === 0;
  if (scheduledContinuation) {
    const continuation: RetentionCursor = {
      auditBefore: cursor.auditBefore,
      auditCursor: audit.nextCursor,
      workDateBefore: cursor.workDateBefore,
    };
    if (orphans.nextCursor) {
      continuation.pressAfterCreatedAt = orphans.nextCursor.createdAt;
      continuation.pressAfterCreationTime = orphans.nextCursor.creationTime;
    }
    await ctx.scheduler.runAfter(0, continuePurgeRef, continuation);
  }
  return {
    deletedAuditEvents: audit.deleted,
    deletedCheckIns: checkIns.deleted,
    scheduledContinuation,
  };
}

const retentionBatchResult = v.object({
  deletedAuditEvents: v.number(),
  deletedCheckIns: v.number(),
  scheduledContinuation: v.boolean(),
});

/** Daily entrypoint dispatched by the `jobs.purge_office_check_ins` scheduled job. */
export const purgeExpired = internalMutation({
  args: {},
  handler: async (ctx) => await runRetentionBatch(ctx, retentionCursorFor(Date.now())),
  returns: retentionBatchResult,
});

/** Continues one retention run in a fresh transaction with the run's fixed cutoffs. */
export const continuePurge = internalMutation({
  args: retentionCursorArgs,
  handler: async (ctx, args) => await runRetentionBatch(ctx, args),
  returns: retentionBatchResult,
});
