import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { formatMoney } from "../lib/money";
import type { RuntimeObject } from "../lib/runtimeValues";
import { scheduleFinanceMetricSync } from "./financeMetricSync";
import { hasOutstandingInvoiceBalance } from "./invoiceOutstandingPolicy";
import {
  assertDateExists,
  createActivity,
  deleteEntityNotifications,
  PERMISSIONS,
  type PortalAccess,
  requireStaff,
} from "./lib";
import { assertInvoiceHasNoLinkMoney } from "./paymentLinkGuards";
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

/** Everything on an invoice that follows from what it asks for and what has come in. */
function invoiceMoney(expectedAmount: number, receivedAmount: number, previousStatus?: string) {
  const balanceAmount = Math.max(expectedAmount - receivedAmount, 0);
  return {
    balanceAmount,
    expectedAmount,
    hasOutstandingBalance: hasOutstandingInvoiceBalance(balanceAmount),
    receivedAmount,
    status: invoicePaymentStatus(balanceAmount, receivedAmount, previousStatus),
  } satisfies Partial<Doc<"invoices">>;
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
  assertDateExists("Due Date", args.dueDate);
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
  const id = await ctx.db.insert("invoices", {
    ...invoiceMoney(args.expectedAmount, args.receivedAmount ?? 0),
    createdAt: now,
    createdBy: access.authUserId ?? "unknown",
    dueDate: args.dueDate || "",
    generatedAt: now,
    invoiceNumber: args.invoiceNumber.trim(),
    jobCardId,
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

  const patch: RuntimeObject = {
    ...invoiceMoney(
      args.expectedAmount ?? invoice.expectedAmount,
      args.receivedAmount ?? invoice.receivedAmount,
      invoice.status
    ),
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

/** Signed payment notifications arrive with nobody signed in. */
const CASHFREE: PortalAccess = {
  allowed: true,
  email: "",
  name: "Cashfree",
  permissions: [],
  roles: [],
};

function moneyAction(deltaMinor: number, wasOtherCurrency: boolean) {
  if (deltaMinor > 0) {
    return "payment_link_received";
  }
  return wasOtherCurrency ? "payment_link_corrected" : "payment_link_refunded";
}

/**
 * Moves the received amount by exactly `deltaMinor` paise, on top of whatever staff have it at
 * now. A refund never takes it below 0: the part that did not fit (staff had already lowered the
 * amount by hand) is returned, and the activity log says so.
 *
 * `wasOtherCurrency`: the money taken off was never rupees. Nothing is returned then: what staff had
 * already taken off themselves is no refund that still has to be looked at.
 */
export async function applyPaymentLinkMoney(
  ctx: MutationCtx,
  {
    deltaMinor,
    invoiceId,
    linkId,
    wasOtherCurrency,
  }: {
    deltaMinor: number;
    invoiceId: Id<"invoices">;
    linkId: string;
    wasOtherCurrency: boolean;
  }
) {
  const invoice = await ctx.db.get("invoices", invoiceId);
  if (!invoice) {
    // Only an invoice without link money can be deleted, so this is a late payment on a closed
    // link. The link's own row keeps the amount.
    console.error(`Payment link ${linkId} received money for a deleted invoice`);
    return wasOtherCurrency ? 0 : Math.max(0, -deltaMinor);
  }
  const wantedMinor = Math.round(invoice.receivedAmount * 100) + deltaMinor;
  const receivedAmount = Math.max(0, wantedMinor) / 100;
  const unappliedMinor = Math.max(0, -wantedMinor);
  await ctx.db.patch("invoices", invoiceId, {
    ...invoiceMoney(invoice.expectedAmount, receivedAmount, invoice.status),
    updatedAt: Date.now(),
  });
  const amount = formatMoney(Math.abs(deltaMinor) / 100);
  const lowered = wasOtherCurrency
    ? `${amount} taken off again: the customer paid the link in another currency`
    : `${amount} refunded on a payment link`;
  const change = deltaMinor > 0 ? `${amount} received by payment link` : lowered;
  const unapplied =
    unappliedMinor > 0
      ? `. ${formatMoney(unappliedMinor / 100)} of it was already off the received amount, so check the invoice`
      : "";
  await Promise.all([
    createActivity(ctx, CASHFREE, {
      action: moneyAction(deltaMinor, wasOtherCurrency),
      entityId: invoiceId,
      entityType: "invoice",
      message: `${invoice.invoiceNumber}: ${change}${unapplied}`,
      metadata: { deltaMinor, linkId, unappliedMinor },
    }),
    scheduleFinanceMetricSync(ctx, "invoices", invoiceId),
  ]);
  return wasOtherCurrency ? 0 : unappliedMinor;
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
  await assertInvoiceHasNoLinkMoney(ctx, invoiceId);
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
