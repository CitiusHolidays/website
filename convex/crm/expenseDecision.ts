import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { notifyExpenseSubmitter } from "./expenseApprovalWorkflow";
import {
  assertValidExpenseLifecycle,
  type ExpenseReimbursementStatus,
  expenseRejectionReason,
  PAID_BACK_ACTION,
  paidBackRefusal,
} from "./expenseLifecycle";
import { resetExpenseApprovalPatch } from "./expenseMaterialIntegrity";
import { matchesExpenseApprovalRequest, matchesManagerApprovedSnapshot } from "./expensePolicy";
import { assertMayDecideExpense } from "./expenseScope";
import { scheduleCrmMetricSync, scheduleFinanceMetricSync } from "./financeMetricSync";
import { createActivity, PERMISSIONS, type PortalAccess, requireAnyPermission } from "./lib";
import { patchWithE2eOwnership } from "./lib/e2eOwnership";

/**
 * What Finance decides on an expense: yes, no, a question, and later that it was paid back. The
 * Expenses page and the Approvals page both come here. Each tells the claimant in its own words.
 */
type FinanceStatus = "Approved" | "Needs Info" | "Rejected";

/** Each page refuses a decision on something that changed in the words it always had. */
const REFUSALS = {
  approval: {
    changed: "Expense changed after manager approval; resubmit it for manager approval",
    outdated: "The Finance approval request is stale; resubmit the expense",
  },
  expense: {
    changed:
      "This expense changed after the manager approved it, so you cannot decide on it. Ask the person who claimed it to submit it again.",
    outdated:
      "You cannot decide on this expense, because what was sent to Finance is out of date. Ask the person who claimed it to open it, change what is needed and submit it again.",
  },
} as const;

interface FinanceDecision {
  from: keyof typeof REFUSALS;
  note?: string;
  reimbursementStatus?: ExpenseReimbursementStatus;
  /** The requests this decision answers. Those still open are closed with it. */
  requests: Doc<"approvalRequests">[];
  status: FinanceStatus;
}

export async function closeApprovalRequest(
  ctx: MutationCtx,
  access: PortalAccess,
  request: Doc<"approvalRequests">,
  { note, status }: Pick<FinanceDecision, "note" | "status">
) {
  const now = Date.now();
  await patchWithE2eOwnership(ctx, "approvalRequests", request._id, {
    decidedAt: now,
    decidedBy: access.authUserId ?? "unknown",
    decidedByName: access.name,
    decisionNote: note?.trim() || "",
    status,
    updatedAt: now,
  });
  await scheduleCrmMetricSync(ctx, "approvalRequests", String(request._id));
}

function decisionPatch(
  access: PortalAccess,
  expense: Doc<"expenseEntries">,
  { note, reimbursementStatus, status }: FinanceDecision
) {
  const now = Date.now();
  if (status === "Needs Info") {
    // The question goes to the person who claimed it, so the expense is theirs to submit again.
    // Whatever they change, the answer reaches the manager and Finance the way a new claim does.
    return resetExpenseApprovalPatch(expense, now);
  }
  const paid = reimbursementStatus ?? (status === "Approved" ? "Pending" : "Not Submitted");
  const rejectionReason = expenseRejectionReason(status, note);
  assertValidExpenseLifecycle(status, paid);
  return {
    approvalStatus: status,
    financeReviewedAt: now,
    financeReviewedBy: access.authUserId ?? "unknown",
    financeReviewedByName: access.name,
    financeReviewStatus: status,
    reimbursementStatus: paid,
    rejectionReason,
    updatedAt: now,
  };
}

/** Checks and writes the decision. Who hears of it, and how, is up to the page it was made on. */
export async function decideForFinance(
  ctx: MutationCtx,
  access: PortalAccess,
  expense: Doc<"expenseEntries">,
  decision: FinanceDecision
) {
  if ((expense.managerReviewStatus ?? "Pending") !== "Approved") {
    throw new ConvexError("Manager approval is required before Finance approval");
  }
  await assertMayDecideExpense(ctx, access, expense);
  const refusals = REFUSALS[decision.from];
  if (!matchesManagerApprovedSnapshot(expense)) {
    throw new ConvexError(refusals.changed);
  }
  const open = decision.requests.filter(({ status }) => status === "Pending");
  if (!open.some((request) => matchesExpenseApprovalRequest(expense, request))) {
    throw new ConvexError(refusals.outdated);
  }
  const patch = decisionPatch(access, expense, decision);
  await patchWithE2eOwnership(ctx, "expenseEntries", expense._id, patch);
  await scheduleFinanceMetricSync(ctx, "expenseEntries", expense._id);
  await Promise.all(open.map((request) => closeApprovalRequest(ctx, access, request, decision)));
}

async function requireExpenseForFinance(ctx: MutationCtx, rawExpenseId: string) {
  const access = await requireAnyPermission(ctx, [
    PERMISSIONS.APPROVE_EXPENSES,
    PERMISSIONS.MANAGE_FINANCE,
  ]);
  const expenseId = ctx.db.normalizeId("expenseEntries", rawExpenseId);
  if (!expenseId) {
    throw new ConvexError("Invalid expense id");
  }
  const expense = await ctx.db.get("expenseEntries", expenseId);
  if (!expense) {
    throw new ConvexError("Expense not found");
  }
  return { access, expense };
}

/** The line in the history that says who marked it, or took that back, and when. */
function recordPaidBack(
  ctx: MutationCtx,
  access: PortalAccess,
  { _id, category }: Doc<"expenseEntries">,
  paidBack: boolean
) {
  return createActivity(ctx, access, {
    action: paidBack ? PAID_BACK_ACTION : "not_paid_back",
    entityId: _id,
    entityType: "expense",
    message: `${category} expense ${paidBack ? "marked as paid back" : "marked as not paid back yet"}`,
  });
}

export async function handleDecideExpenseFinance(
  ctx: MutationCtx,
  args: {
    decisionNote?: string;
    expenseId: string;
    reimbursementStatus?: ExpenseReimbursementStatus;
    status: "Approved" | "Rejected";
  }
) {
  const { access, expense } = await requireExpenseForFinance(ctx, args.expenseId);
  const requests = await ctx.db
    .query("approvalRequests")
    .withIndex("by_entity", (q) => q.eq("entityType", "expense").eq("entityId", expense._id))
    .collect();
  await decideForFinance(ctx, access, expense, {
    from: "expense",
    note: args.decisionNote,
    reimbursementStatus: args.reimbursementStatus,
    requests,
    status: args.status,
  });
  const said = args.status.toLowerCase();
  await createActivity(ctx, access, {
    action: `finance_${said}`,
    entityId: expense._id,
    entityType: "expense",
    message: `Expense finance review ${said}`,
  });
  if (args.reimbursementStatus === "Reimbursed") {
    await recordPaidBack(ctx, access, expense, true);
  }
  const reason = expenseRejectionReason(args.status, args.decisionNote);
  await notifyExpenseSubmitter(ctx, expense, {
    body: `${expense.category} expense was ${said} by Finance.${reason ? ` Reason: ${reason}` : ""}`,
    entityId: expense._id,
    entityType: "expense",
    title: `Expense ${said}`,
  });
  return { id: expense._id };
}

/** Whoever may decide an expense for Finance may say that it was paid back. Nobody is told. */
export async function handleSetExpensePaidBack(
  ctx: MutationCtx,
  { expenseId, paidBack }: { expenseId: string; paidBack: boolean }
) {
  const { access, expense } = await requireExpenseForFinance(ctx, expenseId);
  await assertMayDecideExpense(ctx, access, expense);
  const refusal = paidBackRefusal(expense, paidBack);
  if (refusal) {
    throw new ConvexError(refusal);
  }
  await patchWithE2eOwnership(ctx, "expenseEntries", expense._id, {
    reimbursementStatus: paidBack ? "Reimbursed" : "Pending",
    updatedAt: Date.now(),
  });
  await scheduleFinanceMetricSync(ctx, "expenseEntries", expense._id);
  await recordPaidBack(ctx, access, expense, paidBack);
  return { id: expense._id };
}
