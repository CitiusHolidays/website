import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { loadOwnJobCards, withUnindexedJobCards } from "./dashboardOwnRows";
import { getVisibleJob } from "./jobCardVisibility";
import {
  canSeeAllCementRecords,
  filterRecordsByDateRange,
  PERMISSIONS,
  type PortalAccess,
  type PortalDateRange,
  requireStaff,
  resolvePortalDateRange,
  shouldApplyCementScope,
} from "./lib";
import { canSeeEveryJobCard } from "./lib/recordScope";
import { aggregateMetric, loadMetricTotals, sumMetricScopes } from "./metricAggregates";
import { buildMetricValues, mergeValues } from "./metricProjection";
import type { MetricValues } from "./metricTypes";
import { compactPageItems, mapInBoundedBatches } from "./paginationPolicy";
import { assertReferenceNow } from "./referenceTimePolicy";
import { publicTicket } from "./ticketingPresentation";
import {
  createTravellerScopeReader,
  type TravellerGroupScope,
  travellerInGroupScope,
} from "./tourManagerGroupScope";

const DEFAULT_WORK_WINDOW_DAYS = 120;
const SOURCE_ROW_LIMIT = 120;
const PREVIEW_LIMIT = 8;
/** Tickets read of one Job Card to count those of one group. */
const GROUP_TICKET_LIMIT = 500;

interface DashboardArgs {
  dateRange?: PortalDateRange;
  referenceNow: number;
}

/** The stored total that counts exactly the Job Cards this person may open, if there is one. */
function ticketingMetricScope(access: PortalAccess) {
  if (canSeeAllCementRecords(access)) {
    return "cement";
  }
  return canSeeEveryJobCard(access) ? "all" : null;
}

/** The tickets of a Job Card of which the person leads only some groups. Its PNRs are open whole. */
async function countGroupTickets(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  scope: TravellerGroupScope,
  dateRange: PortalDateRange | undefined
) {
  const rows = await ctx.db
    .query("tickets")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(GROUP_TICKET_LIMIT + 1);
  const own = await mapInBoundedBatches(
    filterRecordsByDateRange(rows, dateRange),
    async (ticket) => {
      const traveller = ticket.travellerId
        ? await ctx.db.get("travellers", ticket.travellerId)
        : null;
      return travellerInGroupScope(scope, traveller ?? {}) ? ticket : null;
    }
  );
  const values: MetricValues = {};
  for (const ticket of compactPageItems(own)) {
    mergeValues(values, buildMetricValues("tickets", ticket));
  }
  return { complete: rows.length <= GROUP_TICKET_LIMIT, values };
}

/**
 * The stored totals that add up to these Job Cards. Those whose ticketing the person owns have one total
 * together; every other Job Card has its own.
 */
function ownMetricScopes(access: PortalAccess, jobCards: Doc<"jobCards">[]) {
  const { staffId } = access;
  // A Cement role opens only the Cement ones of those, and that total has them all.
  const isInOwnerTotal = (job: Doc<"jobCards">) =>
    Boolean(staffId) && job.ticketingOwnerId === staffId && !shouldApplyCementScope(access);
  const others = jobCards.filter((job) => !isInOwnerTotal(job)).map((job) => `job:${job._id}`);
  return others.length < jobCards.length ? [`ticketing:${staffId}`, ...others] : others;
}

/**
 * The totals of somebody who opens only some Job Cards: those Job Cards' own stored totals added up, so
 * they count the tickets and PNRs the lists show. `complete` is false when not all could be counted.
 */
async function loadOwnTotals(
  ctx: QueryCtx,
  access: PortalAccess,
  dateRange: PortalDateRange | undefined,
  newest: ReturnType<typeof loadNewestWork>
) {
  const [indexed, { visible }] = await Promise.all([loadOwnJobCards(ctx, access), newest]);
  const met = new Set<string>(indexed?.jobCards.map((job) => job._id));
  const missesSome = [...visible.visibleJobs.keys()].some((id) => !met.has(id));
  const own = indexed && missesSome ? await withUnindexedJobCards(ctx, access, indexed) : indexed;
  if (!own) {
    return { complete: false, values: {} };
  }
  const { groups, jobCards } = own;
  const scopes = ownMetricScopes(access, jobCards);
  const values = await sumMetricScopes(ctx, scopes, dateRange);
  const led = jobCards.flatMap((job) => {
    const scope = groups.get(job._id);
    return scope ? [{ id: job._id, scope }] : [];
  });
  const counted = await mapInBoundedBatches(led, async ({ id, scope }) => ({
    stored: await sumMetricScopes(ctx, [`job:${id}`], dateRange),
    ...(await countGroupTickets(ctx, id, scope, dateRange)),
  }));
  for (const { stored, values: ownValues } of counted) {
    const wholeTickets = Object.fromEntries(
      Object.entries(stored).filter(([key]) => key.startsWith("tickets."))
    );
    mergeValues(values, wholeTickets, -1);
    mergeValues(values, ownValues);
  }
  return { complete: counted.every(({ complete }) => complete), values };
}

function dashboardWorkRange(dateRange: PortalDateRange | undefined, referenceNow: number) {
  return (
    resolvePortalDateRange(dateRange) ?? {
      sinceMs: referenceNow - DEFAULT_WORK_WINDOW_DAYS * 24 * 60 * 60 * 1000,
      untilMs: referenceNow,
    }
  );
}

function dashboardTotals(values: MetricValues) {
  return {
    attention: aggregateMetric(values, "tickets.attention"),
    cancelled: aggregateMetric(values, "tickets.status.Cancelled"),
    fitTickets: aggregateMetric(values, "tickets.type.FIT Ticket"),
    groupTickets: aggregateMetric(values, "tickets.type.Group Ticket"),
    issued: aggregateMetric(values, "tickets.issued"),
    issuedSeats: aggregateMetric(values, "pnrs.issuedSeats"),
    pending: aggregateMetric(values, "tickets.pending"),
    pnrCount: aggregateMetric(values, "pnrs.count"),
    refunded: aggregateMetric(values, "tickets.status.Refunded"),
    totalSeats: aggregateMetric(values, "pnrs.totalSeats"),
  };
}

async function boundedTicketRowsByCreatedAt(
  ctx: Pick<QueryCtx, "db">,
  range: { sinceMs: number; untilMs: number }
) {
  return await ctx.db
    .query("tickets")
    .withIndex("by_createdAt", (q) =>
      q.gte("createdAt", range.sinceMs).lte("createdAt", range.untilMs)
    )
    .order("desc")
    .take(SOURCE_ROW_LIMIT + 1);
}

async function boundedPnrRowsByCreatedAt(
  ctx: Pick<QueryCtx, "db">,
  range: { sinceMs: number; untilMs: number }
) {
  return await ctx.db
    .query("pnrs")
    .withIndex("by_createdAt", (q) =>
      q.gte("createdAt", range.sinceMs).lte("createdAt", range.untilMs)
    )
    .order("desc")
    .take(SOURCE_ROW_LIMIT + 1);
}

export async function collectTicketingDashboardRows(
  ctx: Pick<QueryCtx, "db">,
  range: { sinceMs: number; untilMs: number }
) {
  const [ticketRows, pnrRows] = await Promise.all([
    boundedTicketRowsByCreatedAt(ctx, range),
    boundedPnrRowsByCreatedAt(ctx, range),
  ]);
  return {
    pnrs: pnrRows.slice(0, SOURCE_ROW_LIMIT),
    tickets: ticketRows.slice(0, SOURCE_ROW_LIMIT),
    truncated: pnrRows.length > SOURCE_ROW_LIMIT || ticketRows.length > SOURCE_ROW_LIMIT,
  };
}

async function visibleDashboardRows(
  ctx: QueryCtx,
  access: PortalAccess,
  tickets: Doc<"tickets">[],
  pnrs: Doc<"pnrs">[]
) {
  const jobIds = [...new Set([...tickets, ...pnrs].map((row) => row.jobCardId))];
  const visibleJobs = new Map<string, Doc<"jobCards">>();
  await Promise.all(
    jobIds.map(async (jobCardId) => {
      const job = await getVisibleJob(ctx, access, jobCardId);
      if (job) {
        visibleJobs.set(String(jobCardId), job);
      }
    })
  );
  return {
    distinctJobCount: jobIds.length,
    pnrs: pnrs.filter((pnr) => visibleJobs.has(String(pnr.jobCardId))),
    tickets: tickets.filter((ticket) => visibleJobs.has(String(ticket.jobCardId))),
    visibleJobs,
  };
}

/**
 * Preview rows name travellers, so a Tour Manager-only grant shows only its own group; the
 * counts above stay Job Card-level.
 */
async function buildTicketPreview(
  ctx: QueryCtx,
  access: PortalAccess,
  tickets: Doc<"tickets">[],
  visibleJobs: Map<string, Doc<"jobCards">>
) {
  const scopeReader = createTravellerScopeReader(ctx, access, visibleJobs);
  const readInScope = async (candidates: Doc<"tickets">[]) => {
    const rows = await Promise.all(
      candidates.map(async (ticket) => {
        const traveller = ticket.travellerId
          ? await ctx.db.get("travellers", ticket.travellerId)
          : null;
        const job = await scopeReader.jobForTraveller(ticket.jobCardId, traveller);
        return job ? { job, ticket, traveller } : null;
      })
    );
    return compactPageItems(rows);
  };
  // Nearly everybody may read the newest ones, so the rest are looked at only when some fall away.
  const newest = await readInScope(tickets.slice(0, PREVIEW_LIMIT));
  const older =
    newest.length < PREVIEW_LIMIT ? await readInScope(tickets.slice(PREVIEW_LIMIT)) : [];
  const inScope = [...newest, ...older].slice(0, PREVIEW_LIMIT);
  return await Promise.all(
    inScope.map(async ({ job, ticket, traveller }) => {
      const pnr = ticket.pnrId ? await ctx.db.get("pnrs", ticket.pnrId) : null;
      const travelBatch = traveller?.travelBatchId
        ? await ctx.db.get("travelBatches", traveller.travelBatchId)
        : null;
      return publicTicket(ticket, traveller, pnr, job, travelBatch);
    })
  );
}

async function loadNewestWork(
  ctx: QueryCtx,
  access: PortalAccess,
  workRange: { sinceMs: number; untilMs: number }
) {
  const rows = await collectTicketingDashboardRows(ctx, workRange);
  const visible = await visibleDashboardRows(ctx, access, rows.tickets, rows.pnrs);
  const preview = await buildTicketPreview(ctx, access, visible.tickets, visible.visibleJobs);
  return { preview, rows, visible };
}

export async function handleDashboard(ctx: QueryCtx, args: DashboardArgs) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_TICKETING);
  if (access.externalTourManager === true) {
    // The dashboard's work coverage counts rows before visibility; an external login reads its
    // group's tickets through the ticket list instead.
    throw new ConvexError("FORBIDDEN");
  }
  const referenceNow = assertReferenceNow(args.referenceNow);
  const workRange = dashboardWorkRange(args.dateRange, referenceNow);
  const scope = ticketingMetricScope(access);
  const newest = loadNewestWork(ctx, access, workRange);
  const [aggregate, { preview, rows, visible }, own] = await Promise.all([
    loadMetricTotals(ctx, scope ?? "all", args.dateRange, { referenceNow }),
    newest,
    scope ? null : loadOwnTotals(ctx, access, args.dateRange, newest),
  ]);
  const counted = own ? { ...own, complete: own.complete && aggregate.complete } : aggregate;
  const totals = dashboardTotals(counted.complete ? counted.values : {});

  return {
    ...totals,
    aggregateCoverage: {
      bucketCount: aggregate.bucketCount,
      complete: counted.complete,
      dirty: {
        hasPending: aggregate.readiness.dirty.hasPending,
        oldestUpdatedAt: aggregate.readiness.dirty.oldestUpdatedAt
          ? new Date(aggregate.readiness.dirty.oldestUpdatedAt).toISOString()
          : null,
      },
      scope: scope ?? "own",
      updatedAt: aggregate.updatedAt ? new Date(aggregate.updatedAt).toISOString() : null,
    },
    preview,
    workCoverage: {
      distinctJobCount: visible.distinctJobCount,
      from: new Date(workRange.sinceMs).toISOString(),
      pnrRowsRead: rows.pnrs.length,
      ticketRowsRead: rows.tickets.length,
      to: new Date(workRange.untilMs).toISOString(),
      truncated: rows.truncated,
    },
  };
}
