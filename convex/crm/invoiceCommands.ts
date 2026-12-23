import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { RuntimeObject } from "../lib/runtimeValues";
import { scheduleFinanceMetricSync } from "./financeMetricSync";
import { hasOutstandingInvoiceBalance } from "./invoiceOutstandingPolicy";
import { createActivity, deleteEntityNotifications, PERMISSIONS, requireStaff } from "./lib";
import { assertStillAsSeen, type SeenValues, seenDate, seenMoney, seenText } from "./seenValues";
import { assertInGroup, loadWritableJob, requireWritableJob } from "./tourManagerGroupScope";

function invoicePaymentStatus(
  balanceAmount: number,
  receivedAmount: number,
  previousStatus?: string
) {
  if (balanceAmount === 0) {
    return "Paid";
  }
  if (receivedAmount > 0) {
    return "Part Paid";
  }
  if (previousStatus === "Draft") {
    return "Draft";
  }
  return "Generated";
}

export async function handleCreateInvoice(
  ctx: MutationCtx,
  args: {
    dueDate?: string;
    expectedAmount: number;
    invoiceNumber: string;
    jobCardId: string;
    receivedAmount?: number;
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_FINANCE);
  const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
  if (!jobCardId) {
    throw new ConvexError("Invalid Job Card id");
  }
  const writable = await loadWritableJob(ctx, access, jobCardId);
  if (!writable) {
    throw new ConvexError("Job Card not found or not assigned to you");
  }
  // An invoice names no group: it bills the whole trip.
  assertInGroup(writable.scope, {});
  const now = Date.now();
  const receivedAmount = args.receivedAmount ?? 0;
  const balanceAmount = Math.max(args.expectedAmount - receivedAmount, 0);
  const id = await ctx.db.insert("invoices", {
    balanceAmount,
    createdAt: now,
    createdBy: access.authUserId ?? "unknown",
    dueDate: args.dueDate || "",
    expectedAmount: args.expectedAmount,
    generatedAt: now,
    hasOutstandingBalance: hasOutstandingInvoiceBalance(balanceAmount),
    invoiceNumber: args.invoiceNumber.trim(),
    jobCardId,
    receivedAmount,
    status: invoicePaymentStatus(balanceAmount, receivedAmount),
    updatedAt: now,
  });
  await Promise.all([
    createActivity(ctx, access, {
      action: "created",
      entityId: id,
      entityType: "invoice",
      message: `${args.invoiceNumber.trim()} invoice generated`,
    }),
    scheduleFinanceMetricSync(ctx, "invoices", id),
  ]);
  return { id };
}

export async function handleUpdateInvoice(
  ctx: MutationCtx,
  args: {
    dueDate?: string;
    expectedAmount?: number;
    invoiceId: string;
    invoiceNumber?: string;
    receivedAmount?: number;
    seen?: SeenValues;
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_FINANCE);
  const invoiceId = ctx.db.normalizeId("invoices", args.invoiceId);
  if (!invoiceId) {
    throw new ConvexError("Invalid invoice id");
  }
  const invoice = await ctx.db.get("invoices", invoiceId);
  if (!invoice) {
    throw new ConvexError("Invoice not found");
  }
  const { scope } = await requireWritableJob(ctx, access, invoice.jobCardId);
  assertInGroup(scope, {});
  if (args.invoiceNumber !== undefined && !args.invoiceNumber.trim()) {
    throw new ConvexError("Invoice number is required");
  }
  assertStillAsSeen(args, {
    dueDate: seenDate("Due Date", invoice.dueDate),
    expectedAmount: seenMoney("Expected Amount", invoice.expectedAmount),
    invoiceNumber: seenText("Invoice Number", invoice.invoiceNumber),
    receivedAmount: seenMoney("Received Amount", invoice.receivedAmount),
  });

  const expectedAmount = args.expectedAmount ?? invoice.expectedAmount;
  const receivedAmount = args.receivedAmount ?? invoice.receivedAmount;
  const balanceAmount = Math.max(expectedAmount - receivedAmount, 0);
  const patch: RuntimeObject = {
    balanceAmount,
    expectedAmount,
    hasOutstandingBalance: hasOutstandingInvoiceBalance(balanceAmount),
    receivedAmount,
    status: invoicePaymentStatus(balanceAmount, receivedAmount, invoice.status),
    updatedAt: Date.now(),
  };
  if (args.invoiceNumber !== undefined) {
    patch.invoiceNumber = args.invoiceNumber.trim();
  }
  if (args.dueDate !== undefined) {
    patch.dueDate = args.dueDate;
  }

  await ctx.db.patch("invoices", invoiceId, patch);
  await Promise.all([
    createActivity(ctx, access, {
      action: "updated",
      entityId: invoiceId,
      entityType: "invoice",
      message: `${(args.invoiceNumber ?? invoice.invoiceNumber).trim()} invoice updated`,
    }),
    scheduleFinanceMetricSync(ctx, "invoices", invoiceId),
  ]);
  return { id: invoiceId };
}

export async function handleRemoveInvoice(ctx: MutationCtx, args: { invoiceId: string }) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_FINANCE);
  const invoiceId = ctx.db.normalizeId("invoices", args.invoiceId);
  if (!invoiceId) {
    throw new ConvexError("Invalid invoice id");
  }
  const invoice = await ctx.db.get("invoices", invoiceId);
  if (!invoice) {
    throw new ConvexError("Invoice not found");
  }
  const { scope } = await requireWritableJob(ctx, access, invoice.jobCardId);
  assertInGroup(scope, {});
  await Promise.all([
    createActivity(ctx, access, {
      action: "deleted",
      entityId: invoiceId,
      entityType: "invoice",
      message: `${invoice.invoiceNumber} invoice deleted`,
    }),
    deleteEntityNotifications(ctx, "invoice", invoiceId),
    ctx.db.delete("invoices", invoiceId),
    scheduleFinanceMetricSync(ctx, "invoices", invoiceId),
  ]);
  return { id: invoiceId };
}
