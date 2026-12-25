import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { getVisibleJob } from "./jobCardVisibility";
import { PERMISSIONS, type PortalAccess, requireStaff } from "./lib";
import {
  applyCrmCursorFilters,
  boundedPaginationOptions,
  compactPageItems,
  mapInBoundedBatches,
} from "./paginationPolicy";

/** An invoice as the lists show it, or null for a person who may not see its Job Card. */
async function presentInvoiceListRow(
  ctx: QueryCtx,
  access: PortalAccess,
  invoice: Doc<"invoices">
) {
  const job = await getVisibleJob(ctx, access, invoice.jobCardId);
  if (!job) {
    return null;
  }
  return {
    balanceAmount: invoice.balanceAmount,
    clientName: job.clientName ?? "",
    dueDate: invoice.dueDate ?? "",
    expectedAmount: invoice.expectedAmount,
    generatedAt: invoice.generatedAt ? new Date(invoice.generatedAt).toISOString() : null,
    id: invoice._id,
    invoiceNumber: invoice.invoiceNumber,
    jobCardId: invoice.jobCardId,
    jobCode: job.jobCode ?? "",
    receivedAmount: invoice.receivedAmount,
    status: invoice.status,
  };
}

export async function handleGetInvoiceListRow(ctx: QueryCtx, args: { invoiceId: string }) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_FINANCE);
  const invoiceId = ctx.db.normalizeId("invoices", args.invoiceId);
  const invoice = invoiceId ? await ctx.db.get("invoices", invoiceId) : null;
  return invoice ? await presentInvoiceListRow(ctx, access, invoice) : null;
}

export async function handleListInvoices(
  ctx: QueryCtx,
  args: {
    jobCardId?: string;
    paginationOpts: Parameters<typeof boundedPaginationOptions>[0];
    status?: string;
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_FINANCE);
  const page = await applyCrmCursorFilters(
    ctx.db.query("invoices").withIndex("by_createdAt").order("desc"),
    { equals: { jobCardId: args.jobCardId, status: args.status } }
  ).paginate(boundedPaginationOptions(args.paginationOpts));
  const rows = await mapInBoundedBatches(page.page, (invoice) =>
    presentInvoiceListRow(ctx, access, invoice)
  );
  return { ...page, page: compactPageItems(rows) };
}
