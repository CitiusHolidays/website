import type { PaginationOptions, PaginationResult } from "convex/server";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { OTHER_EXPENSE_CURRENCIES } from "./financeValidators";
import {
  INVOICE_OUTSTANDING_PROJECTION_KEY,
  isInvoiceOutstandingProjectionReady,
} from "./invoiceOutstandingPolicy";
import { getVisibleJob, loadDecidingQuery } from "./jobCardVisibility";
import {
  PERMISSIONS,
  type PortalDateRange,
  requireStaff,
  resolvePortalDateRange,
  shouldApplyCementScope,
} from "./lib";
import { canSeeJobCardRecord } from "./lib/recordScope";
import { aggregateMetric, loadMetricPublicationState, loadMetricTotals } from "./metricAggregates";
import { expenseMetricKey } from "./metricProjection";
import type { MetricValues } from "./metricTypes";
import {
  applyCrmCursorFilters,
  boundedPaginationOptions,
  compactPageItems,
  mapInBoundedBatches,
} from "./paginationPolicy";
import { assertReferenceDate } from "./referenceTimePolicy";

function jobCardCreatedAtRangeQuery(ctx: QueryCtx, dateRange?: PortalDateRange) {
  const range = resolvePortalDateRange(dateRange);
  const query = range
    ? ctx.db
        .query("jobCards")
        .withIndex("by_createdAt", (q) =>
          q.gte("createdAt", range.sinceMs).lte("createdAt", range.untilMs)
        )
    : ctx.db.query("jobCards").withIndex("by_createdAt");
  return query.order("desc");
}

function legacyOutstandingInvoiceQuery(ctx: QueryCtx, dateRange?: PortalDateRange) {
  const range = resolvePortalDateRange(dateRange);
  const query = range
    ? ctx.db
        .query("invoices")
        .withIndex("by_createdAt", (q) =>
          q.gte("createdAt", range.sinceMs).lte("createdAt", range.untilMs)
        )
    : ctx.db.query("invoices").withIndex("by_createdAt");
  return query.filter((q) => q.gt(q.field("balanceAmount"), 0)).order("desc");
}

/** Marks a cursor of the invoices without a due date, which follow the dated ones. */
const UNDATED_CURSOR = "undated|";

function outstandingByDueDateQuery(
  ctx: QueryCtx,
  due: "dated" | "undated",
  dateRange?: PortalDateRange
) {
  const range = resolvePortalDateRange(dateRange);
  const query = ctx.db
    .query("invoices")
    .withIndex("by_hasOutstandingBalance_and_dueDate", (q) => {
      const outstanding = q.eq("hasOutstandingBalance", true);
      // A due date left empty is stored as an empty string, or not at all on older invoices.
      return due === "dated" ? outstanding.gt("dueDate", "") : outstanding.lte("dueDate", "");
    })
    .order("asc");
  return applyCrmCursorFilters(query, {
    createdAtFrom: range?.sinceMs,
    createdAtTo: range?.untilMs,
  });
}

/** Oldest due date first. Invoices without one come last, though the index holds them first. */
async function paginateOutstandingByDueDate(
  ctx: QueryCtx,
  options: PaginationOptions,
  dateRange?: PortalDateRange
): Promise<PaginationResult<Doc<"invoices">>> {
  const withoutMark = (cursor: string) => cursor.slice(UNDATED_CURSOR.length) || null;
  if (options.cursor?.startsWith(UNDATED_CURSOR)) {
    const page = await outstandingByDueDateQuery(ctx, "undated", dateRange).paginate({
      ...options,
      cursor: withoutMark(options.cursor),
      endCursor: options.endCursor ? withoutMark(options.endCursor) : options.endCursor,
    });
    return {
      ...page,
      continueCursor: `${UNDATED_CURSOR}${page.continueCursor}`,
      splitCursor: page.splitCursor ? `${UNDATED_CURSOR}${page.splitCursor}` : page.splitCursor,
    };
  }
  // One function may paginate once, so a list with no due dates at all is found before reading it.
  if (
    options.cursor === null &&
    (await outstandingByDueDateQuery(ctx, "dated", dateRange).first()) === null
  ) {
    const page = await outstandingByDueDateQuery(ctx, "undated", dateRange).paginate(options);
    return {
      continueCursor: `${UNDATED_CURSOR}${page.continueCursor}`,
      isDone: page.isDone,
      page: page.page,
    };
  }
  const page = await outstandingByDueDateQuery(ctx, "dated", dateRange).paginate(options);
  if (
    !page.isDone ||
    (await outstandingByDueDateQuery(ctx, "undated", dateRange).first()) === null
  ) {
    return page;
  }
  // Without a split cursor the client keeps this page whole, so its end never has to be named.
  return { continueCursor: UNDATED_CURSOR, isDone: false, page: page.page };
}

async function outstandingInvoicePage(
  ctx: QueryCtx,
  options: PaginationOptions,
  dateRange?: PortalDateRange
) {
  const readiness = await ctx.db
    .query("invoiceOutstandingProjectionReadiness")
    .withIndex("by_key", (q) => q.eq("key", INVOICE_OUTSTANDING_PROJECTION_KEY))
    .unique();
  // Until every invoice says whether it is outstanding, the due-date index would miss some.
  return isInvoiceOutstandingProjectionReady(readiness)
    ? paginateOutstandingByDueDate(ctx, options, dateRange)
    : legacyOutstandingInvoiceQuery(ctx, dateRange).paginate(options);
}

/** What was spent in each currency but INR, or nothing when all of it was INR. */
function otherCurrencyAmounts(values: MetricValues, metric: string) {
  const amounts = OTHER_EXPENSE_CURRENCIES.map((currency) => ({
    amount: aggregateMetric(values, expenseMetricKey(metric, currency)),
    currency,
  })).filter(({ amount }) => amount !== 0);
  return amounts.length > 0 ? amounts : undefined;
}

export function buildFinanceOverviewFromMetrics(values: MetricValues) {
  const outstanding = aggregateMetric(values, "invoices.outstanding");
  return {
    fundProjections: {
      advancePipeline: Math.round(aggregateMetric(values, "invoices.advancePipeline")),
      expectedCollections: outstanding,
      pendingExpenseApprovals: aggregateMetric(values, "expenseEntries.pendingApproval"),
      pendingExpenseApprovalsOtherCurrencies: otherCurrencyAmounts(
        values,
        "expenseEntries.pendingApproval"
      ),
      pendingReimbursements: aggregateMetric(values, "expenseEntries.pendingReimbursement"),
      pendingReimbursementsOtherCurrencies: otherCurrencyAmounts(
        values,
        "expenseEntries.pendingReimbursement"
      ),
    },
    summary: {
      approvedExpenses: aggregateMetric(values, "expenseEntries.approved"),
      approvedExpensesOtherCurrencies: otherCurrencyAmounts(values, "expenseEntries.approved"),
      clientOutstanding: outstanding,
      totalRevenue: aggregateMetric(values, "invoices.expected"),
    },
  };
}

function outstandingStatus(dueDate: string | undefined, today: string) {
  if (dueDate && dueDate < today) {
    return "Overdue" as const;
  }
  if (dueDate === today) {
    return "Upcoming" as const;
  }
  return "Future" as const;
}

export async function handleGetFinanceOverview(
  ctx: QueryCtx,
  args: { dateRange?: PortalDateRange }
) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_FINANCE);
  const dateRange = args.dateRange ?? undefined;
  const aggregate = await loadMetricTotals(
    ctx,
    shouldApplyCementScope(access) ? "cement" : "all",
    dateRange
  );
  const overview = buildFinanceOverviewFromMetrics(aggregate.complete ? aggregate.values : {});
  return {
    aggregateCoverage: {
      bucketCount: aggregate.bucketCount,
      complete: aggregate.complete,
      dirty: {
        hasPending: aggregate.readiness.dirty.hasPending,
        oldestUpdatedAt: aggregate.readiness.dirty.oldestUpdatedAt
          ? new Date(aggregate.readiness.dirty.oldestUpdatedAt).toISOString()
          : null,
      },
      updatedAt: aggregate.updatedAt ? new Date(aggregate.updatedAt).toISOString() : null,
    },
    ...overview,
  };
}

export async function handleListFinancePnl(
  ctx: QueryCtx,
  args: { dateRange?: PortalDateRange; paginationOpts: PaginationOptions }
) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_FINANCE);
  const dateRange = args.dateRange ?? undefined;
  const [page, publicationState] = await Promise.all([
    jobCardCreatedAtRangeQuery(ctx, dateRange).paginate(
      boundedPaginationOptions(args.paginationOpts)
    ),
    loadMetricPublicationState(ctx),
  ]);
  const rows = await mapInBoundedBatches(page.page, async (job) => {
    if (!canSeeJobCardRecord(access, job, await loadDecidingQuery(ctx, access, job))) {
      return null;
    }
    const aggregate = await loadMetricTotals(ctx, `job:${String(job._id)}`, dateRange, {
      publicationState,
    });
    if (!aggregate.complete) {
      return null;
    }
    const revenue = aggregateMetric(aggregate.values, "invoices.expected");
    const expense = aggregateMetric(aggregate.values, "expenseEntries.approved");
    const profit = revenue - expense;
    return {
      clientName: job.clientName,
      expense,
      expenseOtherCurrencies: otherCurrencyAmounts(aggregate.values, "expenseEntries.approved"),
      id: job._id,
      jobCode: job.jobCode,
      marginPercent: revenue > 0 ? Math.round((profit / revenue) * 100) : 0,
      profit,
      revenue,
    };
  });
  return { ...page, page: compactPageItems(rows) };
}

export async function handleListFinanceOutstanding(
  ctx: QueryCtx,
  args: { dateRange?: PortalDateRange; paginationOpts: PaginationOptions; referenceDate: string }
) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_FINANCE);
  const dateRange = args.dateRange ?? undefined;
  const page = await outstandingInvoicePage(
    ctx,
    boundedPaginationOptions(args.paginationOpts),
    dateRange
  );
  const referenceDate = assertReferenceDate(args.referenceDate);
  const rows = await mapInBoundedBatches(page.page, async (invoice: Doc<"invoices">) => {
    const job = await getVisibleJob(ctx, access, invoice.jobCardId);
    if (!job) {
      return null;
    }
    return {
      clientName: job.clientName ?? "",
      dueAmount: invoice.balanceAmount,
      dueDate: invoice.dueDate ?? "",
      id: invoice._id,
      jobCode: job.jobCode ?? "",
      status: outstandingStatus(invoice.dueDate, referenceDate),
    };
  });
  return { ...page, page: compactPageItems(rows) };
}
