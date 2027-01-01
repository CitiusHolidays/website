import type { RuntimeObject } from "../lib/runtimeValues";
import { scheduleCrmMetricSync } from "./financeMetricSync";

export const MATERIAL_EXPENSE_FIELDS = [
  "amount",
  "cardAmount",
  "cashAmount",
  "category",
  "currency",
  "epayAmount",
  "paidBy",
  "particulars",
] as const;

export function splitTotal(input: {
  cardAmount?: number;
  cashAmount?: number;
  epayAmount?: number;
}) {
  return (input.cardAmount ?? 0) + (input.cashAmount ?? 0) + (input.epayAmount ?? 0);
}

export function hasMaterialExpenseChange(expense: Doc<"expenseEntries">, patch: RuntimeObject) {
  return MATERIAL_EXPENSE_FIELDS.some(
    (field) => field in patch && !Object.is(expense[field], patch[field])
  );
}

export function changesExpense(expense: Doc<"expenseEntries">, patch: RuntimeObject) {
  const before: RuntimeObject = expense;
  return Object.keys(patch).some(
    (field) => field !== "updatedAt" && !Object.is(before[field] ?? "", patch[field] ?? "")
  );
}

/**
 * Whether the next step is the claimant's: the expense was rejected, or Finance asked for details
 * and closed its request. The answer may be in any field, the notes and the date included.
 */
export async function isHandedBackExpense(ctx: MutationCtx, expense: Doc<"expenseEntries">) {
  if (expense.approvalStatus === "Rejected") {
    return true;
  }
  if (!expense.submittedForApprovalAt || expense.managerReviewStatus !== "Approved") {
    return false;
  }
  const requests = await ctx.db
    .query("approvalRequests")
    .withIndex("by_entity", (q) => q.eq("entityType", "expense").eq("entityId", expense._id))
    .collect();
  return !requests.some((request) => request.status === "Pending");
}

export async function invalidatePendingExpenseApprovals(
  ctx: MutationCtx,
  expenseId: Id<"expenseEntries">,
  now: number
) {
  const approvalRows = await ctx.db
    .query("approvalRequests")
    .withIndex("by_entity", (q) => q.eq("entityType", "expense").eq("entityId", expenseId))
    .collect();
  await Promise.all(
    approvalRows.flatMap((approval) =>
      approval.status === "Pending"
        ? [
            (async () => {
              await ctx.db.patch("approvalRequests", approval._id, {
                decisionNote: "This expense or its proof changed, so it has to be submitted again.",
                status: "Needs Info",
                updatedAt: now,
              });
              await scheduleCrmMetricSync(ctx, "approvalRequests", String(approval._id));
            })(),
          ]
        : []
    )
  );
}

export function resetExpenseApprovalPatch(expense: Doc<"expenseEntries">, now: number) {
  return {
    approvalStatus: "Pending" as const,
    approvalVersion: (expense.approvalVersion ?? 1) + 1,
    financeReviewedAt: undefined,
    financeReviewedBy: undefined,
    financeReviewedByName: undefined,
    financeReviewStatus: "Pending" as const,
    managerApprovedProofDigest: undefined,
    managerApprovedVersion: undefined,
    managerApproverStaffId: undefined,
    managerReviewedAt: undefined,
    managerReviewedBy: undefined,
    managerReviewedByName: undefined,
    managerReviewStatus: "Pending" as const,
    reimbursementStatus: "Not Submitted" as const,
    rejectionReason: undefined,
    submittedForApprovalAt: undefined,
    updatedAt: now,
  };
}

export function proofChangeResetPatch(
  expense: Doc<"expenseEntries">,
  proofDigest: string,
  now: number
) {
  return {
    ...resetExpenseApprovalPatch(expense, now),
    proofDigest,
  } as const;
}

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
