import { firstReviewOf } from "./expenseApprovers";
import {
  hasExpenseApprovalHistory,
  isNeverSubmittedExpenseDraft,
  PAID_BACK_ACTION,
  paidBackRefusal,
} from "./expenseLifecycle";
import { canManageAllExpenses, canMutateUnlinkedExpense, isExpenseCreator } from "./expensePolicy";
import { canApproveExpenseAsManager, mayDecideExpense } from "./expenseScope";
import { getVisibleJob } from "./jobCardVisibility";
import { isExternalTourManagerAccess, PERMISSIONS, type PortalAccess, requireStaff } from "./lib";
import {
  applyCrmCursorFilters,
  boundedPaginationOptions,
  compactPageItems,
  mapInBoundedBatches,
} from "./paginationPolicy";

function valueOr<Value>(value: Value | null | undefined, fallback: Value): Value {
  return value ?? fallback;
}

function optionalIso(value: number | null | undefined) {
  return value ? new Date(value).toISOString() : null;
}

function optionalStaffId(value: Id<"staffUsers"> | undefined): Id<"staffUsers"> | "" {
  return value ?? "";
}

const reviewsForFinance = ({ permissions }: PortalAccess) =>
  permissions.includes(PERMISSIONS.APPROVE_EXPENSES) ||
  permissions.includes(PERMISSIONS.MANAGE_FINANCE);

/**
 * Why an expense was rejected is written to the person who claimed it. Whoever may approve or review
 * it reads it too; anyone else who sees the expense sees only that it was rejected.
 */
function readableRejectionReason(access: PortalAccess, expense: Doc<"expenseEntries">) {
  const mayRead =
    isExpenseCreator(access, expense) ||
    canApproveExpenseAsManager(access, expense) ||
    reviewsForFinance(access);
  return mayRead ? valueOr(expense.rejectionReason, "") : "";
}

const EXPENSE_WRITERS = [
  PERMISSIONS.CREATE_EXPENSES,
  PERMISSIONS.MANAGE_EXPENSES,
  PERMISSIONS.MANAGE_ALL_EXPENSES,
];

function expensePermissions(
  access: PortalAccess,
  expense: Doc<"expenseEntries">,
  hasApprovalHistory: boolean
) {
  return {
    canApproveFinance:
      valueOr(expense.managerReviewStatus, "Pending") === "Approved" &&
      valueOr(expense.financeReviewStatus, "Pending") === "Pending" &&
      reviewsForFinance(access),
    canApproveManager:
      Boolean(expense.submittedForApprovalAt) &&
      valueOr(expense.managerReviewStatus, "Pending") === "Pending" &&
      canApproveExpenseAsManager(access, expense),
    canDelete:
      canMutateUnlinkedExpense(access, expense) &&
      isNeverSubmittedExpenseDraft(expense, hasApprovalHistory),
    /** What `assertExpenseAccess` asks for a change, on an expense this person may already see. */
    canEdit:
      EXPENSE_WRITERS.some((permission) => access.permissions.includes(permission)) &&
      expense.approvalStatus !== "Approved" &&
      canMutateUnlinkedExpense(access, expense),
    canSubmit:
      isExpenseCreator(access, expense) &&
      // An old expense can be approved without ever having been submitted here.
      expense.approvalStatus !== "Approved" &&
      expense.reimbursementStatus !== "Reimbursed" &&
      (!expense.submittedForApprovalAt || expense.approvalStatus === "Rejected"),
  };
}

function presentProofAttachment(proofAttachment: Doc<"attachments"> | null) {
  if (!proofAttachment) {
    return null;
  }
  return {
    createdAt: new Date(proofAttachment.createdAt).toISOString(),
    fileName: proofAttachment.fileName,
    id: proofAttachment._id,
    mimeType: valueOr(proofAttachment.mimeType, ""),
  };
}

/**
 * The row scope of the expenses read: the Job Card of an expense this person may see (null for an
 * office expense), or null when the read leaves the expense out.
 */
export async function expenseListScope(
  ctx: QueryCtx,
  access: PortalAccess,
  expense: Doc<"expenseEntries">
): Promise<{ job: Doc<"jobCards"> | null } | null> {
  if (isExternalTourManagerAccess(access) && !isExpenseCreator(access, expense)) {
    return null;
  }
  if (expense.jobCardId) {
    const job = await getVisibleJob(ctx, access, expense.jobCardId);
    return job ? { job } : null;
  }
  if (
    !canManageAllExpenses(access) &&
    expense.createdBy !== access.authUserId &&
    String(expense.managerApproverStaffId ?? "") !== String(access.staffId ?? "")
  ) {
    return null;
  }
  return { job: null };
}

/** An expense without a Job Card is an office expense. */
const expenseJobCode = (job: Doc<"jobCards"> | null) => valueOr(job?.jobCode, "Office");

function presentExpenseFacts(
  expense: Doc<"expenseEntries">,
  job: Doc<"jobCards"> | null,
  proofAttachment: Doc<"attachments"> | null
) {
  return {
    jobCode: expenseJobCode(job),
    particulars: valueOr(expense.particulars, ""),
    proofAttachment: presentProofAttachment(proofAttachment),
  };
}

/**
 * Approvals are open to staff who may not read expenses, so an approval answers for its expense only
 * where the expenses read would list that expense to the same person.
 */
function approvalExpenseScope(ctx: QueryCtx, access: PortalAccess, expense: Doc<"expenseEntries">) {
  return access.permissions.includes(PERMISSIONS.VIEW_EXPENSES)
    ? expenseListScope(ctx, access, expense)
    : null;
}

/**
 * The Job Card of an approval, for the home: the number the Approvals page shows to the same person,
 * and the id only for who may open Job Cards. Undefined where that page says "No access".
 */
export async function presentApprovalJobCard(
  ctx: QueryCtx,
  access: PortalAccess,
  expense: Doc<"expenseEntries">
) {
  const scope = await approvalExpenseScope(ctx, access, expense);
  if (!scope) {
    return;
  }
  const { job } = scope;
  return {
    code: expenseJobCode(job),
    id: job && access.permissions.includes(PERMISSIONS.VIEW_JOB_CARDS) ? job._id : undefined,
  };
}

/** What an approval shows of its expense. */
export async function presentApprovalExpense(
  ctx: QueryCtx,
  access: PortalAccess,
  expense: Doc<"expenseEntries">
) {
  const scope = await approvalExpenseScope(ctx, access, expense);
  if (!scope) {
    return;
  }
  const proofAttachment = expense.proofAttachmentId
    ? await ctx.db.get("attachments", expense.proofAttachmentId)
    : null;
  return presentExpenseFacts(expense, scope.job, proofAttachment);
}

/** Who marked it as paid back, and when, from its history: nothing can change it after that. */
async function paidBackMark(ctx: QueryCtx, expense: Doc<"expenseEntries">) {
  if (expense.reimbursementStatus !== "Reimbursed") {
    return null;
  }
  const last = await ctx.db
    .query("activityLogs")
    .withIndex("by_entity", (q) => q.eq("entityType", "expense").eq("entityId", expense._id))
    .order("desc")
    .first();
  return last?.action === PAID_BACK_ACTION ? last : null;
}

export async function presentExpenseListRow(
  ctx: QueryCtx,
  access: PortalAccess,
  expense: Doc<"expenseEntries">
) {
  const scope = await expenseListScope(ctx, access, expense);
  if (!scope) {
    return null;
  }
  const { job } = scope;
  const [proofAttachment, hasApprovalHistory, paidBack] = await Promise.all([
    expense.proofAttachmentId ? ctx.db.get("attachments", expense.proofAttachmentId) : null,
    hasExpenseApprovalHistory(ctx, expense._id),
    paidBackMark(ctx, expense),
  ]);
  const permissions = expensePermissions(access, expense, hasApprovalHistory);
  // Read only for the claims a person could submit: what they must have settled first.
  const missing = permissions.canSubmit
    ? (await firstReviewOf(ctx, access, expense)).missing
    : null;
  const canApproveFinance =
    permissions.canApproveFinance && (await mayDecideExpense(ctx, access, expense));
  const canSetPaidBack =
    reviewsForFinance(access) &&
    paidBackRefusal(expense, expense.reimbursementStatus !== "Reimbursed") === null &&
    (await mayDecideExpense(ctx, access, expense));
  return {
    ...presentExpenseFacts(expense, job, proofAttachment),
    amount: expense.amount,
    approvalStatus: expense.approvalStatus === "Needs Info" ? "Pending" : expense.approvalStatus,
    ...permissions,
    canApproveFinance,
    canSetPaidBack,
    canSubmit: permissions.canSubmit && missing === null,
    cardAmount: valueOr(expense.cardAmount, 0),
    cashAmount: valueOr(expense.cashAmount, 0),
    category: expense.category,
    clientName: valueOr(job?.clientName, ""),
    createdAt: new Date(expense.createdAt).toISOString(),
    currency: valueOr(expense.currency, "INR"),
    epayAmount: valueOr(expense.epayAmount, 0),
    expenseDate: valueOr(expense.expenseDate, ""),
    financeReviewedAt: optionalIso(expense.financeReviewedAt),
    financeReviewedByName: valueOr(expense.financeReviewedByName, ""),
    financeReviewStatus: valueOr(expense.financeReviewStatus, "Pending"),
    id: expense._id,
    jobCardId: valueOr(expense.jobCardId, null),
    managerApproverStaffId: optionalStaffId(expense.managerApproverStaffId),
    managerReviewedAt: optionalIso(expense.managerReviewedAt),
    managerReviewedByName: valueOr(expense.managerReviewedByName, ""),
    managerReviewStatus: valueOr(expense.managerReviewStatus, "Pending"),
    notes: valueOr(expense.notes, ""),
    paidBackAt: optionalIso(paidBack?.createdAt),
    paidBackByName: valueOr(paidBack?.actorName, ""),
    paidBy: expense.paidBy,
    reimbursementStatus: expense.reimbursementStatus,
    rejectionReason: readableRejectionReason(access, expense),
    submitNeeds: missing,
    submittedForApprovalAt: optionalIso(expense.submittedForApprovalAt),
    tourManagerName: valueOr(expense.tourManagerName, ""),
    updatedAt: new Date(expense.updatedAt).toISOString(),
  };
}

export async function handleListExpenses(
  ctx: QueryCtx,
  args: {
    approvalStatus?: Doc<"expenseEntries">["approvalStatus"];
    category?: string;
    jobCardId?: string;
    paginationOpts: Parameters<typeof boundedPaginationOptions>[0];
    reimbursementStatus?: Doc<"expenseEntries">["reimbursementStatus"];
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_EXPENSES);
  const page = await applyCrmCursorFilters(
    ctx.db.query("expenseEntries").withIndex("by_createdAt").order("desc"),
    {
      equals: {
        approvalStatus: args.approvalStatus,
        category: args.category,
        jobCardId: args.jobCardId,
        reimbursementStatus: args.reimbursementStatus,
      },
    }
  ).paginate(boundedPaginationOptions(args.paginationOpts));
  const rows = await mapInBoundedBatches(page.page, async (expense) =>
    presentExpenseListRow(ctx, access, expense)
  );
  return { ...page, page: compactPageItems(rows) };
}

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
