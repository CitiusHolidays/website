import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { resolveContractingPipelineColumn } from "./contractingPipelinePolicy";
import {
  GROUP_TABLES,
  type LedTrips,
  loadGroupTables,
  loadLedTrips,
  loadOwnSummaryRows,
  narrowToOwnGroups,
  type OwnGroups,
  readsOwnRows,
  type SummaryPages,
  type SummarySource,
  type SummaryTable,
  totalsFromShortTables,
} from "./dashboardOwnRows";
import { hasOutstandingInvoiceBalance } from "./invoiceOutstandingPolicy";
import { getVisibleJob } from "./jobCardVisibility";
import {
  applyPortalRecordScope,
  canSeeQueryRecord,
  filterRecordsByDateRange,
  PERMISSIONS,
  type PortalAccess,
  type PortalDateRange,
  resolvePortalDateRange,
} from "./lib";
import { canSeeEveryJobCard } from "./lib/recordScope";
import {
  loadCreatedAtSnapshotRows,
  OPERATIONAL_DETAIL_LIMIT,
  OPERATIONAL_RELATION_LIMIT,
} from "./operationalSnapshots";
import { applyCrmCreatedAtIndexRange, mapInBoundedBatches } from "./paginationPolicy";
import { readJobCardQueue } from "./queryReads";
import { IST_OFFSET_MS } from "./referenceTimePolicy";

interface SnapshotOptions {
  needsFallbackRows: boolean;
  /** Invoices due before this day are overdue. */
  nowDate: string;
  storedTotalsReady: boolean;
}

const isFull = (rows: unknown[]) => rows.length >= OPERATIONAL_DETAIL_LIMIT;

const newestFirst = <Row extends { _creationTime: number; createdAt: number }>(rows: Row[]) =>
  rows.sort((a, b) => b.createdAt - a.createdAt || b._creationTime - a._creationTime);

/** Only requests that wait for a decision are counted or listed, so only those are read. */
async function loadPendingApprovals(ctx: QueryCtx, dateRange: PortalDateRange | undefined) {
  if (resolvePortalDateRange(dateRange)) {
    return await loadCreatedAtSnapshotRows(ctx, "approvalRequests", dateRange);
  }
  return newestFirst(
    await ctx.db
      .query("approvalRequests")
      .withIndex("by_status", (q) => q.eq("status", "Pending"))
      .order("desc")
      .take(OPERATIONAL_DETAIL_LIMIT)
  );
}

/** Unpaid invoices past their due date, however old. Invoices from before the flag carry none. */
async function walkOverdueInvoices(ctx: QueryCtx, nowDate: string) {
  const walks = await Promise.all(
    [true, undefined].map((outstanding) =>
      ctx.db
        .query("invoices")
        .withIndex("by_hasOutstandingBalance_and_dueDate", (q) =>
          q.eq("hasOutstandingBalance", outstanding).gt("dueDate", "").lt("dueDate", nowDate)
        )
        .order("asc")
        .take(OPERATIONAL_DETAIL_LIMIT)
    )
  );
  return { full: walks.some(isFull), rows: walks.flat() };
}

/**
 * The invoices the totals add up, and those past their due date. With stored totals only the overdue
 * ones are read. The newest page is read as well when the totals need it, or when there are too many
 * overdue invoices to read them all, so the newest of those are still listed.
 */
async function loadInvoices(
  ctx: QueryCtx,
  dateRange: PortalDateRange | undefined,
  { needsFallbackRows, nowDate }: SnapshotOptions
) {
  const loadNewest = () => loadCreatedAtSnapshotRows(ctx, "invoices", dateRange);
  if (needsFallbackRows || resolvePortalDateRange(dateRange)) {
    const invoices = await loadNewest();
    const older =
      isFull(invoices) && !resolvePortalDateRange(dateRange)
        ? (await walkOverdueInvoices(ctx, nowDate)).rows
        : [];
    return { invoices, overdue: [...invoices, ...older] };
  }
  const overdue = await walkOverdueInvoices(ctx, nowDate);
  return {
    invoices: [],
    overdue: overdue.full ? [...overdue.rows, ...(await loadNewest())] : overdue.rows,
  };
}

/**
 * The overdue invoices on Job Cards the reader may open, and those Job Cards. `readOlder` looks up a
 * Job Card that is not among the ones already read, since a full page can miss it.
 */
async function openOverdueInvoices(
  ctx: QueryCtx,
  access: PortalAccess,
  candidates: Doc<"invoices">[],
  {
    jobCards,
    nowDate,
    readOlder,
  }: { jobCards: Doc<"jobCards">[]; nowDate: string; readOlder: boolean }
) {
  if (!access.permissions.includes(PERMISSIONS.VIEW_JOB_CARDS)) {
    return { invoices: [], jobCards: [] };
  }
  const overdue = newestFirst([
    ...new Map(
      candidates
        .filter(
          ({ balanceAmount, dueDate }) =>
            hasOutstandingInvoiceBalance(balanceAmount) && dueDate && dueDate < nowDate
        )
        .map((invoice) => [invoice._id, invoice])
    ).values(),
  ]);
  const opened = new Map<Id<"jobCards">, Doc<"jobCards">>(jobCards.map((job) => [job._id, job]));
  const unread = new Set(overdue.map(({ jobCardId }) => jobCardId).filter((id) => !opened.has(id)));
  const older = readOlder
    ? await mapInBoundedBatches([...unread], (id) => getVisibleJob(ctx, access, id))
    : [];
  for (const job of older) {
    if (job) {
      opened.set(job._id, job);
    }
  }
  return {
    invoices: overdue.filter(({ jobCardId }) => opened.has(jobCardId)),
    jobCards: [...opened.values()],
  };
}

const loadJobCardPage = async (
  ctx: QueryCtx,
  access: PortalAccess,
  dateRange: PortalDateRange | undefined
) =>
  access.permissions.includes(PERMISSIONS.VIEW_JOB_CARDS)
    ? await loadCreatedAtSnapshotRows(ctx, "jobCards", dateRange)
    : [];

async function loadNewestPages(
  ctx: QueryCtx,
  access: PortalAccess,
  dateRange: PortalDateRange | undefined,
  options: SnapshotOptions,
  led: LedTrips | null
) {
  const { needsFallbackRows, storedTotalsReady } = options;
  const can = (permission: string) => access.permissions.includes(permission);
  const fallback = (permission: string) => needsFallbackRows && can(permission);
  const groupFallback = (permission: string) =>
    (needsFallbackRows || led?.needsGroupRows) && can(permission);
  const [
    queries,
    proposals,
    jobCards,
    tickets,
    travellers,
    visas,
    { invoices, overdue },
    approvals,
    proposalQueryLinks,
  ] = await Promise.all([
    can(PERMISSIONS.VIEW_QUERIES) ? loadCreatedAtSnapshotRows(ctx, "queries", dateRange) : [],
    fallback(PERMISSIONS.VIEW_PROPOSALS)
      ? loadCreatedAtSnapshotRows(ctx, "proposals", dateRange)
      : [],
    led?.jobCards ?? loadJobCardPage(ctx, access, dateRange),
    can(PERMISSIONS.VIEW_TICKETING) ? loadCreatedAtSnapshotRows(ctx, "tickets", dateRange) : [],
    groupFallback(PERMISSIONS.VIEW_TRAVELLERS)
      ? loadCreatedAtSnapshotRows(ctx, "travellers", dateRange)
      : [],
    groupFallback(PERMISSIONS.VIEW_VISA)
      ? loadCreatedAtSnapshotRows(ctx, "visaRecords", dateRange)
      : [],
    can(PERMISSIONS.VIEW_FINANCE)
      ? loadInvoices(ctx, dateRange, options)
      : { invoices: [], overdue: [] },
    can(PERMISSIONS.VIEW_APPROVALS) ? loadPendingApprovals(ctx, dateRange) : [],
    fallback(PERMISSIONS.VIEW_PROPOSALS) && can(PERMISSIONS.VIEW_QUERIES)
      ? ctx.db.query("proposalQueryLinks").take(OPERATIONAL_RELATION_LIMIT)
      : [],
  ]);
  const pages: SummaryPages = {
    approvals,
    invoices,
    jobCards,
    proposals,
    queries,
    tickets,
    travellers,
    visas,
  };
  const source: SummarySource = {
    dateRange,
    full: {
      approvals: isFull(approvals),
      invoices: isFull(invoices),
      jobCards: isFull(jobCards),
      proposals: isFull(proposals),
      queries: isFull(queries),
      tickets: isFull(tickets),
      travellers: isFull(travellers),
      visas: isFull(visas),
    },
    links: {
      full: proposalQueryLinks.length >= OPERATIONAL_RELATION_LIMIT,
      rows: proposalQueryLinks,
    },
    pages,
    storedTotalsReady,
  };
  return { overdue, source };
}

/**
 * Confirmed orders that wait for a Job Card, as the queue page lists them. That page starts and ends
 * a period on the day in India.
 */
async function loadOrdersWithoutJobCard(
  ctx: QueryCtx,
  access: PortalAccess,
  dateRange: PortalDateRange | undefined
) {
  if (!access.permissions.includes(PERMISSIONS.MANAGE_JOB_CARDS)) {
    return { complete: true, rows: [] };
  }
  const period = resolvePortalDateRange(dateRange);
  return await readJobCardQueue(ctx, access, {
    createdAtFrom: period && dateRange?.from ? period.sinceMs - IST_OFFSET_MS : undefined,
    createdAtTo: period && dateRange?.to ? period.untilMs - IST_OFFSET_MS : undefined,
  });
}

const COSTING_STATUSES = ["Query Received", "Proposal in progress"] as const;
/** The most older rows of each status that are read behind a full newest page. */
const OLDER_COSTING_LIMIT = 100;

const isWithContracting = (query: Doc<"queries">) =>
  COSTING_STATUSES.some((status) => status === resolveContractingPipelineColumn(query));

/** Queries that wait in Contracting, for a reader of the newest page: its rows and the older ones. */
async function countWithContracting(
  ctx: QueryCtx,
  access: PortalAccess,
  { dateRange, full, pages }: SummarySource
) {
  if (!access.permissions.includes(PERMISSIONS.VIEW_CONTRACTING)) {
    return { complete: true, total: 0 };
  }
  const [oldest] = pages.queries.slice(-1);
  const older =
    full.queries && oldest
      ? await Promise.all(
          COSTING_STATUSES.map((status) =>
            ctx.db
              .query("queries")
              .withIndex("by_contractingStatus_and_createdAt", (q) =>
                applyCrmCreatedAtIndexRange(q.eq("contractingStatus", status), {
                  createdAtFrom: resolvePortalDateRange(dateRange)?.sinceMs,
                  createdAtTo: oldest.createdAt,
                })
              )
              .order("desc")
              .take(OLDER_COSTING_LIMIT + 1)
          )
        )
      : [];
  const waiting = new Set(
    [...pages.queries, ...older.flatMap((rows) => rows.slice(0, OLDER_COSTING_LIMIT))]
      .filter((row) => isWithContracting(row) && canSeeQueryRecord(access, row))
      .map((row) => row._id)
  );
  return {
    complete: older.every((rows) => rows.length <= OLDER_COSTING_LIMIT),
    total: waiting.size,
  };
}

const NO_GROUPS: OwnGroups = new Map();

/** Readers whose totals come from stored values, or who read company-wide records. */
async function readNewestRows(
  ctx: QueryCtx,
  access: PortalAccess,
  { full, links, pages }: SummarySource,
  led: LedTrips | null
) {
  // A Job Card or proposal can be the reader's through a query that was not read.
  const throughQuery = (permission: string) =>
    full.queries && access.permissions.includes(permission);
  const short = {
    ...full,
    jobCards: full.jobCards || throughQuery(PERMISSIONS.VIEW_JOB_CARDS),
    proposals: full.proposals || throughQuery(PERMISSIONS.VIEW_PROPOSALS),
  } satisfies Record<SummaryTable, boolean>;
  const scoped = applyPortalRecordScope(access, { ...pages, proposalQueryLinks: links.rows });
  if (!led?.needsGroupRows) {
    return { groups: NO_GROUPS, jobCardTotals: null, scoped, short };
  }
  // Only these rows look past the page of Job Cards. Every other figure keeps to it.
  const own = await loadGroupTables(ctx, access, pages, led);
  return {
    groups: own.groups,
    jobCardTotals: null,
    scoped: { ...scoped, ...own.rows },
    short: {
      ...short,
      tickets: short.tickets || own.short,
      travellers: short.travellers || own.short,
      visas: short.visas || own.short,
    },
  };
}

export async function loadDashboardSummarySnapshot(
  ctx: QueryCtx,
  access: PortalAccess,
  dateRange: PortalDateRange | undefined,
  options: SnapshotOptions
) {
  const can = (permission: string) => access.permissions.includes(permission);
  const led = await loadLedTrips(ctx, access, () => loadJobCardPage(ctx, access, dateRange));
  const needsGroupRows = led?.needsGroupRows ?? false;
  const [{ overdue, source }, waitingOrders] = await Promise.all([
    loadNewestPages(ctx, access, dateRange, options, led),
    loadOrdersWithoutJobCard(ctx, access, dateRange),
  ]);
  const ownRows = readsOwnRows(access);
  const own = ownRows
    ? await loadOwnSummaryRows(ctx, access, source)
    : await readNewestRows(ctx, access, source, led);
  const { groups, jobCardTotals, short } = own;
  const scoped = await narrowToOwnGroups(ctx, groups, own.scoped);
  const jobCards = filterRecordsByDateRange(scoped.jobCards, dateRange);
  const queries = filterRecordsByDateRange(scoped.queries, dateRange);
  const withContracting = ownRows
    ? { complete: !short.queries, total: queries.filter(isWithContracting).length }
    : await countWithContracting(ctx, access, source);
  const fromRows = (table: SummaryTable) =>
    options.needsFallbackRows || (needsGroupRows && GROUP_TABLES.includes(table));
  const partialTotals = totalsFromShortTables(short, fromRows);
  // No stored total has the travel dates, so departures are always counted from the newest page.
  const departuresShort =
    can(PERMISSIONS.VIEW_JOB_CARDS) &&
    (source.full.jobCards || (short.jobCards && !canSeeEveryJobCard(access)));
  if (departuresShort && !options.needsFallbackRows) {
    partialTotals.push("departures30d");
  }
  if (can(PERMISSIONS.VIEW_CONTRACTING) && !withContracting.complete) {
    partialTotals.push("proposalsWithContracting");
  }
  if (!waitingOrders.complete) {
    partialTotals.push("jobCardsPending");
  }
  return {
    approvals: filterRecordsByDateRange(source.pages.approvals, dateRange),
    /** Of these Job Cards the reader has only some groups. */
    groups,
    invoices: filterRecordsByDateRange(scoped.invoices, dateRange),
    jobCards,
    jobCardsPending: waitingOrders.rows.length,
    /** Stored ticket and traveller totals of the reader's own Job Cards, when they are used. */
    jobCardTotals,
    /** Tickets, travellers and visas are counted from rows, never from the department's totals. */
    needsGroupRows,
    /**
     * The orders named as waiting for a Job Card. The queue knows every Job Card, while the newest
     * pages would also name an order whose Job Card is older than they reach.
     */
    ordersToOpen:
      can(PERMISSIONS.MANAGE_JOB_CARDS) && can(PERMISSIONS.VIEW_QUERIES)
        ? { jobCards: [], queries: waitingOrders.rows }
        : { jobCards, queries },
    overdue: await openOverdueInvoices(ctx, access, overdue, {
      jobCards,
      nowDate: options.nowDate,
      readOlder:
        resolvePortalDateRange(dateRange) === null && (source.full.jobCards || source.full.queries),
    }),
    /** A total is named here when older rows of its kind may be missing from it. */
    partialTotals,
    proposals: filterRecordsByDateRange(scoped.proposals, dateRange),
    queries,
    tickets: filterRecordsByDateRange(scoped.tickets, dateRange),
    travellers: filterRecordsByDateRange(scoped.travellers, dateRange),
    visas: filterRecordsByDateRange(scoped.visas, dateRange),
    withContracting: withContracting.total,
  };
}
