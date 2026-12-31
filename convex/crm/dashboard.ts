import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { query as convexQuery } from "../_generated/server";
import {
  departurePax,
  departureTravellers,
  handleHomeDecisions,
  handleHomeDepartures,
  handleHomeLeave,
  handleHomeOverdue,
  handleHomeQueries,
  handleHomeTrend,
} from "./dashboardHomeReads";
import { GROUP_TABLES, type OwnGroups } from "./dashboardOwnRows";
import { loadDashboardSummarySnapshot } from "./dashboardSummaryRows";
import { type FigureId, isCounted, isVisaReady, TICKET_SET_STATUSES } from "./figureLists";
import {
  CEMENT_QUERY_TYPES,
  canSeeAllPortalRecords,
  filterRecordsByDateRange,
  isHead,
  PERMISSIONS,
  type PortalAccess,
  portalDateRangeValidator,
  requireStaff,
  shouldApplyCementScope,
} from "./lib";
import {
  aggregateMetric,
  loadMetricCoverage,
  loadMetricPublicationState,
  loadMetricTotals,
} from "./metricAggregates";
import type { MetricValues } from "./metricTypes";
import { getNotificationHref } from "./notificationPaths";
import {
  loadDashboardActivitySnapshot,
  loadDashboardCapacitySnapshot,
  OPERATIONAL_DETAIL_LIMIT,
} from "./operationalSnapshots";
import { LEAD_STAGES, QUERY_TYPES, type QueryType } from "./queryValidators";
import { assertReferenceDate, indiaCalendarDate } from "./referenceTimePolicy";
import {
  aggregateCoverageValidator,
  homeDecisionsResultValidator,
  homeDeparturesResultValidator,
  homeLeaveResultValidator,
  homeOverdueResultValidator,
  homeQueriesResultValidator,
  homeTrendResultValidator,
  portalDashboardActivityResultValidator,
  portalDashboardCapacityResultValidator,
  portalSummaryResultValidator,
} from "./returnContracts";
import { resolveSalesPipelineStage } from "./salesPipelinePolicy";
import { queryNeedsTicketingHeadIntakeAlert } from "./ticketingIntakePolicy";

function formatAggregateCoverage(aggregate: Awaited<ReturnType<typeof loadMetricCoverage>>) {
  return {
    bucketCount: aggregate.bucketCount,
    complete: aggregate.complete,
    completedSources: aggregate.readiness.completedSources,
    detailRowLimit: OPERATIONAL_DETAIL_LIMIT,
    dirty: {
      hasPending: aggregate.readiness.dirty.hasPending,
      oldestUpdatedAt: aggregate.readiness.dirty.oldestUpdatedAt
        ? new Date(aggregate.readiness.dirty.oldestUpdatedAt).toISOString()
        : null,
    },
    errorSummary: aggregate.readiness.errorSummary,
    freshnessMinutes: 15,
    generation: aggregate.readiness.generation,
    lastCompletedAt: aggregate.readiness.lastCompletedAt
      ? new Date(aggregate.readiness.lastCompletedAt).toISOString()
      : null,
    // SAFETY: aggregate readiness is emitted by the closed metric-readiness state machine.
    state: aggregate.readiness.state as "pending" | "ready" | "reconciling" | "stale",
    updatedAt: aggregate.updatedAt ? new Date(aggregate.updatedAt).toISOString() : null,
    version: aggregate.readiness.version,
  };
}

export const getPortalMetricCoverage = convexQuery({
  args: {
    dateRange: portalDateRangeValidator,
    referenceNow: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_DASHBOARD);
    const dateRange = args.dateRange ?? undefined;
    const aggregate = await loadMetricCoverage(
      ctx,
      shouldApplyCementScope(access) ? "cement" : "all",
      dateRange,
      args.referenceNow
    );
    return formatAggregateCoverage(aggregate);
  },
  returns: aggregateCoverageValidator,
});

/** A login id is stored as the subject alone or as "issuer|subject", depending on its age. */
const loginSubject = (authUserId: string) => authUserId.slice(authUserId.lastIndexOf("|") + 1);

/** Sales owners are stored by login id, unlike the other owners, who are stored by staff id. */
function ownsSalesQuery(member: Doc<"staffUsers">, salesOwnerId: string | undefined) {
  return Boolean(
    salesOwnerId &&
      (salesOwnerId === String(member._id) ||
        (member.authUserId && loginSubject(salesOwnerId) === loginSubject(member.authUserId)))
  );
}

function buildDashboardPeople(
  access: PortalAccess,
  queries: Doc<"queries">[],
  jobCards: Doc<"jobCards">[],
  staff: Doc<"staffUsers">[]
) {
  const closedSalesStatuses = new Set(["Order Confirmed", "Order Lost"]);
  const capacityByRole = staff.reduce<
    Map<string, { load: number; role: string; staffCount: number }>
  >((map, member) => {
    if (!member.active) {
      return map;
    }
    const staffId = String(member._id);
    const load =
      queries.filter(
        (query) =>
          ownsSalesQuery(member, query.salesOwnerId) && !closedSalesStatuses.has(query.salesStatus)
      ).length +
      queries.filter(
        (query) =>
          String(query.contractingOwnerId) === staffId &&
          !closedSalesStatuses.has(query.salesStatus)
      ).length +
      jobCards.filter((job) => {
        const ownerIds = new Set(
          [job.contractingOwnerId, job.operationsOwnerId, job.ticketingOwnerId].map(String)
        );
        return ownerIds.has(staffId) && job.status !== "Closed";
      }).length;
    for (const role of member.roles) {
      const current = map.get(role) ?? { load: 0, role, staffCount: 0 };
      current.staffCount += 1;
      current.load += load;
      map.set(role, current);
    }
    return map;
  }, new Map<string, { role: string; staffCount: number; load: number }>());
  return {
    capacity: Array.from(capacityByRole.values())
      .map((row) => {
        let severity: "busy" | "normal" | "overloaded" = "normal";
        if (row.staffCount && row.load / row.staffCount >= 10) {
          severity = "overloaded";
        } else if (row.staffCount && row.load / row.staffCount >= 6) {
          severity = "busy";
        }
        return {
          ...row,
          averageLoad: row.staffCount ? Math.round(row.load / row.staffCount) : 0,
          severity,
        };
      })
      .sort((a, b) => b.averageLoad - a.averageLoad)
      .slice(0, 8),
    myTeam: staff
      .filter((member) => {
        if (!member.active) {
          return false;
        }
        const accessRoles = new Set(access.roles);
        return member.roles.some((role: string) => accessRoles.has(role));
      })
      .slice(0, 6)
      .map((member) => ({
        department: member.department ?? member.roles[0] ?? "",
        email: member.email,
        function: member.function ?? member.roles.join(", "),
        id: member._id,
        location: member.location ?? "",
        name: member.name,
      })),
  };
}

export const getPortalDashboardCapacity = convexQuery({
  args: { dateRange: portalDateRangeValidator },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_DASHBOARD);
    if (!access.permissions.includes(PERMISSIONS.VIEW_TEAM)) {
      return { capacity: [], fromNewest: undefined, myTeam: [] };
    }
    const dateRange = args.dateRange ?? undefined;
    const snapshot = await loadDashboardCapacitySnapshot(ctx, access, dateRange);
    const people = buildDashboardPeople(
      access,
      snapshot.queries,
      snapshot.jobCards,
      snapshot.staff
    );
    return { ...people, fromNewest: snapshot.cut ? OPERATIONAL_DETAIL_LIMIT : undefined };
  },
  returns: portalDashboardCapacityResultValidator,
});

export const getPortalDashboardActivity = convexQuery({
  args: { dateRange: portalDateRangeValidator },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_DASHBOARD);
    if (!access.permissions.includes(PERMISSIONS.VIEW_ACTIVITY)) {
      return [];
    }
    const rows = await loadDashboardActivitySnapshot(ctx, access, args.dateRange ?? undefined);
    return rows.map((activity) => ({
      action: activity.action,
      actorName: activity.actorName,
      createdAt: new Date(activity.createdAt).toISOString(),
      entityId: activity.entityId ?? "",
      entityType: activity.entityType,
      id: activity._id,
      message: activity.message,
    }));
  },
  returns: portalDashboardActivityResultValidator,
});

export const getHomeDecisions = convexQuery({
  args: {},
  handler: (ctx) => handleHomeDecisions(ctx),
  returns: homeDecisionsResultValidator,
});

export const getHomeQueries = convexQuery({
  args: { lane: v.union(v.literal("contracting"), v.literal("sales")) },
  handler: handleHomeQueries,
  returns: homeQueriesResultValidator,
});

export const getHomeTrend = convexQuery({
  args: {
    measure: v.union(v.literal("confirmed"), v.literal("invoices")),
    referenceDate: v.string(),
  },
  handler: handleHomeTrend,
  returns: homeTrendResultValidator,
});

export const getHomeDepartures = convexQuery({
  args: { referenceDate: v.string() },
  handler: handleHomeDepartures,
  returns: homeDeparturesResultValidator,
});

export const getHomeLeave = convexQuery({
  args: { referenceDate: v.string() },
  handler: handleHomeLeave,
  returns: homeLeaveResultValidator,
});

export const getHomeOverdue = convexQuery({
  args: { referenceDate: v.string() },
  handler: handleHomeOverdue,
  returns: homeOverdueResultValidator,
});

function aggregatePipelineSnapshot(values: MetricValues) {
  return LEAD_STAGES.map((stage) => {
    const count = aggregateMetric(values, `queries.stage.${stage}.count`);
    const value = aggregateMetric(values, `queries.stage.${stage}.budget`);
    return {
      count,
      stage,
      value,
      weighted: Math.round(value * PIPELINE_STAGE_WEIGHTS[stage]),
    };
  });
}

export function groupByJobCardId<T extends { jobCardId: Id<"jobCards"> }>(rows: T[]) {
  const grouped = new Map<Id<"jobCards">, T[]>();
  for (const row of rows) {
    const bucket = grouped.get(row.jobCardId) ?? [];
    bucket.push(row);
    grouped.set(row.jobCardId, bucket);
  }
  return grouped;
}

const percent = (done: number, total: number) => (total > 0 ? Math.round((done / total) * 100) : 0);

const PIPELINE_STAGE_WEIGHTS = {
  Confirmation: 0.9,
  Inquiry: 0.1,
  Lost: 0,
  Negotiation: 0.5,
  Proposal: 0.25,
} satisfies Record<(typeof LEAD_STAGES)[number], number>;

function daysFromIso(iso: string, offsetDays: number) {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

function buildMetricTrend(current: number, prior: number) {
  const delta = current - prior;
  let direction: "down" | "flat" | "up" = "flat";
  if (delta > 0) {
    direction = "up";
  } else if (delta < 0) {
    direction = "down";
  }
  return {
    delta: Math.abs(delta),
    direction,
  };
}

const isActiveQuery = (query: Doc<"queries">) => isCounted("activeQueries", query);

const isConfirmedQuery = (query: Doc<"queries">) => isCounted("confirmedJobs", query);

const isClosedQuery = (query: Doc<"queries">) => isCounted("lostQueries", query);

const isSentProposal = (proposal: Doc<"proposals">) => isCounted("proposalsSent", proposal);

const countRows = (figure: FigureId, rows: readonly Parameters<typeof isCounted>[1][]) =>
  rows.filter((row) => isCounted(figure, row)).length;

function countQueriesByType<T extends { queryType: string }>(
  records: T[],
  types: readonly string[] = QUERY_TYPES
) {
  return types.map((type) => ({
    count: records.filter((query) => query.queryType === type).length,
    // SAFETY: types defaults to QUERY_TYPES and custom callers pass only QueryType values.
    type: type as QueryType,
  }));
}

interface UrgentAction {
  createdAt?: string;
  entityId: string;
  entityType: string;
  href: string;
  id: string;
  label: string;
  type: "approvals" | "finance" | "accounts" | "ticketing";
}

interface PendingApprovalRow {
  _id: string;
  createdAt?: number;
  requestCode: string;
  status: string;
  summary: string;
}

interface OverdueInvoiceRow {
  _id: string;
  balanceAmount: number;
  dueDate?: string;
  invoiceNumber: string;
  updatedAt?: number;
}

interface ConfirmedQueryRow {
  _id: string;
  confirmedAt?: number;
  queryCode: string;
  salesStatus: string;
  updatedAt?: number;
}

interface AttentionTicketRow {
  _id: string;
  ticketNumber?: string;
  ticketStatus: string;
  updatedAt?: number;
}

function addPendingApprovalActions(actions: UrgentAction[], approvals: PendingApprovalRow[]) {
  for (const approval of approvals) {
    if (approval.status !== "Pending") {
      continue;
    }
    const entityId = approval._id;
    actions.push({
      createdAt: approval.createdAt ? new Date(approval.createdAt).toISOString() : undefined,
      entityId,
      entityType: "approval",
      href: getNotificationHref({ entityId, entityType: "approval", title: "" }),
      id: approval._id,
      label: `${approval.requestCode} approval pending: ${approval.summary}`,
      type: "approvals",
    });
  }
}

function addOverdueInvoiceActions(
  actions: UrgentAction[],
  invoices: OverdueInvoiceRow[],
  nowDate: string
) {
  for (const invoice of invoices) {
    if (!(invoice.balanceAmount > 0 && invoice.dueDate && invoice.dueDate < nowDate)) {
      continue;
    }
    actions.push({
      createdAt: invoice.updatedAt ? new Date(invoice.updatedAt).toISOString() : undefined,
      entityId: invoice._id,
      entityType: "invoice",
      href: getNotificationHref({ entityId: invoice._id, entityType: "invoice", title: "" }),
      id: invoice._id,
      label: `${invoice.invoiceNumber} has overdue balance`,
      type: "finance",
    });
  }
}

function addMissingJobCardActions(
  actions: UrgentAction[],
  queries: ConfirmedQueryRow[],
  queryIdsWithJobCards: Set<string>
) {
  for (const query of queries) {
    if (query.salesStatus !== "Order Confirmed" || queryIdsWithJobCards.has(query._id)) {
      continue;
    }
    const entityId = query._id;
    actions.push({
      createdAt: query.confirmedAt ? new Date(query.confirmedAt).toISOString() : undefined,
      entityId,
      entityType: "query",
      href: getNotificationHref({
        entityId,
        entityType: "query",
        title: "Order confirmed",
      }),
      id: query._id,
      label: `${query.queryCode} needs Job Card creation`,
      type: "accounts",
    });
  }
}

function addTicketAttentionActions(actions: UrgentAction[], tickets: AttentionTicketRow[]) {
  for (const ticket of tickets) {
    if (!isCounted("ticketsAttention", ticket)) {
      continue;
    }
    const entityId = ticket._id;
    actions.push({
      createdAt: ticket.updatedAt ? new Date(ticket.updatedAt).toISOString() : undefined,
      entityId,
      entityType: "ticket",
      href: getNotificationHref({ entityId, entityType: "ticket", title: "" }),
      id: ticket._id,
      label: `Ticket ${ticket.ticketNumber || ticket._id} needs attention`,
      type: "ticketing",
    });
  }
}

export function buildUrgentActions({
  approvals,
  invoices,
  queries,
  jobCards,
  tickets,
  nowDate,
}: {
  approvals: PendingApprovalRow[];
  invoices: OverdueInvoiceRow[];
  queries: ConfirmedQueryRow[];
  jobCards: Array<{ queryId?: string }>;
  tickets: AttentionTicketRow[];
  nowDate: string;
}) {
  const actions: UrgentAction[] = [];
  const queryIdsWithJobCards = new Set(
    jobCards.flatMap((job) => (job.queryId ? [job.queryId] : []))
  );

  addPendingApprovalActions(actions, approvals);
  addOverdueInvoiceActions(actions, invoices, nowDate);
  addMissingJobCardActions(actions, queries, queryIdsWithJobCards);
  addTicketAttentionActions(actions, tickets);

  return actions.slice(0, 8);
}

function daysSinceIso(iso: string | undefined, referenceNow: number) {
  if (!iso) {
    return null;
  }
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) {
    return null;
  }
  return Math.max(0, Math.floor((referenceNow - timestamp) / 86_400_000));
}

export function buildOwnedWorkSla(
  urgentActions: ReturnType<typeof buildUrgentActions>,
  referenceNow: number,
  headItems: Array<{
    count: number;
    href: string;
    label: string;
    oldestDays: number | null;
  }> = []
) {
  const typeLabels = {
    accounts: "Job cards to open",
    approvals: "Approvals pending",
    finance: "Overdue invoices",
    ticketing: "Ticketing follow-ups",
  } satisfies Record<string, string>;
  const buckets = new Map<
    string,
    { count: number; href: string; label: string; oldestDays: number | null }
  >();

  for (const action of urgentActions) {
    const existing = buckets.get(action.type);
    const oldestDays = daysSinceIso(action.createdAt, referenceNow);
    if (!existing) {
      buckets.set(action.type, {
        count: 1,
        href: action.href,
        label: typeLabels[action.type] ?? action.type,
        oldestDays,
      });
      continue;
    }
    existing.count += 1;
    if (oldestDays !== null && (existing.oldestDays === null || oldestDays > existing.oldestDays)) {
      existing.oldestDays = oldestDays;
    }
  }

  const items = [
    ...headItems,
    ...Array.from(buckets.values()).sort((left, right) => right.count - left.count),
  ].slice(0, 5);
  const oldestDays = items.reduce<number | null>((oldest, item) => {
    if (item.oldestDays === null) {
      return oldest;
    }
    return oldest === null ? item.oldestDays : Math.max(oldest, item.oldestDays);
  }, null);

  return {
    items,
    oldestDays,
    totalOpen: items.reduce((sum, item) => sum + item.count, 0),
  };
}

interface HeadAssignmentSlaItem {
  count: number;
  entityId: string;
  entityType: "query" | "jobCard";
  href: string;
  label: string;
  oldestDays: null;
}

interface AssignmentQueryRow {
  _id: string;
  contractingOwnerId?: string;
  queryCode: string;
  salesStatus: string;
  ticketingOwnerId?: string;
  ticketingScope?: string;
}

interface AssignmentJobCardRow {
  _id: string;
  jobCode: string;
  operationsOwnerId?: string;
  status: string;
}

function hasAnyDashboardRole(roles: Set<string>, expected: string[]) {
  return expected.some((role) => roles.has(role));
}

function appendContractingAssignments(
  items: HeadAssignmentSlaItem[],
  queries: AssignmentQueryRow[],
  closedSales: Set<string>
) {
  for (const query of queries) {
    if (items.length >= 5) {
      return;
    }
    if (closedSales.has(query.salesStatus) || query.contractingOwnerId) {
      continue;
    }
    const entityId = String(query._id);
    items.push({
      count: 1,
      entityId,
      entityType: "query",
      href: getNotificationHref({
        entityId,
        entityType: "query",
        title: "Query ready for assignment",
      }),
      label: `${query.queryCode} — assign Contracting SPOC`,
      oldestDays: null,
    });
  }
}

function appendOperationsAssignments(
  items: HeadAssignmentSlaItem[],
  jobCards: AssignmentJobCardRow[]
) {
  for (const job of jobCards) {
    if (items.length >= 5) {
      return;
    }
    if (job.status === "Closed" || job.operationsOwnerId) {
      continue;
    }
    const entityId = String(job._id);
    items.push({
      count: 1,
      entityId,
      entityType: "jobCard",
      href: getNotificationHref({
        entityId,
        entityType: "jobCard",
        title: "Assign operations owner",
      }),
      label: `${job.jobCode} — assign Operations owner`,
      oldestDays: null,
    });
  }
}

function appendTicketingAssignments(items: HeadAssignmentSlaItem[], queries: AssignmentQueryRow[]) {
  for (const query of queries) {
    if (items.length >= 5) {
      return;
    }
    if (!queryNeedsTicketingHeadIntakeAlert(query)) {
      continue;
    }
    const entityId = String(query._id);
    items.push({
      count: 1,
      entityId,
      entityType: "query",
      href: getNotificationHref({
        entityId,
        entityType: "query",
        title: "Assign Ticketing SPOC",
      }),
      label: `${query.queryCode} — assign Ticketing SPOC`,
      oldestDays: null,
    });
  }
}

export function buildHeadAssignmentSlaItems(
  access: { roles: string[] },
  queries: AssignmentQueryRow[],
  jobCards: AssignmentJobCardRow[]
) {
  if (!isHead(access)) {
    return [];
  }
  const items: HeadAssignmentSlaItem[] = [];
  const closedSales = new Set(["Order Confirmed", "Order Lost"]);
  const roles = new Set(access.roles);

  if (hasAnyDashboardRole(roles, ["Contracting Head", "Admin", "Directors"])) {
    appendContractingAssignments(items, queries, closedSales);
  }

  if (hasAnyDashboardRole(roles, ["Operations Head", "Admin", "Directors"])) {
    appendOperationsAssignments(items, jobCards);
  }

  if (hasAnyDashboardRole(roles, ["Head of Ticketing", "Admin", "Directors"])) {
    appendTicketingAssignments(items, queries);
  }

  return items;
}

export function buildPipelineSnapshot(
  queries: Array<{
    budgetAmount?: number;
    contractingStatus?: string;
    leadStage?: string;
    paxCount?: number;
    salesStatus?: string;
  }>
) {
  return LEAD_STAGES.map((stage) => {
    const stageQueries = queries.filter((q) => resolveSalesPipelineStage(q) === stage);
    const value = stageQueries.reduce(
      (sum, query) => sum + (query.budgetAmount ?? 0) * Math.max(query.paxCount ?? 1, 1),
      0
    );
    const weight = PIPELINE_STAGE_WEIGHTS[stage];
    return {
      count: stageQueries.length,
      stage,
      value,
      weighted: Math.round(value * weight),
    };
  });
}

export function buildTicketAttentionQueue(
  tickets: Array<{ _id: string; ticketNumber?: string; ticketStatus: string }>
) {
  return tickets
    .filter((ticket) => isCounted("ticketsAttention", ticket))
    .slice(0, 8)
    .map((ticket) => ({
      // SAFETY: tickets is populated exclusively from the tickets table query above.
      id: ticket._id as Id<"tickets">,
      ticketNumber: ticket.ticketNumber || ticket._id,
      ticketStatus: ticket.ticketStatus,
    }));
}

export function buildOverdueInvoices({
  invoices,
  jobCards,
  nowDate,
}: {
  invoices: Array<{
    _id: string;
    jobCardId?: string;
    invoiceNumber: string;
    balanceAmount: number;
    dueDate?: string;
  }>;
  jobCards: Array<{ _id: string; clientName?: string }>;
  nowDate: string;
}) {
  const jobCardById = new Map(jobCards.map((job) => [job._id, job]));

  return invoices
    .filter((invoice) => invoice.balanceAmount > 0 && invoice.dueDate && invoice.dueDate < nowDate)
    .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))
    .slice(0, 8)
    .map((invoice) => {
      const job = invoice.jobCardId ? jobCardById.get(invoice.jobCardId) : null;
      return {
        balanceAmount: invoice.balanceAmount,
        clientName: job?.clientName ?? "",
        dueDate: invoice.dueDate ?? "",
        // SAFETY: invoices is populated exclusively from the invoices table query above.
        id: invoice._id as Id<"invoices">,
        invoiceNumber: invoice.invoiceNumber,
      };
    });
}

type SummaryMetricDomain =
  | "approvals"
  | "invoices"
  | "jobCards"
  | "proposals"
  | "queries"
  | "tickets"
  | "travellers"
  | "visas";

function isSummaryMetricDomain(value: string): value is SummaryMetricDomain {
  switch (value) {
    case "approvals":
    case "invoices":
    case "jobCards":
    case "proposals":
    case "queries":
    case "tickets":
    case "travellers":
    case "visas":
      return true;
    default:
      return false;
  }
}

type MetricAggregate = Awaited<ReturnType<typeof loadMetricTotals>>;

interface SummaryPermissions {
  approvals: boolean;
  finance: boolean;
  jobCards: boolean;
  proposals: boolean;
  queries: boolean;
  tickets: boolean;
  travellers: boolean;
  visas: boolean;
}

function createSummaryAggregateReader({
  aggregate,
  canUseOrganizationAggregates,
  needsGroupRows,
  jobCardTotals,
  permissions,
}: {
  aggregate: MetricAggregate;
  canUseOrganizationAggregates: boolean;
  /** The reader has only some groups of a trip, which no stored total tells apart. */
  needsGroupRows: boolean;
  jobCardTotals: MetricValues | null;
  permissions: SummaryPermissions;
}) {
  const domainAccess = {
    approvals: permissions.approvals,
    invoices: permissions.finance,
    jobCards: permissions.jobCards,
    proposals: permissions.proposals,
    queries: permissions.queries,
    tickets: permissions.tickets,
    travellers: permissions.travellers,
    visas: permissions.visas,
  } satisfies Record<SummaryMetricDomain, boolean>;
  const canReadDomain = (key: string) => {
    const [domain] = key.split(".");
    return Boolean(domain && isSummaryMetricDomain(domain) && domainAccess[domain]);
  };
  const isOfGroups = (key: string) => GROUP_TABLES.some((table) => key.startsWith(`${table}.`));
  const canUseKey = (key: string) =>
    aggregate.complete &&
    canUseOrganizationAggregates &&
    canReadDomain(key) &&
    !(needsGroupRows && isOfGroups(key));
  return {
    canUseKey,
    value: (key: string, fallback: number) => {
      if (canUseKey(key)) {
        return aggregateMetric(aggregate.values, key, fallback);
      }
      const isJobCardTotal = key.startsWith("tickets.") || key.startsWith("travellers.");
      return jobCardTotals && isJobCardTotal && canReadDomain(key)
        ? aggregateMetric(jobCardTotals, key)
        : fallback;
    },
  };
}

function jobProgressValue(
  jobAggregateById: Map<string, MetricAggregate>,
  jobId: string,
  key: string,
  fallback: number
) {
  const jobAggregate = jobAggregateById.get(String(jobId));
  return jobAggregate?.complete ? aggregateMetric(jobAggregate.values, key, fallback) : fallback;
}

interface DashboardProgressInput {
  activeJobs: Doc<"jobCards">[];
  /** Pax of the reader's own groups, on Job Cards of which they have only some. */
  groupPax: Map<string, number>;
  jobAggregateById: Map<string, MetricAggregate>;
  queriesById: Map<string, Doc<"queries">>;
  travellersByJobCard: Map<Id<"jobCards">, Doc<"travellers">[]>;
  visaTravellerIds: ReadonlySet<Id<"travellers">>;
}

/** Which of these travellers have a visa record. Only a ready status needs one behind it. */
async function withVisaRecord(ctx: QueryCtx, travellers: readonly Doc<"travellers">[]) {
  const records = await Promise.all(
    travellers
      .filter(({ visaStatus }) => isVisaReady({ hasVisaRecord: true, visaStatus }))
      .map(({ _id }) =>
        ctx.db
          .query("visaRecords")
          .withIndex("by_travellerId", (q) => q.eq("travellerId", _id))
          .first()
      )
  );
  return new Set(records.flatMap((record) => (record ? [record.travellerId] : [])));
}

const countVisasReady = (
  travellers: readonly Doc<"travellers">[],
  visaTravellerIds: ReadonlySet<Id<"travellers">>
) =>
  travellers.filter(({ _id, visaStatus }) =>
    isVisaReady({ hasVisaRecord: visaTravellerIds.has(_id), visaStatus })
  ).length;

function buildActiveTourRows({
  activeJobs,
  groupPax,
  jobAggregateById,
  queriesById,
  travellersByJobCard,
  visaTravellerIds,
}: DashboardProgressInput) {
  return activeJobs.slice(0, 6).map((job) => {
    const linkedQuery = job.queryId ? queriesById.get(String(job.queryId)) : null;
    const jobTravellers = travellersByJobCard.get(job._id) ?? [];
    const jobTravellerTotal = jobProgressValue(
      jobAggregateById,
      job._id,
      "travellers.total",
      jobTravellers.length
    );
    const jobTicketsIssued = jobProgressValue(
      jobAggregateById,
      job._id,
      "travellers.ticketIssued",
      jobTravellers.filter((traveller) => traveller.ticketStatus === "Issued").length
    );
    const jobVisasApproved = jobProgressValue(
      jobAggregateById,
      job._id,
      "travellers.visaApproved",
      countVisasReady(jobTravellers, visaTravellerIds)
    );
    return {
      clientName: job.clientName,
      contractingOwnerName: linkedQuery?.contractingOwnerName ?? "",
      destination: job.destination ?? "",
      id: job._id,
      jobCode: job.jobCode,
      pax: groupPax.get(job._id) ?? job.confirmedPax,
      queryCode: linkedQuery?.queryCode ?? "",
      status: job.status,
      ticketingOwnerName: linkedQuery?.ticketingOwnerName ?? "",
      ticketProgress: percent(jobTicketsIssued, jobTravellerTotal),
      travelStartDate: job.travelStartDate ?? "",
      visaProgress: percent(jobVisasApproved, jobTravellerTotal),
    };
  });
}

function departureReadiness(ticketProgress: number, visaProgress: number) {
  if (ticketProgress >= 100 && visaProgress >= 100) {
    return "Ready" as const;
  }
  return visaProgress < 100 ? ("Docs pending" as const) : ("Ticketing" as const);
}

function buildUpcomingDepartureRows({
  activeJobs,
  groupPax,
  jobAggregateById,
  nowDate,
  queriesById,
  travellersByJobCard,
  visaTravellerIds,
}: DashboardProgressInput & { nowDate: string }) {
  return activeJobs
    .filter((job) => job.travelStartDate && job.travelStartDate >= nowDate)
    .sort((a, b) => String(a.travelStartDate).localeCompare(String(b.travelStartDate)))
    .slice(0, 6)
    .map((job) => {
      const linkedQuery = job.queryId ? queriesById.get(String(job.queryId)) : null;
      const jobTravellers = travellersByJobCard.get(job._id) ?? [];
      const jobTravellerTotal = jobProgressValue(
        jobAggregateById,
        job._id,
        "travellers.total",
        jobTravellers.length
      );
      const ticketProgress = percent(
        jobProgressValue(
          jobAggregateById,
          job._id,
          "travellers.ticketIssued",
          jobTravellers.filter((traveller) => traveller.ticketStatus === "Issued").length
        ),
        jobTravellerTotal
      );
      const visaProgress = percent(
        jobProgressValue(
          jobAggregateById,
          job._id,
          "travellers.visaApproved",
          countVisasReady(jobTravellers, visaTravellerIds)
        ),
        jobTravellerTotal
      );
      return {
        clientName: job.clientName,
        contractingOwnerName: linkedQuery?.contractingOwnerName ?? "",
        destination: job.destination ?? "",
        id: job._id,
        jobCode: job.jobCode,
        pax: groupPax.get(job._id) ?? job.confirmedPax,
        queryCode: linkedQuery?.queryCode ?? "",
        readiness: departureReadiness(ticketProgress, visaProgress),
        ticketingOwnerName: linkedQuery?.ticketingOwnerName ?? "",
        tourManagerName: job.tourManagerName ?? "",
        travelStartDate: job.travelStartDate ?? "",
      };
    });
}

function metricPeriodValue(
  canUseAggregateKey: (key: string) => boolean,
  key: string,
  aggregate: MetricAggregate | null,
  fallback: number
) {
  return canUseAggregateKey(key) && aggregate?.complete
    ? aggregateMetric(aggregate.values, key)
    : fallback;
}

function previousDepartureCount(allActiveJobs: Doc<"jobCards">[], nowDate: string) {
  return allActiveJobs.filter(
    (job) =>
      job.travelStartDate &&
      job.travelStartDate >= daysFromIso(nowDate, -60) &&
      job.travelStartDate <= daysFromIso(nowDate, -31)
  ).length;
}

function summaryQueryTypes(cementScope: boolean) {
  return cementScope ? [...CEMENT_QUERY_TYPES] : QUERY_TYPES;
}

function loadJobProgressAggregates(
  ctx: QueryCtx,
  aggregateComplete: boolean,
  progressJobs: Doc<"jobCards">[],
  dateRange: Parameters<typeof loadMetricTotals>[2],
  options: Parameters<typeof loadMetricTotals>[3]
) {
  if (!aggregateComplete) {
    return [];
  }
  return Promise.all(
    progressJobs.map(
      async (job) =>
        [
          String(job._id),
          await loadMetricTotals(ctx, `job:${String(job._id)}`, dateRange, options),
        ] as const
    )
  );
}

/**
 * Stored totals and `confirmedPax` are the whole trip's. For a Job Card of which the reader has only
 * some groups, those groups' own travellers and pax take their place.
 */
async function loadGroupProgress(
  ctx: QueryCtx,
  {
    groups,
    jobs,
    readTravellers,
  }: { groups: OwnGroups; jobs: Doc<"jobCards">[]; readTravellers: boolean }
) {
  return await Promise.all(
    jobs
      .flatMap((job) => {
        const scope = groups.get(job._id);
        return scope ? [{ job, scope }] : [];
      })
      .map(async (departure) => {
        const [pax, travellers] = await Promise.all([
          departurePax(ctx, departure),
          readTravellers ? departureTravellers(ctx, departure) : [],
        ]);
        return { id: departure.job._id, pax, travellers };
      })
  );
}

function visibleUrgentActions(actions: UrgentAction[], canViewFinance: boolean) {
  return canViewFinance ? actions : actions.filter((action) => action.type !== "finance");
}

function summaryQueryCounts(
  canUseAggregates: boolean,
  queryTypes: readonly QueryType[],
  aggregate: MetricAggregate,
  records: Array<{ queryType: string }>,
  metricSuffix: "active" | "confirmed" | "lost"
) {
  if (!canUseAggregates) {
    return countQueriesByType(records, queryTypes);
  }
  return queryTypes.map((type) => ({
    count: aggregateMetric(aggregate.values, `queries.type.${type}.${metricSuffix}`),
    type,
  }));
}

export const getPortalSummary = convexQuery({
  args: {
    dateRange: portalDateRangeValidator,
    /** The reader's calendar day, YYYY-MM-DD. Left out, it is the day in India at referenceNow. */
    referenceDate: v.optional(v.string()),
    referenceNow: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_DASHBOARD);
    const canViewApprovals = access.permissions.includes(PERMISSIONS.VIEW_APPROVALS);
    const canViewFinance = access.permissions.includes(PERMISSIONS.VIEW_FINANCE);
    const canViewJobCards = access.permissions.includes(PERMISSIONS.VIEW_JOB_CARDS);
    const canViewProposals = access.permissions.includes(PERMISSIONS.VIEW_PROPOSALS);
    const canViewQueries = access.permissions.includes(PERMISSIONS.VIEW_QUERIES);
    const canViewTickets = access.permissions.includes(PERMISSIONS.VIEW_TICKETING);
    const canViewTravellers = access.permissions.includes(PERMISSIONS.VIEW_TRAVELLERS);
    const canViewVisa = access.permissions.includes(PERMISSIONS.VIEW_VISA);
    const dateRange = args.dateRange ?? undefined;
    const aggregateScope = shouldApplyCementScope(access) ? "cement" : "all";
    const publicationState = await loadMetricPublicationState(ctx);
    const aggregate = await loadMetricTotals(ctx, aggregateScope, dateRange, {
      publicationState,
      referenceNow: args.referenceNow,
    });
    const canUseOrganizationAggregates = canSeeAllPortalRecords(access) || isHead(access);
    const needsFallbackRows = !(aggregate.complete && canUseOrganizationAggregates);
    const referenceNow =
      args.referenceNow ?? aggregate.updatedAt ?? aggregate.readiness.lastCompletedAt ?? 0;
    // Departures and due dates are calendar days, read on the same day as the lists on the home.
    const nowDate = args.referenceDate
      ? assertReferenceDate(args.referenceDate)
      : indiaCalendarDate(referenceNow);
    const snapshot = await loadDashboardSummarySnapshot(ctx, access, dateRange, {
      needsFallbackRows,
      nowDate,
      storedTotalsReady: aggregate.complete,
    });
    const {
      approvals,
      invoices,
      jobCards,
      overdue,
      proposals,
      queries,
      tickets,
      travellers,
      visas,
    } = snapshot;

    const jobCardByIdForTravellers = new Map(jobCards.map((job) => [job._id, job]));
    const travellersByJobCard = groupByJobCardId(travellers);

    const queryTypesForCounts = summaryQueryTypes(shouldApplyCementScope(access));

    const activeJobs = jobCards.filter((job) => isCounted("jobCardsOpen", job));
    const progressJobs = Array.from(
      new Map(
        [
          ...activeJobs.slice(0, 6),
          ...activeJobs
            .filter((job) => job.travelStartDate && job.travelStartDate >= nowDate)
            .sort((a, b) => String(a.travelStartDate).localeCompare(String(b.travelStartDate)))
            .slice(0, 6),
        ].map((job) => [String(job._id), job])
      ).values()
    );
    const [jobAggregateEntries, groupProgress] = await Promise.all([
      loadJobProgressAggregates(
        ctx,
        aggregate.complete,
        progressJobs.filter((job) => !snapshot.groups.has(job._id)),
        dateRange,
        { publicationState, referenceNow }
      ),
      loadGroupProgress(ctx, {
        groups: snapshot.groups,
        jobs: progressJobs,
        readTravellers: canViewTravellers,
      }),
    ]);
    const groupPax = new Map(groupProgress.map(({ id, pax }) => [String(id), pax]));
    const progressTravellers = new Map([
      ...travellersByJobCard,
      ...groupProgress.map(
        ({ id, travellers: own }) => [id, filterRecordsByDateRange(own, dateRange)] as const
      ),
    ]);
    const jobAggregateById = new Map(jobAggregateEntries);
    const queriesById = new Map(queries.map((queryRow) => [String(queryRow._id), queryRow]));
    const ticketsIssued = countRows("ticketsIssued", tickets);
    // Travellers, as in the stored total: a traveller can have several visa records, or none.
    const visaTravellerIds = canViewVisa ? await withVisaRecord(ctx, travellers) : new Set([]);
    const visaApproved = countVisasReady(travellers, visaTravellerIds);
    const roomingDone = travellers.filter((traveller) => traveller.hotelAllocation).length;
    const guestDataDone = travellers.filter(
      (traveller) => traveller.fullName && traveller.travelHub && traveller.foodPreference
    ).length;
    const expectedPayment = invoices.reduce((sum, invoice) => sum + invoice.expectedAmount, 0);
    const receivedPayment = invoices.reduce((sum, invoice) => sum + invoice.receivedAmount, 0);
    const outstandingAmount = invoices.reduce(
      (sum, invoice) => sum + Math.max(invoice.balanceAmount ?? 0, 0),
      0
    );
    const revenuePipeline = invoices.reduce((sum, invoice) => sum + invoice.expectedAmount, 0);
    const activeQueryRecords = queries.filter(isActiveQuery);
    const confirmedQueryRecords = queries.filter(isConfirmedQuery);
    const closedQueryRecords = queries.filter(isClosedQuery);
    const departures30d = jobCards.filter((job) => isCounted("departures30d", job, nowDate)).length;
    const passportDone = travellers.filter(
      (traveller) => traveller.passportStatus === "Received"
    ).length;
    const tourManagerDone = travellers.filter((traveller) => {
      const job = jobCardByIdForTravellers.get(traveller.jobCardId);
      return Boolean(job?.tourManagerName || job?.tourManagerId);
    }).length;

    const { canUseKey: canUseAggregateKey, value: aggregateValue } = createSummaryAggregateReader({
      aggregate,
      canUseOrganizationAggregates,
      jobCardTotals: snapshot.jobCardTotals,
      needsGroupRows: snapshot.needsGroupRows,
      permissions: {
        approvals: canViewApprovals,
        finance: canViewFinance,
        jobCards: canViewJobCards,
        proposals: canViewProposals,
        queries: canViewQueries,
        tickets: canViewTickets,
        travellers: canViewTravellers,
        visas: canViewVisa,
      },
    });
    const aggregateActiveQueries = aggregateValue("queries.active", activeQueryRecords.length);
    const aggregateConfirmedQueries = aggregateValue(
      "queries.confirmed",
      confirmedQueryRecords.length
    );
    const aggregateJobCardsOpen = aggregateValue("jobCards.open", activeJobs.length);
    const aggregateTravellerTotal = aggregateValue("travellers.total", travellers.length);
    const aggregateGuestDataDone = aggregateValue("travellers.guestDataDone", guestDataDone);
    const aggregatePassportDone = aggregateValue("travellers.passportDone", passportDone);
    const aggregateRoomingDone = aggregateValue("travellers.roomingDone", roomingDone);
    const aggregateTravellerTicketsIssued = aggregateValue(
      "travellers.ticketIssued",
      ticketsIssued
    );
    const aggregateTourManagerDone = aggregateValue("travellers.tourManagerDone", tourManagerDone);
    const aggregateVisaApproved = aggregateValue("travellers.visaApproved", visaApproved);
    const aggregateExpectedPayment = aggregateValue("invoices.expected", expectedPayment);
    const aggregateReceivedPayment = aggregateValue("invoices.received", receivedPayment);
    const aggregateOutstandingAmount = aggregateValue("invoices.outstanding", outstandingAmount);
    const aggregateTicketsIssued = aggregateValue("tickets.issued", ticketsIssued);
    // Stored totals are kept by the day in India, so the 30-day changes are measured on it too.
    const storedDay = indiaCalendarDate(referenceNow);
    const last30Range = { from: daysFromIso(storedDay, -30), to: storedDay };
    const prior30Range = { from: daysFromIso(storedDay, -60), to: daysFromIso(storedDay, -31) };
    const trendOptions = { publicationState, referenceNow: referenceNow || undefined };
    // Whoever counts rows takes the changes from those rows too, so no stored day is read for them.
    const [last30Aggregate, prior30Aggregate] = await Promise.all(
      [last30Range, prior30Range].map((range) =>
        needsFallbackRows ? null : loadMetricTotals(ctx, aggregateScope, range, trendOptions)
      )
    );
    const last30ActiveQueries = filterRecordsByDateRange(queries, last30Range).filter(
      isActiveQuery
    );
    const prior30ActiveQueries = filterRecordsByDateRange(queries, prior30Range).filter(
      isActiveQuery
    );
    const last30ProposalsSent = filterRecordsByDateRange(proposals, last30Range).filter(
      isSentProposal
    );
    const prior30ProposalsSent = filterRecordsByDateRange(proposals, prior30Range).filter(
      isSentProposal
    );
    const last30Confirmed = filterRecordsByDateRange(queries, last30Range).filter(isConfirmedQuery);
    const prior30Confirmed = filterRecordsByDateRange(queries, prior30Range).filter(
      isConfirmedQuery
    );
    const last30OpenJobs = filterRecordsByDateRange(activeJobs, last30Range);
    const prior30OpenJobs = filterRecordsByDateRange(activeJobs, prior30Range);

    const ticketAttentionQueue = buildTicketAttentionQueue(tickets);
    const overdueInvoices = buildOverdueInvoices({ ...overdue, nowDate });
    const urgentActions = buildUrgentActions({
      approvals,
      invoices: overdue.invoices,
      nowDate,
      ...snapshot.ordersToOpen,
      tickets,
    });
    const permittedUrgentActions = visibleUrgentActions(urgentActions, canViewFinance);
    const ownedWorkSla = buildOwnedWorkSla(
      permittedUrgentActions,
      referenceNow,
      buildHeadAssignmentSlaItems(access, queries, jobCards)
    );

    return {
      activeTours: buildActiveTourRows({
        activeJobs,
        groupPax,
        jobAggregateById,
        queriesById,
        travellersByJobCard: progressTravellers,
        visaTravellerIds,
      }),
      aggregateCoverage: formatAggregateCoverage(aggregate),
      capacity: [],
      closedQueriesByType: summaryQueryCounts(
        canUseAggregateKey("queries.active"),
        queryTypesForCounts,
        aggregate,
        closedQueryRecords,
        "lost"
      ),
      confirmedQueriesByType: summaryQueryCounts(
        canUseAggregateKey("queries.active"),
        queryTypesForCounts,
        aggregate,
        confirmedQueryRecords,
        "confirmed"
      ),
      departmentWorkflow: [
        {
          label: "Sales open leads",
          percent: percent(
            aggregateActiveQueries,
            Math.max(aggregateValue("queries.total", queries.length), 1)
          ),
          value: aggregateActiveQueries,
        },
        {
          label: "Contracting in progress",
          percent: percent(
            snapshot.withContracting,
            Math.max(aggregateValue("queries.total", queries.length), snapshot.withContracting, 1)
          ),
          value: snapshot.withContracting,
        },
        {
          label: "Ops active groups",
          percent: percent(
            aggregateJobCardsOpen,
            Math.max(aggregateValue("jobCards.total", jobCards.length), 1)
          ),
          value: aggregateJobCardsOpen,
        },
        {
          label: "Ticketing issued",
          percent: percent(aggregateTravellerTicketsIssued, aggregateTravellerTotal),
          value: aggregateTravellerTicketsIssued,
        },
        {
          label: "Finance pending",
          percent: canViewFinance ? percent(aggregateReceivedPayment, aggregateExpectedPayment) : 0,
          value: canViewFinance ? aggregateOutstandingAmount : 0,
        },
      ],
      generatedAt: new Date(referenceNow).toISOString(),
      metrics: {
        activeQueries: aggregateActiveQueries,
        confirmedJobs: aggregateConfirmedQueries,
        departures30d,
        jobCardsOpen: aggregateJobCardsOpen,
        jobCardsPending: snapshot.jobCardsPending,
        outstandingAmount: canViewFinance ? aggregateOutstandingAmount : 0,
        paymentPending: canViewFinance
          ? aggregateValue("invoices.pending", countRows("outstanding", invoices))
          : 0,
        pendingApprovals: aggregateValue(
          "approvals.pending",
          countRows("pendingApprovals", approvals)
        ),
        proposalsSent: aggregateValue("proposals.sent", proposals.filter(isSentProposal).length),
        revenuePipeline: canViewFinance ? aggregateValue("invoices.expected", revenuePipeline) : 0,
        ticketsIssued: aggregateTicketsIssued,
        ticketsPending: aggregateValue("tickets.pending", countRows("ticketsPending", tickets)),
        visaPending: aggregateValue("visas.pending", countRows("visaPending", visas)),
      },
      metricTrends: {
        activeQueries: buildMetricTrend(
          metricPeriodValue(
            canUseAggregateKey,
            "queries.active",
            last30Aggregate,
            last30ActiveQueries.length
          ),
          metricPeriodValue(
            canUseAggregateKey,
            "queries.active",
            prior30Aggregate,
            prior30ActiveQueries.length
          )
        ),
        confirmedJobs: buildMetricTrend(
          metricPeriodValue(
            canUseAggregateKey,
            "queries.confirmed",
            last30Aggregate,
            last30Confirmed.length
          ),
          metricPeriodValue(
            canUseAggregateKey,
            "queries.confirmed",
            prior30Aggregate,
            prior30Confirmed.length
          )
        ),
        departures30d: buildMetricTrend(departures30d, previousDepartureCount(activeJobs, nowDate)),
        jobCardsOpen: buildMetricTrend(
          metricPeriodValue(
            canUseAggregateKey,
            "jobCards.open",
            last30Aggregate,
            last30OpenJobs.length
          ),
          metricPeriodValue(
            canUseAggregateKey,
            "jobCards.open",
            prior30Aggregate,
            prior30OpenJobs.length
          )
        ),
        proposalsSent: buildMetricTrend(
          metricPeriodValue(
            canUseAggregateKey,
            "proposals.sent",
            last30Aggregate,
            last30ProposalsSent.length
          ),
          metricPeriodValue(
            canUseAggregateKey,
            "proposals.sent",
            prior30Aggregate,
            prior30ProposalsSent.length
          )
        ),
      },
      myTeam: [],
      overdueInvoices: canViewFinance ? overdueInvoices : [],
      ownedWorkSla,
      partialTotals: snapshot.partialTotals,
      pipelineSnapshot: canUseAggregateKey("queries.active")
        ? aggregatePipelineSnapshot(aggregate.values)
        : buildPipelineSnapshot(queries),
      progress: {
        guestData: {
          done: aggregateGuestDataDone,
          percent: percent(aggregateGuestDataDone, aggregateTravellerTotal),
          total: aggregateTravellerTotal,
        },
        passport: {
          done: aggregatePassportDone,
          percent: percent(aggregatePassportDone, aggregateTravellerTotal),
          total: aggregateTravellerTotal,
        },
        payment: {
          done: canViewFinance ? aggregateReceivedPayment : 0,
          percent: canViewFinance ? percent(aggregateReceivedPayment, aggregateExpectedPayment) : 0,
          total: canViewFinance ? aggregateExpectedPayment : 0,
        },
        rooming: {
          done: aggregateRoomingDone,
          percent: percent(aggregateRoomingDone, aggregateTravellerTotal),
          total: aggregateTravellerTotal,
        },
        tickets: {
          done: aggregateTravellerTicketsIssued,
          percent: percent(aggregateTravellerTicketsIssued, aggregateTravellerTotal),
          total: aggregateTravellerTotal,
        },
        tourManager: {
          done: aggregateTourManagerDone,
          percent: percent(aggregateTourManagerDone, aggregateTravellerTotal),
          total: aggregateTravellerTotal,
        },
        visas: {
          done: aggregateVisaApproved,
          percent: percent(aggregateVisaApproved, aggregateTravellerTotal),
          total: aggregateTravellerTotal,
        },
      },
      queriesByType: summaryQueryCounts(
        canUseAggregateKey("queries.active"),
        queryTypesForCounts,
        aggregate,
        activeQueryRecords,
        "active"
      ),
      recentActivity: [],
      ticketAttentionQueue,
      ticketingStats: {
        cancelReq: TICKET_SET_STATUSES.refundOrCancelled.reduce(
          (sum, status) =>
            sum +
            aggregateValue(
              `tickets.status.${status}`,
              tickets.filter((ticket) => ticket.ticketStatus === status).length
            ),
          0
        ),
        onHold: aggregateValue(
          "tickets.status.Pending Issue",
          countRows("ticketsPending", tickets)
        ),
        reissue: aggregateValue(
          "tickets.status.Reissue Required",
          countRows("ticketsReissue", tickets)
        ),
        upcomingDep: departures30d,
      },
      totalsFromNewest: snapshot.partialTotals.length > 0 ? OPERATIONAL_DETAIL_LIMIT : null,
      upcomingDepartures: buildUpcomingDepartureRows({
        activeJobs,
        groupPax,
        jobAggregateById,
        nowDate,
        queriesById,
        travellersByJobCard: progressTravellers,
        visaTravellerIds,
      }),
      urgentActions: permittedUrgentActions,
    };
  },
  returns: portalSummaryResultValidator,
});
