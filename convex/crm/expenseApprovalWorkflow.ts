import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { formatMoney } from "../lib/money";
import type { RuntimeObject } from "../lib/runtimeValues";
import { assertValidExpenseLifecycle, expenseRejectionReason } from "./expenseLifecycle";
import {
  getExpenseApprovalSnapshot,
  matchesExpenseApprovalRequest,
  matchesManagerApprovedSnapshot,
} from "./expensePolicy";
import {
  assertExpenseAccess,
  assertMayDecideExpense,
  canApproveExpenseAsManager,
} from "./expenseScope";
import { scheduleCrmMetricSync, scheduleFinanceMetricSync } from "./financeMetricSync";
import {
  createActivity,
  isDirectorOrAdmin,
  isExternalTourManagerStaff,
  nextCode,
  PERMISSIONS,
  type PortalAccess,
  publishWorkflowNotification,
  requireAnyPermission,
  requireStaff,
  type WorkflowNotificationPlan,
} from "./lib";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./lib/e2eOwnership";

async function staffByAuthUserId(ctx: MutationCtx, authUserId?: string) {
  if (!authUserId) {
    return null;
  }
  return await ctx.db
    .query("staffUsers")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
    .unique();
}

/**
 * External tour managers have no reporting manager (no HR record). Their trip expense goes to the
 * Job Card's Operations owner for the manager step, then to Finance as usual.
 */
async function externalExpenseApproverId(ctx: MutationCtx, expense: Doc<"expenseEntries">) {
  const job = expense.jobCardId ? await ctx.db.get("jobCards", expense.jobCardId) : null;
  const ownerId = job?.operationsOwnerId
    ? ctx.db.normalizeId("staffUsers", job.operationsOwnerId)
    : null;
  if (!ownerId) {
    throw new ConvexError(
      "Ask Operations to set an Operations owner on this Job Card before submitting the expense"
    );
  }
  return ownerId;
}

async function resolveExpenseSubmitterAndManager(
  ctx: MutationCtx,
  access: PortalAccess,
  expense: Doc<"expenseEntries">
) {
  const submitter =
    (await staffByAuthUserId(ctx, expense.createdBy)) ??
    (access.staffId ? await ctx.db.get("staffUsers", access.staffId) : null);
  const managerId =
    submitter && isExternalTourManagerStaff(submitter)
      ? await externalExpenseApproverId(ctx, expense)
      : (submitter?.reportingManagerStaffId ?? null);
  const manager = managerId ? await ctx.db.get("staffUsers", managerId) : null;
  if (!submitter) {
    throw new ConvexError("Expense submitter staff record not found");
  }
  if (!manager?.active) {
    if (isDirectorOrAdmin(access)) {
      return { manager: null, submitter };
    }
    throw new ConvexError("Reporting manager is not configured for this expense submitter");
  }
  return { manager, submitter };
}

async function notifyExpenseSubmitter(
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

async function requireCurrentExpenseApprovalRequest(
  ctx: MutationCtx,
  expenseId: Id<"expenseEntries">,
  expense: Doc<"expenseEntries">
) {
  if (!matchesManagerApprovedSnapshot(expense)) {
    throw new ConvexError(
      "Expense changed after manager approval; resubmit it for manager approval"
    );
  }
  const approvalRows = await ctx.db
    .query("approvalRequests")
    .withIndex("by_entity", (q) => q.eq("entityType", "expense").eq("entityId", expenseId))
    .collect();
  if (
    !approvalRows.some(
      (approval) =>
        approval.status === "Pending" && matchesExpenseApprovalRequest(expense, approval)
    )
  ) {
    throw new ConvexError("The Finance approval request is stale; resubmit the expense");
  }
  return approvalRows;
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
  const { manager } = await resolveExpenseSubmitterAndManager(ctx, access, expense);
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

export async function handleDecideExpenseFinance(
  ctx: MutationCtx,
  args: {
    decisionNote?: string;
    expenseId: string;
    reimbursementStatus?: "Not Submitted" | "Pending" | "Reimbursed";
    status: "Approved" | "Rejected";
  }
) {
  const access = await requireAnyPermission(ctx, [
    PERMISSIONS.APPROVE_EXPENSES,
    PERMISSIONS.MANAGE_FINANCE,
  ]);
  const expenseId = ctx.db.normalizeId("expenseEntries", args.expenseId);
  if (!expenseId) {
    throw new ConvexError("Invalid expense id");
  }
  const expense = await ctx.db.get("expenseEntries", expenseId);
  if (!expense) {
    throw new ConvexError("Expense not found");
  }
  if ((expense.managerReviewStatus ?? "Pending") !== "Approved") {
    throw new ConvexError("Manager approval is required before Finance approval");
  }
  await assertExpenseAccess(ctx, access, expense);
  await assertMayDecideExpense(ctx, access, expense);
  const approvalRows = await requireCurrentExpenseApprovalRequest(ctx, expenseId, expense);
  const rejectionReason = expenseRejectionReason(args.status, args.decisionNote);
  const now = Date.now();
  const reimbursementStatus =
    args.reimbursementStatus ?? (args.status === "Approved" ? "Pending" : "Not Submitted");
  assertValidExpenseLifecycle(args.status, reimbursementStatus);
  await patchWithE2eOwnership(ctx, "expenseEntries", expenseId, {
    approvalStatus: args.status,
    financeReviewedAt: now,
    financeReviewedBy: access.authUserId ?? "unknown",
    financeReviewedByName: access.name,
    financeReviewStatus: args.status,
    reimbursementStatus,
    rejectionReason,
    updatedAt: now,
  });
  await scheduleFinanceMetricSync(ctx, "expenseEntries", expenseId);
  await Promise.all(
    approvalRows.flatMap((approval) =>
      approval.status === "Pending"
        ? [
            patchWithE2eOwnership(ctx, "approvalRequests", approval._id, {
              decidedAt: now,
              decidedBy: access.authUserId ?? "unknown",
              decidedByName: access.name,
              decisionNote: args.decisionNote?.trim() || "",
              status: args.status,
              updatedAt: now,
            }),
          ]
        : []
    )
  );
  await Promise.all(
    approvalRows.flatMap((approval) =>
      approval.status === "Pending"
        ? [scheduleCrmMetricSync(ctx, "approvalRequests", String(approval._id))]
        : []
    )
  );
  await createActivity(ctx, access, {
    action: `finance_${args.status.toLowerCase()}`,
    entityId: expenseId,
    entityType: "expense",
    message: `Expense finance review ${args.status.toLowerCase()}`,
  });
  await notifyExpenseSubmitter(ctx, expense, {
    body: `${expense.category} expense was ${args.status.toLowerCase()} by Finance.${rejectionReason ? ` Reason: ${rejectionReason}` : ""}`,
    entityId: expenseId,
    entityType: "expense",
    title: `Expense ${args.status.toLowerCase()}`,
  });
  return { id: expenseId };
}

export async function handleUpdateExpenseStatus(
  ctx: MutationCtx,
  args: {
    approvalStatus: "Pending" | "Approved" | "Rejected";
    expenseId: string;
    reimbursementStatus: "Not Submitted" | "Pending" | "Reimbursed";
  }
) {
  const access = await requireAnyPermission(ctx, [
    PERMISSIONS.APPROVE_EXPENSES,
    PERMISSIONS.MANAGE_FINANCE,
  ]);
  const id = ctx.db.normalizeId("expenseEntries", args.expenseId);
  if (!id) {
    throw new ConvexError("Invalid expense id");
  }
  const expense = await ctx.db.get("expenseEntries", id);
  if (!expense) {
    throw new ConvexError("Expense not found");
  }
  if ((expense.managerReviewStatus ?? "Pending") !== "Approved") {
    throw new ConvexError("Manager approval is required before Finance approval");
  }
  await assertExpenseAccess(ctx, access, expense);
  await assertMayDecideExpense(ctx, access, expense);
  const approvalRows = await requireCurrentExpenseApprovalRequest(ctx, id, expense);
  assertValidExpenseLifecycle(args.approvalStatus, args.reimbursementStatus);
  const now = Date.now();
  const expensePatch: RuntimeObject = {
    approvalStatus: args.approvalStatus,
    financeReviewStatus: args.approvalStatus === "Pending" ? "Pending" : args.approvalStatus,
    reimbursementStatus: args.reimbursementStatus,
    updatedAt: now,
  };
  if (args.approvalStatus !== "Pending") {
    expensePatch.financeReviewedBy = access.authUserId;
    expensePatch.financeReviewedByName = access.name;
    expensePatch.financeReviewedAt = now;
  }
  await patchWithE2eOwnership(ctx, "expenseEntries", id, expensePatch);
  await scheduleFinanceMetricSync(ctx, "expenseEntries", id);
  await Promise.all(
    approvalRows.flatMap((approval) => {
      if (approval.status !== "Pending") {
        return [];
      }
      const approvalPatch: RuntimeObject = {
        status: args.approvalStatus === "Pending" ? "Pending" : args.approvalStatus,
        updatedAt: now,
      };
      if (args.approvalStatus !== "Pending") {
        approvalPatch.decidedBy = access.authUserId;
        approvalPatch.decidedByName = access.name;
        approvalPatch.decidedAt = now;
      }
      return [patchWithE2eOwnership(ctx, "approvalRequests", approval._id, approvalPatch)];
    })
  );
  await Promise.all(
    approvalRows.flatMap((approval) =>
      approval.status === "Pending"
        ? [scheduleCrmMetricSync(ctx, "approvalRequests", String(approval._id))]
        : []
    )
  );
  await createActivity(ctx, access, {
    action: "status_updated",
    entityId: id,
    entityType: "expense",
    message: `Expense ${args.approvalStatus.toLowerCase()}`,
  });
  return { id };
}
