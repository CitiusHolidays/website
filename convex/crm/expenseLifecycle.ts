import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export type ExpenseApprovalStatus = "Pending" | "Approved" | "Rejected";
export type ExpenseReimbursementStatus = "Not Submitted" | "Pending" | "Reimbursed";

const ALLOWED_REIMBURSEMENT_STATUS = {
  Approved: ["Pending", "Reimbursed"],
  Pending: ["Not Submitted", "Pending"],
  Rejected: ["Not Submitted"],
} satisfies Record<ExpenseApprovalStatus, readonly ExpenseReimbursementStatus[]>;

export function assertValidExpenseLifecycle(
  approvalStatus: ExpenseApprovalStatus,
  reimbursementStatus: ExpenseReimbursementStatus
) {
  if (
    !ALLOWED_REIMBURSEMENT_STATUS[approvalStatus].some(
      (candidate) => candidate === reimbursementStatus
    )
  ) {
    throw new ConvexError(
      `Invalid expense lifecycle: ${approvalStatus} expenses cannot be ${reimbursementStatus}`
    );
  }
}

export function normalizeExpenseLifecycle(
  approvalStatus: ExpenseApprovalStatus,
  reimbursementStatus: ExpenseReimbursementStatus
) {
  if (approvalStatus === "Rejected") {
    return { approvalStatus, reimbursementStatus: "Not Submitted" as const };
  }
  if (approvalStatus === "Approved") {
    return {
      approvalStatus,
      reimbursementStatus:
        reimbursementStatus === "Reimbursed" ? reimbursementStatus : ("Pending" as const),
    };
  }
  return {
    approvalStatus,
    reimbursementStatus:
      reimbursementStatus === "Reimbursed" ? ("Pending" as const) : reimbursementStatus,
  };
}

/** The reason a rejection has to carry, for the person who claimed the expense. */
export function expenseRejectionReason(
  status: "Approved" | "Needs Info" | "Rejected",
  note: string | undefined
) {
  const reason = note?.trim();
  if (status !== "Rejected") {
    return;
  }
  if (!reason) {
    throw new ConvexError("Say why this expense is rejected");
  }
  return reason;
}

interface ExpenseLifecycleRecord {
  approvalStatus?: string;
  approvalVersion?: number;
  financeReviewedAt?: number;
  financeReviewedBy?: string;
  financeReviewStatus?: string;
  managerApprovedVersion?: number;
  managerApproverStaffId?: string;
  managerReviewedAt?: number;
  managerReviewedBy?: string;
  managerReviewStatus?: string;
  reimbursementStatus?: string;
  submittedForApprovalAt?: number;
}

export function isNeverSubmittedExpenseDraft(
  expense: ExpenseLifecycleRecord,
  hasApprovalHistory = false
) {
  return (
    !hasApprovalHistory &&
    expense.approvalStatus === "Pending" &&
    (expense.approvalVersion ?? 1) <= 1 &&
    expense.reimbursementStatus === "Not Submitted" &&
    expense.submittedForApprovalAt === undefined &&
    expense.managerReviewStatus === undefined &&
    expense.financeReviewStatus === undefined &&
    expense.managerApproverStaffId === undefined &&
    expense.managerApprovedVersion === undefined &&
    expense.managerReviewedAt === undefined &&
    expense.managerReviewedBy === undefined &&
    expense.financeReviewedAt === undefined &&
    expense.financeReviewedBy === undefined
  );
}

/** A draft nobody was asked to approve. Changing it resets no review, so it can still be deleted. */
export async function isUnsentExpenseDraft(
  ctx: QueryCtx | MutationCtx,
  expense: Doc<"expenseEntries">
) {
  return isNeverSubmittedExpenseDraft(expense, await hasExpenseApprovalHistory(ctx, expense._id));
}

export async function hasExpenseApprovalHistory(
  ctx: QueryCtx | MutationCtx,
  expenseId: Id<"expenseEntries">
) {
  const approval = await ctx.db
    .query("approvalRequests")
    .withIndex("by_entity", (q) => q.eq("entityType", "expense").eq("entityId", expenseId))
    .first();
  return Boolean(approval);
}

/** How the history names it. */
export const PAID_BACK_ACTION = "paid_back";

/**
 * Why this expense cannot be marked as paid back, or that taken back, or null. It says what the
 * expense is now, for somebody who still looks at an older screen.
 */
export function paidBackRefusal(
  expense: Pick<
    Doc<"expenseEntries">,
    "approvalStatus" | "managerReviewStatus" | "reimbursementStatus"
  >,
  paidBack: boolean
) {
  const isPaidBack = expense.reimbursementStatus === "Reimbursed";
  if (expense.approvalStatus === "Rejected") {
    return "This expense was rejected, so it cannot be paid back.";
  }
  if (expense.approvalStatus !== "Approved") {
    return "This expense is not approved yet, so it cannot be paid back.";
  }
  if (expense.managerReviewStatus !== "Approved") {
    return "This expense was never approved by a manager, so it cannot be paid back.";
  }
  if (isPaidBack === paidBack) {
    return paidBack
      ? "This expense is already marked as paid back."
      : "This expense is not marked as paid back.";
  }
  return null;
}
