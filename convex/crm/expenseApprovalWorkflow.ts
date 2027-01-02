import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { formatMoney } from "../lib/money";
import type { RuntimeObject } from "../lib/runtimeValues";
import { firstReviewOf, staffByAuthUserId } from "./expenseApprovers";
import { expenseRejectionReason } from "./expenseLifecycle";
import { getExpenseApprovalSnapshot, matchesExpenseApprovalRequest } from "./expensePolicy";
import { assertExpenseAccess, canApproveExpenseAsManager } from "./expenseScope";
import { scheduleCrmMetricSync, scheduleFinanceMetricSync } from "./financeMetricSync";
import {
  createActivity,
  nextCode,
  PERMISSIONS,
  type PortalAccess,
  publishWorkflowNotification,
  requireAnyPermission,
  requireStaff,
  type WorkflowNotificationPlan,
} from "./lib";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./lib/e2eOwnership";

export async function notifyExpenseSubmitter(
  ctx: MutationCtx,
  expense: Doc<"expenseEntries">,
  input: WorkflowNotificationPlan["content"]
) {
  const submitter = await staffByAuthUserId(ctx, expense.createdBy);
  if (submitter?._id) {
    await publishWorkflowNotification(ctx, {
      bellTargets: { kind: "staff", staffIds: [submitter._id] },
      content: input,
      emailTargets: { kind: "staff", staffIds: [submitter._id] },
    });
  }
}

async function createFinanceExpenseApproval(
  ctx: MutationCtx,
  access: PortalAccess,
  expenseId: Id<"expenseEntries">,
  expense: Doc<"expenseEntries">
) {
  const snapshot = getExpenseApprovalSnapshot(expense);
  const existing = await ctx.db
    .query("approvalRequests")
    .withIndex("by_entity", (q) => q.eq("entityType", "expense").eq("entityId", expenseId))
    .collect();
  const pending = existing.find(
    (approval) => approval.status === "Pending" && matchesExpenseApprovalRequest(expense, approval)
  );
  if (pending) {
    return { id: expenseId };
  }
  const now = Date.now();
  const requestCode = await nextCode(ctx, "approvalRequests", "APR");
  const approvalId = await insertWithE2eOwnership(ctx, "approvalRequests", {
    amount: expense.amount ?? 0,
    createdAt: now,
    entityId: expenseId,
    entityType: "expense",
    expenseVersion: snapshot.version,
    proofDigest: snapshot.proofDigest,
    requestCode,
    requestedBy: expense.createdBy ?? access.authUserId ?? "unknown",
    requestedByName: expense.tourManagerName || access.name,
    status: "Pending",
    summary: `${expense.category} expense for ${formatMoney(expense.amount, expense.currency)}`,
    type: "Expense",
    updatedAt: now,
  });
  await scheduleCrmMetricSync(ctx, "approvalRequests", String(approvalId));
  const recipientRoles = ["Finance", "Directors"];
  await publishWorkflowNotification(ctx, {
    bellTargets: { kind: "roles", roles: recipientRoles },
    content: {
      body: `${requestCode}: ${expense.category} expense is manager-approved and needs Finance approval.`,
      entityId: approvalId,
      entityType: "approval",
      title: "Expense finance approval requested",
    },
    emailTargets: { kind: "roles", roles: recipientRoles },
  });
  return { id: expenseId };
}

export async function handleSubmitExpenseForApproval(
  ctx: MutationCtx,
  args: { expenseId: string }
) {
  const access = await requireAnyPermission(ctx, [
    PERMISSIONS.CREATE_EXPENSES,
    PERMISSIONS.MANAGE_EXPENSES,
    PERMISSIONS.MANAGE_ALL_EXPENSES,
  ]);
  const expenseId = ctx.db.normalizeId("expenseEntries", args.expenseId);
  if (!expenseId) {
    throw new ConvexError("Invalid expense id");
  }
  const expense = await ctx.db.get("expenseEntries", expenseId);
  if (!expense) {
    throw new ConvexError("Expense not found");
  }
  await assertExpenseAccess(ctx, access, expense, "mutate");
  if (expense.approvalStatus === "Approved" || expense.reimbursementStatus === "Reimbursed") {
    throw new ConvexError("Approved or reimbursed expenses cannot be submitted again");
  }
  const alreadyPendingSubmission =
    Boolean(expense.submittedForApprovalAt) &&
    (expense.managerReviewStatus ?? "Pending") === "Pending";
  if (alreadyPendingSubmission) {
    return { id: expenseId };
  }
  const { manager, missing } = await firstReviewOf(ctx, access, expense);
  if (missing) {
    throw new ConvexError(missing);
  }
  const now = Date.now();
  const submitPatch: RuntimeObject = {
    approvalStatus: "Pending",
    financeReviewedAt: undefined,
    financeReviewedBy: undefined,
    financeReviewedByName: undefined,
    financeReviewStatus: "Pending",
    managerApprovedProofDigest: manager ? undefined : (expense.proofDigest ?? ""),
    managerApprovedVersion: manager ? undefined : (expense.approvalVersion ?? 1),
    managerReviewedAt: undefined,
    managerReviewedBy: undefined,
    managerReviewedByName: undefined,
    managerReviewStatus: manager ? "Pending" : "Approved",
    reimbursementStatus: "Pending",
    rejectionReason: undefined,
    submittedForApprovalAt: now,
    updatedAt: now,
  };
  const activityMessage = `${expense.category} expense submitted for manager approval`;
  if (manager?._id) {
    submitPatch.managerApproverStaffId = manager._id;
    await patchWithE2eOwnership(ctx, "expenseEntries", expenseId, submitPatch);
    await scheduleFinanceMetricSync(ctx, "expenseEntries", expenseId);
    await Promise.all([
      createActivity(ctx, access, {
        action: "submitted_for_approval",
        entityId: expenseId,
        entityType: "expense",
        message: activityMessage,
      }),
      publishWorkflowNotification(ctx, {
        bellTargets: { kind: "staff", staffIds: [manager._id] },
        content: {
          body: `${expense.category} expense for ${formatMoney(expense.amount, expense.currency)} needs your approval.`,
          entityId: expenseId,
          entityType: "expense",
          title: "Expense manager approval requested",
        },
        emailTargets: { kind: "staff", staffIds: [manager._id] },
      }),
    ]);
    return { id: expenseId };
  }
  submitPatch.managerReviewedBy = access.authUserId;
  submitPatch.managerReviewedByName = access.name;
  submitPatch.managerReviewedAt = now;
  await patchWithE2eOwnership(ctx, "expenseEntries", expenseId, submitPatch);
  await scheduleFinanceMetricSync(ctx, "expenseEntries", expenseId);
  await createActivity(ctx, access, {
    action: "submitted_for_approval",
    entityId: expenseId,
    entityType: "expense",
    message: activityMessage,
  });
  return await createFinanceExpenseApproval(ctx, access, expenseId, {
    ...expense,
    ...submitPatch,
  });
}

export async function handleDecideExpenseManager(
  ctx: MutationCtx,
  args: { decisionNote?: string; expenseId: string; status: "Approved" | "Rejected" }
) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_EXPENSES);
  const expenseId = ctx.db.normalizeId("expenseEntries", args.expenseId);
  if (!expenseId) {
    throw new ConvexError("Invalid expense id");
  }
  const expense = await ctx.db.get("expenseEntries", expenseId);
  if (!expense) {
    throw new ConvexError("Expense not found");
  }
  if (!expense.submittedForApprovalAt) {
    throw new ConvexError("This expense has not been submitted for approval yet");
  }
  if ((expense.managerReviewStatus ?? "Pending") !== "Pending") {
    throw new ConvexError("Manager review is already complete");
  }
  if (!canApproveExpenseAsManager(access, expense)) {
    throw new ConvexError("Only the reporting manager can approve this expense stage");
  }
  await assertExpenseAccess(ctx, access, expense);
  const rejectionReason = expenseRejectionReason(args.status, args.decisionNote);
  const now = Date.now();
  const patch: RuntimeObject = {
    managerReviewedAt: now,
    managerReviewedBy: access.authUserId ?? "unknown",
    managerReviewedByName: access.name,
    managerReviewStatus: args.status,
    updatedAt: now,
  };
  if (args.status === "Approved") {
    const snapshot = getExpenseApprovalSnapshot(expense);
    patch.managerApprovedProofDigest = snapshot.proofDigest;
    patch.managerApprovedVersion = snapshot.version;
  }
  if (args.status === "Rejected") {
    patch.approvalStatus = "Rejected";
    patch.reimbursementStatus = "Not Submitted";
    patch.rejectionReason = rejectionReason;
  }
  await patchWithE2eOwnership(ctx, "expenseEntries", expenseId, patch);
  await scheduleFinanceMetricSync(ctx, "expenseEntries", expenseId);
  await createActivity(ctx, access, {
    action: `manager_${args.status.toLowerCase()}`,
    entityId: expenseId,
    entityType: "expense",
    message: `Expense manager review ${args.status.toLowerCase()}`,
    metadata: { decisionNote: args.decisionNote?.trim() || "" },
  });
  if (args.status === "Approved") {
    await createFinanceExpenseApproval(ctx, access, expenseId, { ...expense, ...patch });
  } else {
    await notifyExpenseSubmitter(ctx, expense, {
      body: `${expense.category} expense was rejected by your reporting manager. Reason: ${rejectionReason}`,
      entityId: expenseId,
      entityType: "expense",
      title: "Expense rejected",
    });
  }
  return { id: expenseId };
}
