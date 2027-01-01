import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { assertAnyPermission } from "./actionGates";
import { getApprovalExpense } from "./expensePolicy";
import { assertMayDecideExpense } from "./expenseScope";
import { PERMISSIONS, type PortalAccess } from "./lib";

export const APPROVAL_DECIDE_PERMISSIONS = [
  PERMISSIONS.APPROVE_EXPENSES,
  PERMISSIONS.MANAGE_FINANCE,
];

/**
 * Who may decide an approval request. The save and `canDecide` on the row both ask here. That an
 * expense changed since its manager approved it is not in it: that refusal says what has to happen
 * first, so the decision stays on offer.
 */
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
