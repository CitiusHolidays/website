import { ConvexError, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { assertAnyPermission, isAllowed } from "./actionGates";
import {
  getApprovalExpense,
  matchesExpenseApprovalRequest,
  matchesManagerApprovedSnapshot,
} from "./expensePolicy";
import { assertMayDecideExpense } from "./expenseScope";
import { PERMISSIONS, type PortalAccess } from "./lib";

/** What staff may do with an approval request. Each save in approvals asks its gate here. */
export const APPROVAL_DECIDE_PERMISSIONS = [
  PERMISSIONS.APPROVE_EXPENSES,
  PERMISSIONS.MANAGE_FINANCE,
];
export const APPROVAL_DELETE_PERMISSIONS = [PERMISSIONS.APPROVE_EXPENSES, PERMISSIONS.MANAGE_STAFF];

/**
 * The expense a request asks about, as the manager approved it. Null when it asks about something else.
 * The save alone asks this: its refusal says what has to happen first, so the decision stays on offer.
 */
export async function requireCurrentExpenseApproval(
  ctx: MutationCtx | QueryCtx,
  approval: Doc<"approvalRequests">
) {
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

export async function assertMayDecideApproval(
  ctx: MutationCtx | QueryCtx,
  access: PortalAccess,
  approval: Doc<"approvalRequests">
) {
  assertAnyPermission(access, APPROVAL_DECIDE_PERMISSIONS);
  if (approval.status !== "Pending") {
    throw new ConvexError("Approval request is no longer pending");
  }
  const expense = await getApprovalExpense(ctx, approval);
  if (expense) {
    await assertMayDecideExpense(ctx, access, expense);
  }
}

export const approvalActionFlagFields = { canDecide: v.boolean(), canDelete: v.boolean() };

export async function approvalActionFlags(
  ctx: QueryCtx,
  access: PortalAccess,
  approval: Doc<"approvalRequests">
) {
  const [canDecide, canDelete] = await Promise.all([
    isAllowed(() => assertMayDecideApproval(ctx, access, approval)),
    isAllowed(() => assertAnyPermission(access, APPROVAL_DELETE_PERMISSIONS)),
  ]);
  return { canDecide, canDelete };
}
