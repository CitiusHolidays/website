import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { getApprovalExpense } from "./expensePolicy";
import { presentApprovalJobCard } from "./expenseReads";
import { hasOutstandingInvoiceBalance } from "./invoiceOutstandingPolicy";
import { getVisibleJob, loadDecidingQuery } from "./jobCardVisibility";
import { canSeeLeave, loadVisibleLeaveListRow } from "./leave";
import {
  canSeeAllCementRecords,
  canSeeAllPortalRecords,
  canSeeJobCardRecord,
  canSeeQueryRecord,
  isDefined,
  isHead,
  PERMISSIONS,
  type PortalAccess,
  requireStaff,
} from "./lib";
import { ownsNamedRecord } from "./lib/recordScope";
import { aggregateMetric, loadMetricPublicationState, loadMetricTotals } from "./metricAggregates";
import { hasPendingMetricSource } from "./metricDirty";
import { mapInBoundedBatches } from "./paginationPolicy";
import { toQueryListRow } from "./queryReads";
import {
  assertReferenceDate,
  IST_OFFSET_MS,
  indiaCalendarDate,
  shiftCalendarDate,
} from "./referenceTimePolicy";
import { resolveTravellerGroupScope, type TravellerGroupScope } from "./tourManagerGroupScope";

/**
 * Reads behind the staff home. Each one is opened only by the homes that show it, walks one index
 * from the oldest or nearest end, and stops at a fixed number of rows. `complete: false` means the
 * walk stopped before the last row, so the home must not call the count a total.
 */
const HOME_WALK_LIMIT = 240;
const HOME_ROW_LIMIT = 3;
const DEPARTURE_ROW_LIMIT = 6;
/** Whoever may see a trip has a group scope on it, so none of those looked at is dropped. */
const DEPARTURE_SCOPE_LIMIT = 6;
const DEPARTURE_WALK_LIMIT = 80;
const DEPARTURE_WINDOW_DAYS = 30;
const TRAVELLERS_PER_DEPARTURE = 200;
const TREND_WALK_LIMIT = 480;
const TREND_MONTHS = 6;
const PENDING_LEAVE_WALK_LIMIT = 120;
const LEAVE_START_WALK_LIMIT = 480;
/** Leave is found by its first day, so a long leave must still be found in its last week. */
const LEAVE_LOOKBACK_DAYS = 366;
const AWAY_PEOPLE_LIMIT = 12;
const DAYS_IN_WEEK = 7;

const OPEN_SALES_STATUSES = [
  "Proposal in discussion",
  "Change in destination",
  "Date/Destination Change Required",
] as const;
const COSTING_STATUSES = ["Query Received", "Proposal in progress"] as const;

export type HomeQueryLane = "contracting" | "sales";
export type HomeQueryReason =
  | "costing"
  | "dates"
  | "decision"
  | "destination"
  | "handoff"
  | "revision"
  | "send";

const can = (access: PortalAccess, permission: string) => access.permissions.includes(permission);

const isoOrNull = (timestamp: number | null | undefined) =>
  timestamp ? new Date(timestamp).toISOString() : null;

/** The month in India, where the work is done and reported. */
const indiaMonth = (timestamp: number) => indiaCalendarDate(timestamp).slice(0, 7);

function readWalk<Row>(rows: Row[], limit: number) {
  return { complete: rows.length <= limit, rows: rows.slice(0, limit) };
}

/** Requests waiting for a decision, the longest wait first. */
export async function handleHomeDecisions(ctx: QueryCtx) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_DASHBOARD);
  if (!can(access, PERMISSIONS.VIEW_APPROVALS)) {
    return { complete: true, rows: [], total: 0 };
  }
  const { complete, rows } = readWalk(
    await ctx.db
      .query("approvalRequests")
      .withIndex("by_status", (q) => q.eq("status", "Pending"))
      .order("asc")
      .take(HOME_WALK_LIMIT + 1),
    HOME_WALK_LIMIT
  );
  const oldest = rows.sort((a, b) => a.createdAt - b.createdAt).slice(0, HOME_ROW_LIMIT);
  return {
    complete,
    rows: await Promise.all(
      oldest.map(async (approval) => {
        const expense = await getApprovalExpense(ctx, approval);
        return {
          amount: approval.amount ?? null,
          createdAt: new Date(approval.createdAt).toISOString(),
          currency: expense ? (expense.currency ?? "INR") : null,
          id: approval._id,
          jobCard: expense ? await presentApprovalJobCard(ctx, access, expense) : undefined,
          requestCode: approval.requestCode,
          requestedByName: approval.requestedByName ?? "",
          summary: approval.summary,
          type: approval.type,
        };
      })
    ),
    total: rows.length,
  };
}

function salesReason(row: Doc<"queries">): { reason: HomeQueryReason; since?: number } | null {
  if (row.salesStatus !== "Proposal in discussion") {
    return { reason: "revision", since: row.salesStageChangedAt };
  }
  if (row.contractingStatus === "Proposal sent") {
    return { reason: "decision", since: row.contractingStageChangedAt };
  }
  if (!row.submittedToContractingAt) {
    return { reason: "handoff", since: row.createdAt };
  }
  if (!row.destination?.trim()) {
    return { reason: "destination", since: row.createdAt };
  }
  if (!row.travelStartDate) {
    return { reason: "dates", since: row.createdAt };
  }
  return null;
}

function contractingReason(
  row: Doc<"queries">
): { reason: HomeQueryReason; since?: number } | null {
  if (!COSTING_STATUSES.some((status) => status === row.contractingStatus)) {
    return null;
  }
  const since = row.submittedToContractingAt ?? row.createdAt;
  const costed = row.proposalPreview && row.proposalPreview.costPrice > 0;
  return { reason: costed ? "send" : "costing", since };
}

/** Directors, Admin and Heads see their department's queries; everyone else reads their own. */
const readsDepartment = (access: PortalAccess) =>
  canSeeAllPortalRecords(access) || isHead(access) || canSeeAllCementRecords(access);

/**
 * One person's queries: by their id, and on older rows that name an owner without an id, by that
 * name. Those rows are read whoever they name, because the Queries list matches a name however it
 * was typed, and there are few of them.
 */
async function walkOwnQueries(ctx: QueryCtx, access: PortalAccess, lane: HomeQueryLane) {
  const { authUserId, staffId } = access;
  const take = HOME_WALK_LIMIT + 1;
  if (lane === "contracting") {
    const [owned, named] = await Promise.all([
      staffId
        ? ctx.db
            .query("queries")
            .withIndex("by_contractingOwnerId", (q) => q.eq("contractingOwnerId", staffId))
            .order("desc")
            .take(take)
        : [],
      ctx.db
        .query("queries")
        .withIndex("by_contractingOwnerId_and_contractingOwnerName", (q) =>
          q.eq("contractingOwnerId", undefined).gt("contractingOwnerName", "")
        )
        .take(take),
    ]);
    return [
      readWalk(owned, HOME_WALK_LIMIT),
      ownNamed(named, (row) => ownsNamedRecord(access, row.contractingOwnerName)),
    ];
  }
  const [owned, created, named] = await Promise.all([
    authUserId
      ? ctx.db
          .query("queries")
          .withIndex("by_salesOwnerId", (q) => q.eq("salesOwnerId", authUserId))
          .order("desc")
          .take(take)
      : [],
    authUserId
      ? ctx.db
          .query("queries")
          .withIndex("by_createdBy", (q) => q.eq("createdBy", authUserId))
          .order("desc")
          .take(take)
      : [],
    ctx.db
      .query("queries")
      .withIndex("by_salesOwnerId_and_salesOwnerName", (q) =>
        q.eq("salesOwnerId", undefined).gt("salesOwnerName", "")
      )
      .take(take),
  ]);
  return [
    readWalk(owned, HOME_WALK_LIMIT),
    readWalk(created, HOME_WALK_LIMIT),
    ownNamed(named, (row) => ownsNamedRecord(access, row.salesOwnerName)),
  ];
}

/** Whether the walk ended is decided on every row it read, before other people's are left out. */
function ownNamed(rows: Doc<"queries">[], isOwn: (row: Doc<"queries">) => boolean) {
  const walk = readWalk(rows, HOME_WALK_LIMIT);
  return { complete: walk.complete, rows: walk.rows.filter(isOwn) };
}

function walkDepartmentQueries(ctx: QueryCtx, lane: HomeQueryLane) {
  const take = HOME_WALK_LIMIT + 1;
  return lane === "sales"
    ? Promise.all(
        OPEN_SALES_STATUSES.map((status) =>
          ctx.db
            .query("queries")
            .withIndex("by_salesStatus", (q) => q.eq("salesStatus", status))
            .order("asc")
            .take(take)
        )
      )
    : Promise.all(
        COSTING_STATUSES.map((status) =>
          ctx.db
            .query("queries")
            .withIndex("by_contractingStatus_and_createdAt", (q) =>
              q.eq("contractingStatus", status)
            )
            .order("asc")
            .take(take)
        )
      );
}

function countBy(rows: Doc<"queries">[], label: (row: Doc<"queries">) => string) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    counts.set(label(row), (counts.get(label(row)) ?? 0) + 1);
  }
  return Array.from(counts, ([name, count]) => ({ count, name })).sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name)
  );
}

const DECISIONS_FIRST: readonly HomeQueryReason[] = ["decision", "send"];

/** Open queries that wait for this person, with why and since when, and how the open ones split. */
export async function handleHomeQueries(ctx: QueryCtx, args: { lane: HomeQueryLane }) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_DASHBOARD);
  const permission =
    args.lane === "sales" ? PERMISSIONS.VIEW_QUERIES : PERMISSIONS.VIEW_CONTRACTING;
  if (!can(access, permission)) {
    return { breakdown: null, complete: true, needs: [], needsTotal: 0, openTotal: 0 };
  }
  const walks = readsDepartment(access)
    ? (await walkDepartmentQueries(ctx, args.lane)).map((rows) => readWalk(rows, HOME_WALK_LIMIT))
    : await walkOwnQueries(ctx, access, args.lane);
  const open = Array.from(
    new Map(walks.flatMap((walk) => walk.rows).map((row) => [row._id, row])).values()
  ).filter(
    (row) =>
      OPEN_SALES_STATUSES.some((status) => status === row.salesStatus) &&
      canSeeQueryRecord(access, row)
  );
  const reasonFor = args.lane === "sales" ? salesReason : contractingReason;
  const needs = open
    .flatMap((row) => {
      const need = reasonFor(row);
      return need ? [{ ...need, row }] : [];
    })
    .sort(
      (a, b) =>
        Number(DECISIONS_FIRST.includes(b.reason)) - Number(DECISIONS_FIRST.includes(a.reason)) ||
        (a.since ?? Number.POSITIVE_INFINITY) - (b.since ?? Number.POSITIVE_INFINITY)
    );
  return {
    breakdown:
      args.lane === "sales"
        ? {
            source: countBy(open, (row) => row.source ?? "Not recorded"),
            status: countBy(open, (row) => row.salesStatus),
            type: countBy(open, (row) => row.queryType),
          }
        : null,
    complete: walks.every((walk) => walk.complete),
    needs: needs.slice(0, HOME_ROW_LIMIT).map(({ reason, row, since }) => ({
      query: toQueryListRow(row),
      reason,
      since: isoOrNull(since),
    })),
    needsTotal: needs.length,
    openTotal: open.length,
  };
}

function trendMonths(referenceDate: string) {
  const [year, month] = referenceDate.split("-").map(Number);
  return Array.from({ length: TREND_MONTHS }, (_, index) =>
    new Date(Date.UTC(year, month - TREND_MONTHS + index, 1)).toISOString().slice(0, 7)
  );
}

async function walkConfirmedQueries(ctx: QueryCtx, access: PortalAccess) {
  if (!readsDepartment(access)) {
    const walks = await walkOwnQueries(ctx, access, "sales");
    return {
      complete: walks.every((walk) => walk.complete),
      rows: Array.from(
        new Map(walks.flatMap((walk) => walk.rows).map((row) => [row._id, row])).values()
      ),
    };
  }
  return readWalk(
    await ctx.db
      .query("queries")
      .withIndex("by_salesStatus", (q) => q.eq("salesStatus", "Order Confirmed"))
      .order("desc")
      .take(TREND_WALK_LIMIT + 1),
    TREND_WALK_LIMIT
  );
}

/** Orders by the month they were confirmed, for the queries this person may read. */
async function confirmedTrend(ctx: QueryCtx, access: PortalAccess, months: string[]) {
  const { complete, rows } = await walkConfirmedQueries(ctx, access);
  const confirmed = rows.filter(
    (row) => row.salesStatus === "Order Confirmed" && canSeeQueryRecord(access, row)
  );
  const counts = new Map(months.map((month) => [month, 0]));
  for (const row of confirmed) {
    const month = row.confirmedAt ? indiaMonth(row.confirmedAt) : "";
    const count = counts.get(month);
    if (count !== undefined) {
      counts.set(month, count + 1);
    }
  }
  return {
    complete,
    measure: "confirmed" as const,
    points: months.map((month) => ({ confirmed: counts.get(month) ?? 0, month })),
    undated: confirmed.filter((row) => !row.confirmedAt).length,
  };
}

/** Invoices by the month they were raised: what has been received and what is still owed. */
async function invoiceTrend(ctx: QueryCtx, access: PortalAccess, months: string[]) {
  const since = Date.parse(`${months[0]}-01T00:00:00.000Z`) - IST_OFFSET_MS;
  const { complete, rows } = readWalk(
    await ctx.db
      .query("invoices")
      .withIndex("by_createdAt", (q) => q.gte("createdAt", since))
      .order("desc")
      .take(TREND_WALK_LIMIT + 1),
    TREND_WALK_LIMIT
  );
  const visible = await visibleInvoices(ctx, access, rows);
  const totals = new Map(months.map((month) => [month, { outstanding: 0, received: 0 }]));
  for (const { invoice } of visible) {
    const total = totals.get(indiaMonth(invoice.createdAt));
    if (total) {
      total.outstanding += Math.max(invoice.balanceAmount, 0);
      total.received += invoice.receivedAmount;
    }
  }
  return {
    complete,
    measure: "invoices" as const,
    points: months.map((month) => ({
      month,
      outstanding: totals.get(month)?.outstanding ?? 0,
      received: totals.get(month)?.received ?? 0,
    })),
    undated: 0,
  };
}

/** Reads each Job Card once, so many invoices of one job cost one read. */
async function visibleInvoices(ctx: QueryCtx, access: PortalAccess, invoices: Doc<"invoices">[]) {
  const jobs = new Map(
    await mapInBoundedBatches(
      Array.from(new Set(invoices.map((invoice) => invoice.jobCardId))),
      async (jobCardId) => [jobCardId, await getVisibleJob(ctx, access, jobCardId)] as const
    )
  );
  return invoices.flatMap((invoice) => {
    const job = jobs.get(invoice.jobCardId);
    return job ? [{ invoice, job }] : [];
  });
}

export async function handleHomeTrend(
  ctx: QueryCtx,
  args: { measure: "confirmed" | "invoices"; referenceDate: string }
) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_DASHBOARD);
  const months = trendMonths(assertReferenceDate(args.referenceDate));
  if (args.measure === "confirmed") {
    return can(access, PERMISSIONS.VIEW_QUERIES) ? await confirmedTrend(ctx, access, months) : null;
  }
  return can(access, PERMISSIONS.VIEW_FINANCE) ? await invoiceTrend(ctx, access, months) : null;
}

/** A departure the reader may see, with their own groups when they have only some of the trip. */
export interface VisibleDeparture {
  job: Doc<"jobCards">;
  scope: TravellerGroupScope;
}

const ownBatchIds = (ctx: QueryCtx, scope: TravellerGroupScope) =>
  scope.kind === "batches"
    ? [...scope.travelBatchIds].flatMap((id) => ctx.db.normalizeId("travelBatches", id) ?? [])
    : [];

/** The travellers of a departure the reader's Travellers list would show, up to one over the limit. */
export async function departureTravellers(ctx: QueryCtx, { job, scope }: VisibleDeparture) {
  if (scope.kind === "jobCard") {
    return await ctx.db
      .query("travellers")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
      .take(TRAVELLERS_PER_DEPARTURE + 1);
  }
  const groups = await Promise.all(
    ownBatchIds(ctx, scope).map((travelBatchId) =>
      ctx.db
        .query("travellers")
        .withIndex("by_jobCardId_and_travelBatchId", (q) =>
          q.eq("jobCardId", job._id).eq("travelBatchId", travelBatchId)
        )
        .take(TRAVELLERS_PER_DEPARTURE + 1)
    )
  );
  return groups.flat();
}

/** How many are booked to travel: on the whole trip, or in the reader's own groups. */
export async function departurePax(ctx: QueryCtx, { job, scope }: VisibleDeparture) {
  if (scope.kind === "jobCard") {
    return job.confirmedPax;
  }
  const batches = await Promise.all(
    ownBatchIds(ctx, scope).map((id) => ctx.db.get("travelBatches", id))
  );
  return batches.reduce((sum, batch) => sum + (batch?.confirmedPax ?? 0), 0);
}

async function countDepartureProgress(ctx: QueryCtx, departure: VisibleDeparture) {
  const { complete, rows } = readWalk(
    await departureTravellers(ctx, departure),
    TRAVELLERS_PER_DEPARTURE
  );
  return {
    complete,
    rooming: rows.filter((row) => row.hotelAllocation).length,
    tickets: rows.filter((row) => row.ticketStatus === "Issued").length,
    travellers: rows.length,
    visas: rows.filter((row) => row.visaStatus === "Approved" || row.visaStatus === "Not Required")
      .length,
  };
}

/**
 * What each departing group has done. The stored totals of a Job Card count the same things as its
 * travellers. A scheduled job writes them after a traveller changes, so while one is still queued, or
 * the totals are not published, the travellers themselves are counted. So are they for a tour manager
 * of some of the groups: the stored totals are the whole trip's.
 */
async function loadDepartureProgress(ctx: QueryCtx, departures: VisibleDeparture[]) {
  const publicationState = await loadMetricPublicationState(ctx);
  const isCatchingUp =
    publicationState.oldestDirty !== null && (await hasPendingMetricSource(ctx, "travellers"));
  return await Promise.all(
    departures.map(async (departure) => {
      if (isCatchingUp || departure.scope.kind === "batches") {
        return await countDepartureProgress(ctx, departure);
      }
      // The reference time only grades staleness, which is not read here.
      const { complete, values } = await loadMetricTotals(
        ctx,
        `job:${departure.job._id}`,
        undefined,
        {
          publicationState,
          referenceNow: 0,
        }
      );
      return complete
        ? {
            complete,
            rooming: aggregateMetric(values, "travellers.roomingDone"),
            tickets: aggregateMetric(values, "travellers.ticketIssued"),
            travellers: aggregateMetric(values, "travellers.total"),
            visas: aggregateMetric(values, "travellers.visaApproved"),
          }
        : await countDepartureProgress(ctx, departure);
    })
  );
}

/** The next departures in date order, with what each group still misses. */
export async function handleHomeDepartures(ctx: QueryCtx, args: { referenceDate: string }) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_DASHBOARD);
  const from = assertReferenceDate(args.referenceDate);
  if (!can(access, PERMISSIONS.VIEW_JOB_CARDS)) {
    return { complete: true, rows: [], total: 0 };
  }
  const to = shiftCalendarDate(from, DEPARTURE_WINDOW_DAYS);
  const { complete, rows } = readWalk(
    await ctx.db
      .query("jobCards")
      .withIndex("by_travelStartDate", (q) =>
        q.gte("travelStartDate", from).lte("travelStartDate", to)
      )
      .order("asc")
      .take(DEPARTURE_WALK_LIMIT + 1),
    DEPARTURE_WALK_LIMIT
  );
  const jobs = (
    await mapInBoundedBatches(
      rows.filter((job) => job.status !== "Closed"),
      async (job) => {
        const linkedQuery = await loadDecidingQuery(ctx, access, job);
        return canSeeJobCardRecord(access, job, linkedQuery) ? { job, linkedQuery } : null;
      }
    )
  ).filter(isDefined);
  const shown = (
    await Promise.all(
      jobs.slice(0, DEPARTURE_SCOPE_LIMIT).map(async ({ job, linkedQuery }) => {
        const scope = await resolveTravellerGroupScope(ctx, access, job, linkedQuery);
        return scope ? { job, scope } : null;
      })
    )
  )
    .filter(isDefined)
    .slice(0, DEPARTURE_ROW_LIMIT);
  const [pax, progress] = await Promise.all([
    Promise.all(shown.map((departure) => departurePax(ctx, departure))),
    can(access, PERMISSIONS.VIEW_TRAVELLERS) ? loadDepartureProgress(ctx, shown) : [],
  ]);
  return {
    complete,
    rows: shown.map(({ job }, index) => ({
      clientName: job.clientName,
      destination: job.destination ?? "",
      id: job._id,
      jobCode: job.jobCode,
      pax: pax[index],
      progress: progress[index] ?? null,
      tourManagerName: job.tourManagerName ?? "",
      travelStartDate: job.travelStartDate ?? "",
    })),
    total: jobs.length,
  };
}

/** Unpaid invoices past their due date, the oldest due date first. */
export async function handleHomeOverdue(ctx: QueryCtx, args: { referenceDate: string }) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_DASHBOARD);
  const today = assertReferenceDate(args.referenceDate);
  if (!can(access, PERMISSIONS.VIEW_FINANCE)) {
    return { amount: 0, complete: true, rows: [], total: 0 };
  }
  // Invoices written before the balance flag existed carry no flag.
  const walks = await Promise.all(
    [true, undefined].map(async (outstanding) =>
      readWalk(
        await ctx.db
          .query("invoices")
          .withIndex("by_hasOutstandingBalance_and_dueDate", (q) =>
            q.eq("hasOutstandingBalance", outstanding).gte("dueDate", "2000-").lt("dueDate", today)
          )
          .order("asc")
          .take(HOME_WALK_LIMIT + 1),
        HOME_WALK_LIMIT
      )
    )
  );
  const overdue = (
    await visibleInvoices(
      ctx,
      access,
      walks
        .flatMap((walk) => walk.rows)
        .filter((invoice) => hasOutstandingInvoiceBalance(invoice.balanceAmount))
    )
  ).sort((a, b) => (a.invoice.dueDate ?? "").localeCompare(b.invoice.dueDate ?? ""));
  return {
    amount: overdue.reduce((sum, { invoice }) => sum + invoice.balanceAmount, 0),
    complete: walks.every((walk) => walk.complete),
    rows: overdue.slice(0, HOME_ROW_LIMIT).map(({ invoice, job }) => ({
      balanceAmount: invoice.balanceAmount,
      clientName: job.clientName,
      dueDate: invoice.dueDate ?? "",
      id: invoice._id,
      invoiceNumber: invoice.invoiceNumber,
      jobCode: job.jobCode,
    })),
    total: overdue.length,
  };
}

const isDecidableLeave = (row: {
  canApproveFinal: boolean;
  canApproveHead: boolean;
  canApproveHr: boolean;
  canReject: boolean;
}) => row.canApproveHead || row.canApproveHr || row.canApproveFinal || row.canReject;

/** Monday to Sunday around a day. */
function calendarWeek(day: string) {
  const sinceMonday = (new Date(`${day}T00:00:00.000Z`).getUTCDay() + 6) % DAYS_IN_WEEK;
  const weekStart = shiftCalendarDate(day, -sinceMonday);
  return { weekEnd: shiftCalendarDate(weekStart, DAYS_IN_WEEK - 1), weekStart };
}

/**
 * Leave waiting for a decision, and who is away this week. Which rows a person sees, and what they
 * may decide, comes from the Leave page's own functions.
 */
export async function handleHomeLeave(ctx: QueryCtx, args: { referenceDate: string }) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_DASHBOARD);
  const { weekEnd, weekStart } = calendarWeek(assertReferenceDate(args.referenceDate));
  if (!can(access, PERMISSIONS.VIEW_LEAVE)) {
    return {
      away: { complete: true, rows: [], total: 0, weekEnd, weekStart },
      pending: { complete: true, decidable: 0, rows: [], total: 0 },
    };
  }
  const [staffRows, pendingRows, startedRows] = await Promise.all([
    ctx.db.query("staffUsers").withIndex("by_name").take(500),
    ctx.db
      .query("staffLeaveRecords")
      .withIndex("by_status", (q) => q.eq("status", "Pending"))
      .order("asc")
      .take(PENDING_LEAVE_WALK_LIMIT + 1),
    // Newest start first, so a walk that stops early misses only the longest leave.
    ctx.db
      .query("staffLeaveRecords")
      .withIndex("by_startDate", (q) =>
        q
          .gte("startDate", shiftCalendarDate(weekStart, -LEAVE_LOOKBACK_DAYS))
          .lte("startDate", weekEnd)
      )
      .order("desc")
      .take(LEAVE_START_WALK_LIMIT + 1),
  ]);
  const approvers = new Map<string, Id<"staffUsers"> | null>();
  const pendingWalk = readWalk(pendingRows, PENDING_LEAVE_WALK_LIMIT);
  const awayWalk = readWalk(startedRows, LEAVE_START_WALK_LIMIT);
  const [pendingLeave, awayLeave] = await Promise.all([
    mapInBoundedBatches(pendingWalk.rows, (leave) =>
      loadVisibleLeaveListRow(ctx, access, leave, staffRows, approvers)
    ),
    mapInBoundedBatches(
      awayWalk.rows.filter((leave) => leave.status === "Approved" && leave.endDate >= weekStart),
      async (leave) => {
        const staff = await ctx.db.get("staffUsers", leave.staffId);
        return staff && (await canSeeLeave(ctx, access, leave, staff, staffRows, approvers))
          ? { leave, staffName: staff.name }
          : null;
      }
    ),
  ]);
  const pending = pendingLeave.filter(isDefined);
  const decidable = pending.filter(isDecidableLeave);
  const soonestFirst = (rows: typeof pending) =>
    rows.sort((a, b) => a.startDate.localeCompare(b.startDate));
  const away = awayLeave
    .filter(isDefined)
    .sort((a, b) => a.leave.startDate.localeCompare(b.leave.startDate));
  // One person can have two leaves in a week: count people, and never split one person's rows.
  const people = Array.from(new Set(away.map(({ leave }) => leave.staffId)));
  const shown = new Set(people.slice(0, AWAY_PEOPLE_LIMIT));
  return {
    away: {
      complete: awayWalk.complete,
      rows: away
        .filter(({ leave }) => shown.has(leave.staffId))
        .map(({ leave, staffName }) => ({
          endDate: leave.endDate,
          id: leave._id,
          leaveType: leave.leaveType ?? "Casual",
          staffId: leave.staffId,
          staffName,
          startDate: leave.startDate,
        })),
      total: people.length,
      weekEnd,
      weekStart,
    },
    pending: {
      complete: pendingWalk.complete,
      decidable: decidable.length,
      rows: [
        ...soonestFirst(decidable),
        ...soonestFirst(pending.filter((row) => !isDecidableLeave(row))),
      ].slice(0, HOME_ROW_LIMIT),
      total: pending.length,
    },
  };
}
