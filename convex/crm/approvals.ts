import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { mutation, type QueryCtx, query } from "../_generated/server";
import { isAllowed } from "./actionGates";
import { APPROVAL_DECIDE_PERMISSIONS, assertMayDecideApproval } from "./approvalActions";
import { closeApprovalRequest, decideForFinance } from "./expenseDecision";
import { getApprovalExpense } from "./expensePolicy";
import { presentApprovalExpense, presentExpenseListRow } from "./expenseReads";
import { scheduleCrmMetricSync } from "./financeMetricSync";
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
  return {
    amount: approval.amount ?? 0,
    canDecide: await isAllowed(() => assertMayDecideApproval(ctx, access, approval)),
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
    updatedAt: new Date(approval.updatedAt).toISOString(),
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
    const access = await requireAnyPermission(ctx, APPROVAL_DECIDE_PERMISSIONS);
    const approvalId = ctx.db.normalizeId("approvalRequests", args.approvalId);
    if (!approvalId) {
      throw new ConvexError("Invalid approval id");
    }
    const approval = await ctx.db.get("approvalRequests", approvalId);
    if (!approval) {
      throw new ConvexError("Approval request not found");
    }
    await assertMayDecideApproval(ctx, access, approval);
    const note = args.decisionNote?.trim() || "";
    if (approval.entityType === "expense") {
      const expense = await getApprovalExpense(ctx, approval);
      if (!expense) {
        throw new ConvexError("Expense not found");
      }
      await decideForFinance(ctx, access, expense, {
        from: "approval",
        note,
        requests: [approval],
        status: args.status,
      });
    } else {
      await closeApprovalRequest(ctx, access, approval, { note, status: args.status });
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
