import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { expenseAmountProblems } from "../lib/expenseForm";
import { isDirectorOrAdmin, isExternalTourManagerStaff, type PortalAccess } from "./lib";

type Staff = Doc<"staffUsers">;

/** Who looks at a claim first, or what has to be settled before it can be submitted. */
type FirstReview = { manager: Staff | null; missing: null } | { manager: null; missing: string };

export async function staffByAuthUserId(ctx: QueryCtx, authUserId?: string) {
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
async function operationsOwnerId(ctx: QueryCtx, expense: Doc<"expenseEntries">) {
  const job = expense.jobCardId ? await ctx.db.get("jobCards", expense.jobCardId) : null;
  return job?.operationsOwnerId ? ctx.db.normalizeId("staffUsers", job.operationsOwnerId) : null;
}

export async function firstReviewOf(
  ctx: QueryCtx,
  access: PortalAccess,
  expense: Doc<"expenseEntries">
): Promise<FirstReview> {
  const [wrong] = expenseAmountProblems(expense);
  if (wrong) {
    // Only an expense from before the server checked amounts can be for nothing.
    return { manager: null, missing: wrong.message };
  }
  const submitter =
    (await staffByAuthUserId(ctx, expense.createdBy)) ??
    (access.staffId ? await ctx.db.get("staffUsers", access.staffId) : null);
  if (!submitter) {
    return { manager: null, missing: "Expense submitter staff record not found" };
  }
  const isExternal = isExternalTourManagerStaff(submitter);
  const managerId = isExternal
    ? await operationsOwnerId(ctx, expense)
    : submitter.reportingManagerStaffId;
  if (isExternal && !managerId) {
    return {
      manager: null,
      missing:
        "Ask Operations to set an Operations owner on this Job Card before submitting the expense",
    };
  }
  const manager = managerId ? await ctx.db.get("staffUsers", managerId) : null;
  if (manager?.active) {
    return { manager, missing: null };
  }
  // Nobody is above a Director, so their own claim goes to Finance at once.
  return isDirectorOrAdmin(access)
    ? { manager: null, missing: null }
    : {
        manager: null,
        missing: "Ask an Admin or Director to set your reporting manager first",
      };
}
