import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  canManageAllExpenses,
  canMutateUnlinkedExpense,
  canViewUnlinkedExpense,
  isExpenseCreator,
} from "./expensePolicy";
import { canUploadExpenseProof } from "./expenseProofFile";
import { getVisibleJob } from "./jobCardVisibility";
import {
  canSeeJobCardRecord,
  isDirectorOrAdmin,
  isExternalTourManagerAccess,
  PERMISSIONS,
  type PortalAccess,
  requireAnyPermission,
} from "./lib";
import { assertInGroup, loadWritableJob } from "./tourManagerGroupScope";

export async function assertExpenseAccess(
  ctx: QueryCtx | MutationCtx,
  access: PortalAccess,
  expense: Pick<Doc<"expenseEntries">, "createdBy" | "jobCardId" | "managerApproverStaffId">,
  mode: "mutate" | "view" = "view"
) {
  if (canManageAllExpenses(access)) {
    return;
  }
  if (isExternalTourManagerAccess(access) && !isExpenseCreator(access, expense)) {
    // An external tour manager's login reaches its own trip expenses only.
    throw new ConvexError("FORBIDDEN");
  }
  if (mode === "mutate" && !canMutateUnlinkedExpense(access, expense)) {
    throw new ConvexError("FORBIDDEN");
  }
  if (!expense.jobCardId) {
    const allowed = mode === "mutate" || canViewUnlinkedExpense(access, expense);
    if (!allowed) {
      throw new ConvexError("FORBIDDEN");
    }
    return;
  }
  if (!(await getVisibleJob(ctx, access, expense.jobCardId))) {
    throw new ConvexError("FORBIDDEN");
  }
}

/**
 * Every Finance decision on an expense passes here, whichever page or function it comes from. Nobody
 * decides on an expense they may not see. Finance decides for the trip that pays it: a trip expense
 * names no group, so who has only one group of the trip does not decide, unless every expense is
 * theirs to manage.
 */
export async function assertMayDecideExpense(
  ctx: MutationCtx | QueryCtx,
  access: PortalAccess,
  expense: Pick<Doc<"expenseEntries">, "createdBy" | "jobCardId" | "managerApproverStaffId">
) {
  await assertExpenseAccess(ctx, access, expense);
  if (canManageAllExpenses(access) || !expense.jobCardId) {
    return;
  }
  const writable = await loadWritableJob(ctx, access, expense.jobCardId);
  if (writable) {
    assertInGroup(writable.scope, {});
  }
}

/** `assertMayDecideExpense` as an answer, to offer the decision only where it is accepted. */
export async function mayDecideExpense(...input: Parameters<typeof assertMayDecideExpense>) {
  try {
    await assertMayDecideExpense(...input);
    return true;
  } catch (error) {
    if (error instanceof ConvexError) {
      return false;
    }
    throw error;
  }
}

export async function requireVisibleExpense(
  ctx: QueryCtx | MutationCtx,
  expenseId: Id<"expenseEntries">
) {
  const [access, expense] = await Promise.all([
    requireAnyPermission(ctx, [
      PERMISSIONS.VIEW_EXPENSES,
      PERMISSIONS.CREATE_EXPENSES,
      PERMISSIONS.MANAGE_EXPENSES,
      PERMISSIONS.MANAGE_ALL_EXPENSES,
    ]),
    ctx.db.get("expenseEntries", expenseId),
  ]);
  if (!expense) {
    throw new ConvexError("Expense not found");
  }
  if (canManageAllExpenses(access)) {
    return { access, expense, job: null };
  }
  if (isExternalTourManagerAccess(access) && !isExpenseCreator(access, expense)) {
    throw new ConvexError("FORBIDDEN");
  }
  if (expense.jobCardId) {
    const job = await ctx.db.get("jobCards", expense.jobCardId);
    if (!job) {
      throw new ConvexError("FORBIDDEN");
    }
    const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
    if (!canSeeJobCardRecord(access, job, linkedQuery)) {
      throw new ConvexError("FORBIDDEN");
    }
    return { access, expense, job };
  }
  if (!canViewUnlinkedExpense(access, expense)) {
    throw new ConvexError("FORBIDDEN");
  }
  return { access, expense, job: null };
}

export async function requireMutableExpenseProof(
  ctx: QueryCtx | MutationCtx,
  expenseId: Id<"expenseEntries">
) {
  const { access, expense } = await requireVisibleExpense(ctx, expenseId);
  if (expense.approvalStatus === "Approved") {
    throw new ConvexError("Approved expenses cannot have their proof changed");
  }
  const canMutate = canMutateUnlinkedExpense(access, expense);
  if (!canMutate) {
    throw new ConvexError("FORBIDDEN");
  }
  return { access, expense };
}

/** Who may send a receipt for this expense. */
export async function requireExpenseProofUploader(
  ctx: QueryCtx | MutationCtx,
  expenseId: Id<"expenseEntries">
) {
  const proof = await requireMutableExpenseProof(ctx, expenseId);
  if (!canUploadExpenseProof(proof.access)) {
    throw new ConvexError("FORBIDDEN");
  }
  return proof;
}

export function canApproveExpenseAsManager(
  access: Pick<PortalAccess, "roles" | "staffId">,
  expense: Pick<Doc<"expenseEntries">, "managerApproverStaffId">
) {
  return (
    isDirectorOrAdmin(access) ||
    Boolean(
      expense.managerApproverStaffId &&
        access.staffId &&
        String(expense.managerApproverStaffId) === String(access.staffId)
    )
  );
}
