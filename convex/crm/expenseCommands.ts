import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { type ExpenseFormValues, expenseProblems } from "../lib/expenseForm";
import { discardExpensePartUploads } from "../lib/partUploads";
import type { RuntimeObject } from "../lib/runtimeValues";
import { requireAppPilotOn } from "./appPilot";
import { isUnsentExpenseDraft } from "./expenseLifecycle";
import {
  changesExpense,
  hasMaterialExpenseChange,
  invalidatePendingExpenseApprovals,
  isHandedBackExpense,
  resetExpenseApprovalPatch,
  splitTotal,
} from "./expenseMaterialIntegrity";
import { expenseListScope } from "./expenseReads";
import { assertExpenseAccess } from "./expenseScope";
import { scheduleFinanceMetricSync } from "./financeMetricSync";
import { getVisibleJob } from "./jobCardVisibility";
import {
  assertDateExists,
  createActivity,
  deleteEntityNotifications,
  isExternalTourManagerAccess,
  PERMISSIONS,
  type PortalAccess,
  requireAnyPermission,
  requireStaff,
} from "./lib";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./lib/e2eOwnership";
import { indiaCalendarDate } from "./referenceTimePolicy";
import { assertStillAsSeen, type SeenValues, seenDate, seenMoney, seenText } from "./seenValues";

type ExpenseCurrency = "INR" | "USD" | "AED" | "EUR" | "THB" | "SGD";

export interface UpdateExpenseArgs {
  amount?: number;
  cardAmount?: number;
  cashAmount?: number;
  category?: string;
  currency?: ExpenseCurrency;
  epayAmount?: number;
  expenseDate?: string;
  expenseId: string;
  notes?: string;
  paidBy?: string;
  particulars?: string;
  seen?: SeenValues;
  tourManagerName?: string;
}

function seenExpenseFields(expense: Doc<"expenseEntries">) {
  const currency = expense.currency ?? "INR";
  return {
    cardAmount: seenMoney("Card Amount", expense.cardAmount, currency),
    cashAmount: seenMoney("Cash Amount", expense.cashAmount, currency),
    category: seenText("Category", expense.category),
    currency: seenText("Currency", currency),
    epayAmount: seenMoney("E-Pay Amount", expense.epayAmount, currency),
    expenseDate: seenDate("Expense Date", expense.expenseDate),
    notes: seenText("Notes", expense.notes),
    paidBy: seenText("Paid By", expense.paidBy),
    particulars: seenText("Particulars", expense.particulars),
    tourManagerName: seenText("Tour Manager", expense.tourManagerName),
  };
}

const hasAmountParts = (
  args: Pick<UpdateExpenseArgs, "cardAmount" | "cashAmount" | "epayAmount">
) => [args.cardAmount, args.cashAmount, args.epayAmount].some((part) => part !== undefined);

/** Says the first thing that is wrong, in the words of the form. */
function refuseProblems([problem]: ReturnType<typeof expenseProblems>) {
  if (problem) {
    throw new ConvexError(problem.message);
  }
}

/** Only what an edit changes is checked. The page sends the parts of an amount together. */
function refuseWrongEdit(args: UpdateExpenseArgs, expense: Doc<"expenseEntries">) {
  const sent: ExpenseFormValues = args;
  const saved: ExpenseFormValues = expense;
  const parts = hasAmountParts(args)
    ? {
        amount: undefined,
        cardAmount: args.cardAmount ?? expense.cardAmount,
        cashAmount: args.cashAmount ?? expense.cashAmount,
        epayAmount: args.epayAmount ?? expense.epayAmount,
      }
    : {};
  refuseProblems(
    expenseProblems(
      { ...args, ...parts },
      (field) => sent[field] !== undefined && !Object.is(sent[field], saved[field] ?? 0)
    )
  );
}

function expenseAmountPatch(args: UpdateExpenseArgs, expense: RuntimeObject) {
  const hasAmountChange = [args.amount, args.cardAmount, args.cashAmount, args.epayAmount].some(
    (value) => value !== undefined
  );
  if (!hasAmountChange) {
    return {};
  }
  if (!hasAmountParts(args)) {
    return { amount: args.amount };
  }
  return {
    amount:
      (args.cardAmount ?? Number(expense.cardAmount ?? 0)) +
      (args.cashAmount ?? Number(expense.cashAmount ?? 0)) +
      (args.epayAmount ?? Number(expense.epayAmount ?? 0)),
  };
}

function buildExpenseUpdatePatch(args: UpdateExpenseArgs, expense: RuntimeObject) {
  const patch: RuntimeObject = { updatedAt: Date.now() };
  if (args.tourManagerName !== undefined) {
    patch.tourManagerName = args.tourManagerName.trim();
  }
  if (args.category !== undefined) {
    patch.category = args.category.trim();
  }
  if (args.expenseDate !== undefined) {
    patch.expenseDate = args.expenseDate;
  }
  if (args.particulars !== undefined) {
    patch.particulars = args.particulars.trim();
  }
  if (args.currency !== undefined) {
    patch.currency = args.currency;
  }
  if (args.cardAmount !== undefined) {
    patch.cardAmount = args.cardAmount;
  }
  if (args.cashAmount !== undefined) {
    patch.cashAmount = args.cashAmount;
  }
  if (args.epayAmount !== undefined) {
    patch.epayAmount = args.epayAmount;
  }
  if (args.paidBy !== undefined) {
    patch.paidBy = args.paidBy.trim();
  }
  if (args.notes !== undefined) {
    patch.notes = args.notes.trim();
  }
  return Object.assign(patch, expenseAmountPatch(args, expense));
}

const EXPENSE_CLIENT_REF_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * Optional idempotency key from an offline client. Blank means "no key", so older callers keep
 * today's behavior; anything else must be 1 to 128 URL-safe characters.
 */
function normalizeExpenseClientRef(raw: string | undefined) {
  const value = raw?.trim() ?? "";
  if (!value) {
    return null;
  }
  if (!EXPENSE_CLIENT_REF_PATTERN.test(value)) {
    throw new ConvexError(
      "An expense reference must be 1 to 128 letters, digits, dots, colons, dashes or underscores"
    );
  }
  return value;
}

async function resolveVisibleExpenseJobCard(
  ctx: MutationCtx,
  access: PortalAccess,
  rawJobCardId: string | undefined
) {
  if (!rawJobCardId) {
    return;
  }
  const jobCardId = ctx.db.normalizeId("jobCards", rawJobCardId);
  if (!jobCardId) {
    throw new ConvexError("Invalid Job Card id");
  }
  if (!(await getVisibleJob(ctx, access, jobCardId))) {
    throw new ConvexError("Job Card not found or not assigned to you");
  }
  return jobCardId;
}

/**
 * A `clientRef` marks the tour manager app's offline outbox: a trip expense recorded there needs
 * the trip's app pilot on. The Staff Workspace sends no `clientRef`.
 */
async function requireAppExpensePilot(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards"> | undefined,
  clientRef: string | undefined
) {
  if (!(jobCardId && clientRef?.trim())) {
    return;
  }
  const job = await ctx.db.get("jobCards", jobCardId);
  if (job) {
    requireAppPilotOn(job);
  }
}

/** The expense an earlier create with the same author and key already inserted, if any. */
async function findRetriedExpense(
  ctx: MutationCtx,
  createdBy: string | undefined,
  rawClientRef: string | undefined,
  jobCardId: Id<"jobCards"> | null | undefined
) {
  const clientRef = normalizeExpenseClientRef(rawClientRef);
  if (!clientRef) {
    return { clientRef: undefined, retriedId: null };
  }
  if (!createdBy) {
    // A shared fallback author would let two callers replay each other's expenses.
    throw new ConvexError("An expense reference needs a signed-in staff account");
  }
  const existing = await ctx.db
    .query("expenseEntries")
    .withIndex("by_createdBy_and_clientRef", (q) =>
      q.eq("createdBy", createdBy).eq("clientRef", clientRef)
    )
    .first();
  if (existing && String(existing.jobCardId ?? "") !== String(jobCardId ?? "")) {
    throw new ConvexError("This expense reference was already used for another Job Card");
  }
  return { clientRef, retriedId: existing?._id ?? null };
}

export async function handleCreateExpense(
  ctx: MutationCtx,
  args: {
    amount?: number;
    cardAmount?: number;
    cashAmount?: number;
    category: string;
    clientRef?: string;
    currency?: ExpenseCurrency;
    epayAmount?: number;
    expenseDate?: string;
    jobCardId?: string;
    notes?: string;
    paidBy: string;
    particulars?: string;
    tourManagerName?: string;
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.CREATE_EXPENSES);
  assertDateExists("Expense Date", args.expenseDate);
  if (isExternalTourManagerAccess(access) && !args.jobCardId) {
    // External tour managers record trip expenses only, never office expenses.
    throw new ConvexError("Choose the Job Card this expense belongs to");
  }
  const jobCardId = await resolveVisibleExpenseJobCard(ctx, access, args.jobCardId);
  const { clientRef, retriedId } = await findRetriedExpense(
    ctx,
    access.authUserId,
    args.clientRef,
    jobCardId
  );
  if (retriedId) {
    // A replay writes nothing, so it answers even after the pilot stops: the app learns the
    // expense it already sent was recorded.
    return { id: retriedId };
  }
  await requireAppExpensePilot(ctx, jobCardId, clientRef);
  const now = Date.now();
  const expenseDate = args.expenseDate || indiaCalendarDate(now);
  const hasParts = hasAmountParts(args);
  refuseProblems(
    expenseProblems({ ...args, amount: hasParts ? undefined : args.amount, expenseDate })
  );
  const amount = hasParts ? splitTotal(args) : (args.amount ?? 0);
  const id = await insertWithE2eOwnership(ctx, "expenseEntries", {
    amount,
    approvalStatus: "Pending",
    approvalVersion: 1,
    cardAmount: args.cardAmount ?? 0,
    cashAmount: args.cashAmount ?? 0,
    category: args.category.trim(),
    clientRef,
    createdAt: now,
    createdBy: access.authUserId ?? "unknown",
    currency: args.currency ?? "INR",
    epayAmount: args.epayAmount ?? 0,
    expenseDate,
    jobCardId: jobCardId ?? undefined,
    notes: args.notes?.trim() || "",
    paidBy: args.paidBy.trim(),
    particulars: args.particulars?.trim() || args.notes?.trim() || "",
    proofDigest: "",
    reimbursementStatus: "Not Submitted",
    tourManagerName: args.tourManagerName?.trim() || access.name,
    updatedAt: now,
  });
  await Promise.all([
    createActivity(ctx, access, {
      action: "created",
      entityId: id,
      entityType: "expense",
      message: `${args.category.trim()} expense submitted`,
    }),
    scheduleFinanceMetricSync(ctx, "expenseEntries", id),
  ]);
  return { id };
}

export async function handleUpdateExpense(ctx: MutationCtx, args: UpdateExpenseArgs) {
  const access = await requireAnyPermission(ctx, [
    PERMISSIONS.CREATE_EXPENSES,
    PERMISSIONS.MANAGE_EXPENSES,
    PERMISSIONS.MANAGE_ALL_EXPENSES,
  ]);
  const id = ctx.db.normalizeId("expenseEntries", args.expenseId);
  if (!id) {
    throw new ConvexError("Invalid expense id");
  }
  const expense = await ctx.db.get("expenseEntries", id);
  if (!expense) {
    throw new ConvexError("Expense not found");
  }
  if (expense.approvalStatus === "Approved") {
    throw new ConvexError("Approved expenses cannot be edited");
  }
  await assertExpenseAccess(ctx, access, expense, "mutate");
  if (args.seen && !(await expenseListScope(ctx, access, expense))) {
    // A refusal names stored amounts, so only an expense in this person's own list is compared.
    throw new ConvexError("FORBIDDEN");
  }
  assertStillAsSeen(args, seenExpenseFields(expense));

  refuseWrongEdit(args, expense);
  const patch = buildExpenseUpdatePatch(args, expense);

  const startsOver =
    (hasMaterialExpenseChange(expense, patch) && !(await isUnsentExpenseDraft(ctx, expense))) ||
    (changesExpense(expense, patch) && (await isHandedBackExpense(ctx, expense)));
  if (startsOver) {
    const now = Date.now();
    Object.assign(patch, resetExpenseApprovalPatch(expense, now));
    await invalidatePendingExpenseApprovals(ctx, id, now);
  }

  await patchWithE2eOwnership(ctx, "expenseEntries", id, patch);
  await Promise.all([
    createActivity(ctx, access, {
      action: "updated",
      entityId: id,
      entityType: "expense",
      message: `${(args.category ?? expense.category).trim()} expense updated`,
    }),
    scheduleFinanceMetricSync(ctx, "expenseEntries", id),
  ]);
  return { id };
}

export async function handleRemoveExpense(ctx: MutationCtx, args: { expenseId: string }) {
  const access = await requireAnyPermission(ctx, [
    PERMISSIONS.CREATE_EXPENSES,
    PERMISSIONS.MANAGE_EXPENSES,
    PERMISSIONS.MANAGE_ALL_EXPENSES,
  ]);
  const id = ctx.db.normalizeId("expenseEntries", args.expenseId);
  if (!id) {
    throw new ConvexError("Invalid expense id");
  }
  const expense = await ctx.db.get("expenseEntries", id);
  if (!expense) {
    throw new ConvexError("Expense not found");
  }
  await assertExpenseAccess(ctx, access, expense, "mutate");
  if (!(await isUnsentExpenseDraft(ctx, expense))) {
    throw new ConvexError(
      "This expense was submitted, so it is kept as a record and cannot be deleted."
    );
  }
  await createActivity(ctx, access, {
    action: "deleted",
    entityId: id,
    entityType: "expense",
    message: `${expense.category} expense deleted`,
  });
  let proofStorageId: Id<"_storage"> | null = null;
  if (expense.proofAttachmentId) {
    const proof = await ctx.db.get("attachments", expense.proofAttachmentId);
    if (proof?.storageId) {
      // SAFETY: Legacy attachment rows stored Convex storage IDs as strings before the schema used v.id.
      proofStorageId = proof.storageId as Id<"_storage">;
    }
    if (proof) {
      await ctx.db.delete("attachments", proof._id);
    }
  }
  await deleteEntityNotifications(ctx, "expense", id);
  await discardExpensePartUploads(ctx, id);
  await ctx.db.delete("expenseEntries", id);
  await scheduleFinanceMetricSync(ctx, "expenseEntries", id);
  if (proofStorageId) {
    await ctx.scheduler.runAfter(0, internal.crm.storageReferences.deleteIfUnreferenced, {
      storageId: proofStorageId,
    });
  }
  return { id };
}
