import { formatMoney } from "@convex/lib/money";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import {
  buildDashboardKpiHref,
  buildDashboardListUrl,
  buildFigureHref,
  buildPipelineStageHref,
  buildQueryTypeTileHref,
} from "@/lib/portal/dashboardLinks";
import { getVisibleDashboardMetricDefinitions } from "@/lib/portal/dashboardMetrics";
import { stageFill } from "../workspace/stageBar/stageFill";
import {
  changeRemark,
  formatCount,
  formatTotal,
  plural,
  shortAmount,
  shortDay,
  wholeText,
} from "./homeFormat";

/** The server names the totals that may miss older records; every other total is whole. */
const isPartial = (summary, valueKey) => summary.partialTotals?.includes(valueKey) ?? false;

const nextDeparture = (day) => (day ? wholeText(`Next on ${shortDay(day)}`) : null);

/** The tile shortens a large amount, so its remark keeps the whole one for title and screen reader. */
const amountRemark = (amount, counted, short = counted) => ({
  full: `${formatMoney(amount)} on ${counted}`,
  short,
});

/** A second fact about a total, always computed from what the server returned: short, and in full. */
const METRIC_REMARKS = {
  activeQueries: (summary) => changeRemark(summary.metricTrends?.activeQueries),
  confirmedJobs: (summary) => changeRemark(summary.metricTrends?.confirmedJobs),
  departures30d: (summary) => {
    const next = summary.upcomingDepartures?.[0]?.travelStartDate;
    return nextDeparture(next);
  },
  jobCardsOpen: (summary) => changeRemark(summary.metricTrends?.jobCardsOpen),
  outstanding: (summary) =>
    amountRemark(
      summary.metrics.outstandingAmount,
      plural(summary.metrics.paymentPending, "unpaid invoice")
    ),
  pendingApprovals: () => null,
  proposalsSent: (summary) => changeRemark(summary.metricTrends?.proposalsSent),
  revenuePipeline: (summary) =>
    amountRemark(summary.metrics.revenuePipeline, "all invoices", "All invoices"),
  // "None" is only true when every ticket was read. A home with queues counts reissues there.
  ticketsPending: (summary, blocks) => {
    if (blocks.has("queues")) {
      return null;
    }
    const reissue = summary.ticketingStats?.reissue;
    if (reissue) {
      return wholeText(`${formatCount(reissue)} more to reissue`);
    }
    return isPartial(summary, "ticketsPending") ? null : wholeText("None to reissue");
  },
  // Visa records and travellers are read separately, so "x of y done" would compare two sets.
  visaPending: () => null,
};

/**
 * The home lists the departures it counts, so the total and the next date come from that list. It
 * holds every group that leaves in the next 30 days, whenever its Job Card was opened.
 */
function listedDepartures(departures) {
  const next = departures?.rows[0]?.travelStartDate;
  return {
    everyPeriod: true,
    href: buildDashboardKpiHref("departures30d"),
    partial: false,
    remark: nextDeparture(next),
    value: departures ? formatTotal(departures.total, departures.complete) : null,
  };
}

export function buildHomeMetrics({ blocks, dateRange, departures, has, personaId, summary }) {
  return getVisibleDashboardMetricDefinitions(personaId, has).map((metric) => {
    const value = summary.metrics[metric.valueKey] ?? 0;
    const isMoney = metric.format === "money";
    const figure = {
      currency: isMoney ? "INR" : null,
      href: buildDashboardKpiHref(metric.id, dateRange),
      id: metric.id,
      label: metric.label,
      partial: isPartial(summary, metric.valueKey),
      remark: METRIC_REMARKS[metric.id](summary, blocks),
      value: isMoney ? shortAmount(value) : formatCount(value),
    };
    return metric.id === "departures30d" && blocks.has("departures")
      ? { ...figure, ...listedDepartures(departures) }
      : figure;
  });
}

const FOLLOW_UP_PERMISSIONS = {
  accounts: P.MANAGE_JOB_CARDS,
  approvals: P.VIEW_APPROVALS,
  finance: P.VIEW_FINANCE,
  ticketing: P.VIEW_TICKETING,
};

/** A follow-up with a block of its own on this home is not repeated in the general list. */
const FOLLOW_UP_BLOCKS = { approvals: "decisions", finance: "overdue" };

/** How many follow-ups and assignments `getPortalSummary` sends at most, with no word on the rest. */
const FOLLOW_UP_LIMIT = 8;
const ASSIGNMENT_LIMIT = 5;

/**
 * False when a list came as long as the server lets it, so there may be more follow-ups than sent.
 * Counted before the kinds with a block of their own are left out: they took places in the list.
 */
export function hasAllAttentionItems(summary) {
  const assignments = (summary.ownedWorkSla?.items ?? []).filter((item) => item.entityId);
  return (
    (summary.urgentActions ?? []).length < FOLLOW_UP_LIMIT && assignments.length < ASSIGNMENT_LIMIT
  );
}

/** Heads get the records that still need an owner; everyone gets the follow-ups they may read. */
export function buildAttentionItems({ blocks, has, summary }) {
  const assignments = (summary.ownedWorkSla?.items ?? []).filter((item) => item.entityId);
  const followUps = (summary.urgentActions ?? []).filter(
    (item) =>
      has(FOLLOW_UP_PERMISSIONS[item.type] ?? P.VIEW_QUERIES) &&
      !blocks.has(FOLLOW_UP_BLOCKS[item.type])
  );
  return [...assignments, ...followUps];
}

/**
 * How many tickets wait for each kind of work. A home with totals already counts the tickets
 * pending issue there, so they are not counted again here.
 */
function buildTicketRows({ blocks, dateRange, summary }) {
  const partial = isPartial(summary, "ticketsPending");
  return [
    !blocks.has("counts") && {
      href: buildFigureHref("ticketsPending", dateRange),
      label: "Tickets pending issue",
      partial,
      value: summary.ticketingStats?.onHold ?? 0,
    },
    {
      href: buildFigureHref("ticketsReissue", dateRange),
      label: "Tickets to reissue",
      partial,
      value: summary.ticketingStats?.reissue ?? 0,
    },
    {
      href: buildFigureHref("ticketsRefundOrCancelled", dateRange),
      label: "Tickets with a refund pending or cancelled",
      partial,
      value: summary.ticketingStats?.cancelReq ?? 0,
    },
  ];
}

/** A number with a block of its own on this home is not repeated in the queues. */
export function buildQueueRows({ blocks, dateRange, has, summary }) {
  const rooming = summary.progress?.rooming;
  return [
    has(P.MANAGE_JOB_CARDS) && {
      href: buildDashboardListUrl({ dateRange, view: "accounts-job-cards" }),
      label: "Job Cards Pending",
      partial: isPartial(summary, "jobCardsPending"),
      value: summary.metrics.jobCardsPending ?? 0,
    },
    has(P.VIEW_CONTRACTING) &&
      !blocks.has("workflow") && {
        href: buildFigureHref("withContracting", dateRange),
        label: "Proposal with Contracting",
        partial: isPartial(summary, "proposalsWithContracting"),
        value: summary.departmentWorkflow?.find((item) => item.label.startsWith("Contracting"))
          ?.value,
      },
    has(P.VIEW_VISA) && {
      href: buildFigureHref("visaPending", dateRange),
      label: "Visa Follow-ups",
      partial: isPartial(summary, "visaPending"),
      value: summary.metrics.visaPending,
    },
    has(P.VIEW_OPERATIONS) &&
      !blocks.has("readiness") && {
        href: buildFigureHref("travellersWithoutHotel", dateRange),
        label: "Rooming Follow-ups",
        partial: isPartial(summary, "travellers"),
        value: (rooming?.total ?? 0) - (rooming?.done ?? 0),
      },
    has(P.VIEW_FINANCE) &&
      has(P.VIEW_APPROVALS) &&
      !blocks.has("decisions") && {
        href: buildFigureHref("pendingApprovals", dateRange),
        label: "Finance Approvals",
        partial: isPartial(summary, "pendingApprovals"),
        value: summary.metrics.pendingApprovals,
      },
    ...(has(P.VIEW_TICKETING) && !blocks.has("tickets")
      ? buildTicketRows({ blocks, dateRange, summary })
      : []),
  ].filter(Boolean);
}

/**
 * Tickets that wait for someone. On a home with this block every count of it stands here, also the
 * one its totals leave out. Groups that leave soon are in the departures of the same home.
 */
export const buildTicketAttentionRows = ({ dateRange, summary }) =>
  buildTicketRows({ blocks: new Set(), dateRange, summary }).filter(Boolean);

/** The one place that says which list stands behind a readiness figure: what is still missing. */
const READINESS_FIGURES = {
  guestData: "travellersDetailsMissing",
  passport: "travellersWithoutPassport",
  payment: "outstanding",
  rooming: "travellersWithoutHotel",
  tourManager: "travellersWithoutTourManager",
  visas: "travellersVisaNotReady",
};

const readinessHref = (part, dateRange) => buildFigureHref(READINESS_FIGURES[part], dateRange);

/** How far the travellers and the money are: done, of how many, and the list of what is missing. */
export function buildReadinessRows({ dateRange, has, summary }) {
  const travellers = (part, label, permission) =>
    has(permission) && has(P.VIEW_TRAVELLERS) && { label, part };
  return [
    travellers("guestData", "Traveller details", P.VIEW_TRAVELLERS),
    travellers("passport", "Passports", P.VIEW_TRAVELLERS),
    travellers("visas", "Visas", P.VIEW_VISA),
    travellers("rooming", "Rooms", P.VIEW_OPERATIONS),
    travellers("tourManager", "Tour manager", P.VIEW_JOB_CARDS),
    has(P.VIEW_FINANCE) && { isMoney: true, label: "Payment received", part: "payment" },
  ].flatMap((row) => {
    const progress = row && summary.progress?.[row.part];
    // Nothing to prepare yet: no traveller, or no invoice.
    if (!progress?.total) {
      return [];
    }
    const { done, percent, total } = progress;
    const partial = isPartial(summary, row.isMoney ? "outstandingAmount" : "travellers");
    const words = row.isMoney ? shortAmount : (count) => formatTotal(count, !partial);
    return [
      {
        href: readinessHref(row.part, dateRange),
        label: row.label,
        // Counted in travellers. Money is received in part, so its list counts unpaid invoices.
        missing: row.isMoney ? null : total - done,
        partial,
        percent: Math.min(100, percent),
        words: `${row.isMoney ? "INR " : ""}${words(done)} of ${words(total)}`,
      },
    ];
  });
}

/** Where the work stands from Sales to Finance, each number with the list it counts. */
export function buildWorkflowRows({ dateRange, has, summary }) {
  const { metrics } = summary;
  const row = (label, figure, valueKey, permission, value = metrics[valueKey]) =>
    has(permission) && {
      href: buildFigureHref(figure, dateRange),
      label,
      partial: isPartial(summary, valueKey),
      value: value ?? 0,
    };
  return [
    row("Sales: open queries", "activeQueries", "activeQueries", P.VIEW_QUERIES),
    row(
      "Contracting: in progress",
      "withContracting",
      "proposalsWithContracting",
      P.VIEW_CONTRACTING,
      summary.departmentWorkflow?.find((item) => item.label.startsWith("Contracting"))?.value
    ),
    row("Operations: open Job Cards", "jobCardsOpen", "jobCardsOpen", P.VIEW_JOB_CARDS),
    row("Ticketing: tickets issued", "ticketsIssued", "ticketsIssued", P.VIEW_TICKETING),
    row("Finance: unpaid invoices", "outstanding", "paymentPending", P.VIEW_FINANCE),
  ].filter(Boolean);
}

/** The pipeline splits every query the reader has, so it is short whenever the query totals are. */
export const buildPipelineTotal = (summary) => ({
  label: "The pipeline",
  partial: isPartial(summary, "activeQueries"),
});

export const buildTicketTotal = (summary) => ({
  label: "The ticket count",
  partial: isPartial(summary, "ticketsPending"),
});

export function buildPipelineParts(summary, dateRange) {
  return (summary.pipelineSnapshot ?? []).map((stage) => ({
    count: stage.count,
    detail: stage.value ? `INR ${shortAmount(stage.value)}` : "",
    fill: stageFill(stage.stage),
    href: buildPipelineStageHref(stage.stage, dateRange),
    name: stage.stage,
  }));
}

const queryTypeParts = (rows, bucket, dateRange) =>
  (rows ?? []).map(({ count, type }) => ({
    count,
    href: buildQueryTypeTileHref(bucket, type, dateRange),
    name: type,
  }));

/**
 * How the queries split. Sales reads its own open queries by status, source and type; a director
 * reads the whole pipeline by stage and by type from the summary.
 */
export function buildSplitTabs({ breakdown, dateRange, summary }) {
  if (!breakdown) {
    return [
      { id: "stage", label: "Stage", parts: buildPipelineParts(summary, dateRange) },
      {
        id: "type",
        label: "Active",
        parts: queryTypeParts(summary.queriesByType, "active", dateRange),
      },
      {
        id: "confirmed",
        label: "Confirmed",
        parts: queryTypeParts(summary.confirmedQueriesByType, "confirmed", dateRange),
      },
      {
        id: "lost",
        label: "Lost",
        parts: queryTypeParts(summary.closedQueriesByType, "closed", dateRange),
      },
    ];
  }
  return [
    {
      id: "status",
      label: "Status",
      parts: breakdown.status.map((part) => ({
        ...part,
        href: buildFigureHref("ownOpenQueries", undefined, { salesStatus: part.name }),
      })),
    },
    { id: "source", label: "Source", parts: breakdown.source },
    {
      id: "type",
      label: "Type",
      parts: breakdown.type.map((part) => ({
        ...part,
        href: buildFigureHref("ownOpenQueries", undefined, { queryType: part.name }),
      })),
    },
  ];
}
