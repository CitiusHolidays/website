import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { FIRST_DUE_DATE, listSet } from "./figureLists";
import { invoiceActionFlags } from "./invoiceActions";
import { getVisibleJob } from "./jobCardVisibility";
import { PERMISSIONS, type PortalAccess, requireStaff } from "./lib";
import {
  applyCrmCreatedAtIndexRange,
  applyCrmCursorFilters,
  type boundedPaginationOptions,
  compactPageItems,
  mapInBoundedBatches,
  paginateRanges,
} from "./paginationPolicy";
import { assertReferenceDate } from "./referenceTimePolicy";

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
    ...(await invoiceActionFlags(ctx, access, invoice)),
    balanceAmount: invoice.balanceAmount,
    clientName: job.clientName ?? "",
    createdAt: new Date(invoice.createdAt).toISOString(),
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

interface InvoiceListFilters {
  createdAtFrom?: number;
  createdAtTo?: number;
  jobCardId?: string;
  /** The reader's own day, YYYY-MM-DD, which "overdue" is measured by. */
  referenceDate?: string;
  show?: "overdue" | "unpaid";
  status?: string;
}

function invoiceListRanges(ctx: QueryCtx, args: InvoiceListFilters) {
  const equals = { jobCardId: args.jobCardId, status: args.status };
  const invoices = () => ctx.db.query("invoices");
  if (args.show === "overdue") {
    const today = assertReferenceDate(args.referenceDate ?? "");
    return [true, undefined].map((outstanding) =>
      applyCrmCursorFilters(
        invoices()
          .withIndex("by_hasOutstandingBalance_and_dueDate", (q) =>
            q
              .eq("hasOutstandingBalance", outstanding)
              .gte("dueDate", FIRST_DUE_DATE)
              .lt("dueDate", today)
          )
          .order("asc"),
        { createdAtFrom: args.createdAtFrom, createdAtTo: args.createdAtTo, equals }
      )
    );
  }
  if (args.show === "unpaid") {
    // Invoices from before the balance flag carry none; their balance decides below.
    return [true, undefined].map((outstanding) =>
      applyCrmCursorFilters(
        invoices()
          .withIndex("by_hasOutstandingBalance_and_createdAt", (q) =>
            applyCrmCreatedAtIndexRange(q.eq("hasOutstandingBalance", outstanding), args)
          )
          .order("desc"),
        { equals }
      )
    );
  }
  return [
    applyCrmCursorFilters(
      invoices()
        .withIndex("by_createdAt", (q) => applyCrmCreatedAtIndexRange(q, args))
        .order("desc"),
      { equals }
    ),
  ];
}

export async function handleListInvoices(
  ctx: QueryCtx,
  args: InvoiceListFilters & {
    paginationOpts: Parameters<typeof boundedPaginationOptions>[0];
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_FINANCE);
  const page = await paginateRanges(invoiceListRanges(ctx, args), args.paginationOpts);
  const set = listSet("invoices", args.show);
  const rows = await mapInBoundedBatches(page.page, async (invoice) =>
    set && !set.holds(invoice, args.referenceDate ?? "")
      ? null
      : await presentInvoiceListRow(ctx, access, invoice)
  );
  return { ...page, page: compactPageItems(rows) };
}
