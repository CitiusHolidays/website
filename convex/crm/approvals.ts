import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { type MutationCtx, mutation, type QueryCtx, query } from "../_generated/server";
import { expenseRejectionReason } from "./expenseLifecycle";
import { resetExpenseApprovalPatch } from "./expenseMaterialIntegrity";
import {
  getApprovalExpense,
  matchesExpenseApprovalRequest,
  matchesManagerApprovedSnapshot,
} from "./expensePolicy";
import { presentApprovalExpense, presentExpenseListRow } from "./expenseReads";
import { assertMayDecideExpense, mayDecideExpense } from "./expenseScope";
import { scheduleCrmMetricSync, scheduleFinanceMetricSync } from "./financeMetricSync";
import {
  createActivity,
  PERMISSIONS,
  type PortalAccess,
  publishWorkflowNotification,
  requireAnyPermission,
  requireStaff,
} from "./lib";
import {
  applyCrmCreatedAtIndexRange,
  applyCrmCursorFilters,
  boundedPaginationOptions,
  mapInBoundedBatches,
} from "./paginationPolicy";
import {
  approvalIdResultValidator,
  approvalListPageResultValidator,
  approvalListRowResultValidator,
} from "./peopleWorkflowReturnContracts";

const decisionValidator = v.union(
  v.literal("Approved" as const),
  v.literal("Rejected" as const),
  v.literal("Needs Info")
);

async function publicApproval(
  ctx: QueryCtx,
  access: PortalAccess,
  approval: Doc<"approvalRequests">
) {
  const expense = await getApprovalExpense(ctx, approval);
  const mayDecide = [PERMISSIONS.APPROVE_EXPENSES, PERMISSIONS.MANAGE_FINANCE].some((permission) =>
    access.permissions.includes(permission)
  );
  return {
    amount: approval.amount ?? 0,
    canDecide: mayDecide && (!expense || (await mayDecideExpense(ctx, access, expense))),
    createdAt: new Date(approval.createdAt).toISOString(),
    currency: expense ? (expense.currency ?? "INR") : undefined,
    decidedAt: approval.decidedAt ? new Date(approval.decidedAt).toISOString() : null,
    decidedByName: approval.decidedByName ?? "",
    decisionNote: approval.decisionNote ?? "",
    entityId: approval.entityId,
    entityType: approval.entityType,
    expense: expense ? await presentApprovalExpense(ctx, access, expense) : undefined,
    id: approval._id,
    requestCode: approval.requestCode,
    requestedByName: approval.requestedByName ?? approval.requestedBy,
    status: approval.status,
    summary: approval.summary,
    type: approval.type,
  };
}

/** Without the Approvals page, a person reads only the requests whose expense they may see. */
async function readableApproval(
  ctx: QueryCtx,
  access: PortalAccess,
  approval: Doc<"approvalRequests">
) {
  const row = await publicApproval(ctx, access, approval);
  const readsAll = access.permissions.includes(PERMISSIONS.VIEW_APPROVALS);
  return readsAll || row.entityType !== "expense" || row.expense ? row : null;
}

async function requireCurrentExpenseApproval(ctx: MutationCtx, approval: Doc<"approvalRequests">) {
  if (approval.entityType !== "expense") {
    return null;
  }
  const expenseId = ctx.db.normalizeId("expenseEntries", approval.entityId);
  if (!expenseId) {
    throw new ConvexError("Expense not found");
  }
  const expense = await ctx.db.get("expenseEntries", expenseId);
  if (!expense) {
    throw new ConvexError("Expense not found");
  }
  if ((expense.managerReviewStatus ?? "Pending") !== "Approved") {
    throw new ConvexError("Manager approval is required before Finance approval");
  }
  if (!matchesManagerApprovedSnapshot(expense)) {
    throw new ConvexError(
      "Expense changed after manager approval; resubmit it for manager approval"
    );
  }
  if (!matchesExpenseApprovalRequest(expense, approval)) {
    throw new ConvexError("The Finance approval request is stale; resubmit the expense");
  }
  return { expense, expenseId };
}

function expenseDecisionPatch(
  expense: Doc<"expenseEntries">,
  status: "Approved" | "Needs Info" | "Rejected",
  access: { authUserId?: string; name: string },
  now: number,
  decisionNote: string | undefined
) {
  if (status === "Approved") {
    return {
      approvalStatus: "Approved" as const,
      financeReviewedAt: now,
      financeReviewedBy: access.authUserId ?? "unknown",
      financeReviewedByName: access.name,
      financeReviewStatus: "Approved" as const,
      reimbursementStatus: "Pending" as const,
      updatedAt: now,
    };
  }
  if (status === "Needs Info") {
    // The question goes to the person who claimed it, so the expense is theirs to submit again.
    // Whatever they change, the answer reaches the manager and Finance the way a new claim does.
    return resetExpenseApprovalPatch(expense, now);
  }
  return {
    approvalStatus: "Rejected" as const,
    financeReviewedAt: now,
    financeReviewedBy: access.authUserId ?? "unknown",
    financeReviewedByName: access.name,
    financeReviewStatus: "Rejected" as const,
    reimbursementStatus: "Not Submitted" as const,
    rejectionReason: expenseRejectionReason(status, decisionNote),
    updatedAt: now,
  };
}

export const list = query({
  args: {
    createdAtFrom: v.optional(v.number()),
    createdAtTo: v.optional(v.number()),
    paginationOpts: paginationOptsValidator,
    status: v.optional(v.string()),
    type: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await requireAnyPermission(ctx, [
      PERMISSIONS.VIEW_APPROVALS,
      PERMISSIONS.APPROVE_EXPENSES,
      PERMISSIONS.MANAGE_FINANCE,
    ]);
    const { status } = args;
    const source = status
      ? ctx.db.query("approvalRequests").withIndex("by_status_and_createdAt", (q) =>
          // SAFETY: a status no approval has finds no row, as it did when the rows were filtered.
          applyCrmCreatedAtIndexRange(
            q.eq("status", status as Doc<"approvalRequests">["status"]),
            args
          )
        )
      : ctx.db
          .query("approvalRequests")
          .withIndex("by_createdAt", (q) => applyCrmCreatedAtIndexRange(q, args));
    const page = await applyCrmCursorFilters(source.order("desc"), {
      equals: { type: args.type },
    }).paginate(boundedPaginationOptions(args.paginationOpts));
    const rows = await mapInBoundedBatches(page.page, (approval) =>
      readableApproval(ctx, access, approval)
    );
    return { ...page, page: rows.filter((row) => row !== null) };
  },
  returns: approvalListPageResultValidator,
});

export const getListRow = query({
  args: { approvalId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireAnyPermission(ctx, [
      PERMISSIONS.VIEW_APPROVALS,
      PERMISSIONS.APPROVE_EXPENSES,
      PERMISSIONS.MANAGE_FINANCE,
    ]);
    const approvalId = ctx.db.normalizeId("approvalRequests", args.approvalId);
    const approval = approvalId ? await ctx.db.get("approvalRequests", approvalId) : null;
    return approval ? await readableApproval(ctx, access, approval) : null;
  },
  returns: approvalListRowResultValidator,
});

/**
 * The expense a decided request was for, by the same rule as the Expenses page. The person who asked
 * hears of the decision with the request's id, and most of them may not open Approvals.
 */
export const getExpenseIdForApproval = query({
  args: { approvalId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_EXPENSES);
    const approvalId = ctx.db.normalizeId("approvalRequests", args.approvalId);
    const approval = approvalId ? await ctx.db.get("approvalRequests", approvalId) : null;
    const expense = approval ? await getApprovalExpense(ctx, approval) : null;
    return expense && (await presentExpenseListRow(ctx, access, expense)) ? expense._id : null;
  },
  returns: v.union(v.null(), v.id("expenseEntries")),
});

export const decide = mutation({
  args: {
    approvalId: v.string(),
    decisionNote: v.optional(v.string()),
    status: decisionValidator,
  },
  handler: async (ctx, args) => {
    if (
      (args.status === "Rejected" || args.status === "Needs Info") &&
      !args.decisionNote?.trim()
    ) {
      throw new ConvexError("A decision note is required when rejecting or requesting details");
    }
    const access = await requireAnyPermission(ctx, [
      PERMISSIONS.APPROVE_EXPENSES,
      PERMISSIONS.MANAGE_FINANCE,
    ]);
    const approvalId = ctx.db.normalizeId("approvalRequests", args.approvalId);
    if (!approvalId) {
      throw new ConvexError("Invalid approval id");
    }
    const approval = await ctx.db.get("approvalRequests", approvalId);
    if (!approval) {
      throw new ConvexError("Approval request not found");
    }
    if (approval.status !== "Pending") {
      throw new ConvexError("Approval request is no longer pending");
    }
    const expense = await getApprovalExpense(ctx, approval);
    if (expense) {
      await assertMayDecideExpense(ctx, access, expense);
    }
    const expenseContext = await requireCurrentExpenseApproval(ctx, approval);
    const now = Date.now();
    const note = args.decisionNote?.trim() || "";
    await ctx.db.patch("approvalRequests", approvalId, {
      decidedAt: now,
      decidedBy: access.authUserId ?? "unknown",
      decidedByName: access.name,
      decisionNote: note,
      status: args.status,
      updatedAt: now,
    });
    await scheduleCrmMetricSync(ctx, "approvalRequests", String(approvalId));
    if (expenseContext) {
      await ctx.db.patch(
        "expenseEntries",
        expenseContext.expenseId,
        expenseDecisionPatch(expenseContext.expense, args.status, access, now, args.decisionNote)
      );
      await scheduleFinanceMetricSync(ctx, "expenseEntries", expenseContext.expenseId);
    }
    await createActivity(ctx, access, {
      action: args.status.toLowerCase().replace(/\s+/g, "_"),
      entityId: approvalId,
      entityType: "approval",
      message: `${approval.requestCode} ${args.status.toLowerCase()}`,
    });
    if (approval.requestedBy) {
      const matchesRequester = (member: Doc<"staffUsers">) =>
        member.authUserId === approval.requestedBy;
      await publishWorkflowNotification(ctx, {
        bellTargets: { kind: "matching", matches: matchesRequester },
        content: {
          body: `${approval.requestCode}: ${approval.summary}${note ? `. ${args.status === "Rejected" ? "Reason" : "Note"}: ${note}` : ""}`,
          entityId: approvalId,
          entityType: "approval",
          title: `Approval ${args.status}`,
        },
        emailTargets: { kind: "matching", matches: matchesRequester },
      });
    }
    return { id: approvalId };
  },
  returns: approvalIdResultValidator,
});

export const remove = mutation({
  args: {
    approvalId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await requireAnyPermission(ctx, [
      PERMISSIONS.APPROVE_EXPENSES,
      PERMISSIONS.MANAGE_STAFF,
    ]);
    const approvalId = ctx.db.normalizeId("approvalRequests", args.approvalId);
    if (!approvalId) {
      throw new ConvexError("Invalid approval id");
    }
    const approval = await ctx.db.get("approvalRequests", approvalId);
    if (!approval) {
      throw new ConvexError("Approval request not found");
    }
    await ctx.db.delete("approvalRequests", approvalId);
    await scheduleCrmMetricSync(ctx, "approvalRequests", String(approvalId));
    await createActivity(ctx, access, {
      action: "deleted",
      entityId: approvalId,
      entityType: "approval",
      message: `${approval.requestCode} approval deleted`,
    });
    return { id: approvalId };
  },
  returns: approvalIdResultValidator,
});
