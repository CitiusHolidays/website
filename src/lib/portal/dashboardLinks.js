import { FIGURES } from "@convex/crm/figureLists";
import { getNotificationHref } from "./notificationPaths";
import { buildFilterUrl } from "./urlFilterState";

/**
 * @param {{ view: string, listFilters?: Record<string, string>, dateRange?: { from: string | null, to: string | null }, jobCardFilter?: string, deepLink?: { open?: string, id?: string, queryId?: string } }} options
 */
export function buildDashboardListUrl({
  view,
  listFilters = {},
  dateRange,
  jobCardFilter,
  deepLink,
}) {
  const path = VIEW_PATHS[view] || `/portal/${view}`;
  return buildFilterUrl(
    path.startsWith("/") ? path : `/portal/${path}`,
    {
      dateRange: dateRange || { from: null, to: null },
      jobCardFilter: jobCardFilter || "",
      listFilters,
      search: "",
    },
    deepLink
  );
}

const VIEW_PATHS = {
  "accounts-job-cards": "/portal/accounts/job-cards",
  activity: "/portal/activity",
  approvals: "/portal/approvals",
  contracting: "/portal/contracting",
  finance: "/portal/finance",
  hotels: "/portal/hotels",
  "job-cards": "/portal/job-cards",
  pipeline: "/portal/pipeline",
  proposals: "/portal/proposals",
  queries: "/portal/queries",
  tickets: "/portal/tickets",
  visa: "/portal/visa",
};

/**
 * The list that holds exactly the records a number counts, for the same dates. The page and its filters
 * come from the rule the number is counted by.
 * @param {import("@convex/crm/figureLists").FigureId} figureId
 * @param {{ from: string | null, to: string | null }} [dateRange]
 * @param {Record<string, string>} [narrowed] Further filters, for a part of the number.
 */
export function buildFigureHref(figureId, dateRange, narrowed = {}) {
  const { filters, view } = FIGURES[figureId];
  return buildDashboardListUrl({ dateRange, listFilters: { ...filters, ...narrowed }, view });
}

/** Every invoice, and not what the Finance page opens with: what is still owed. */
function buildInvoicesHref(dateRange) {
  const url = buildFigureHref("revenuePipeline", dateRange);
  return `${url}${url.includes("?") ? "&" : "?"}tab=invoices`;
}

/**
 * Drill-down for a dashboard KPI, keyed by its stable metric id (see dashboardMetrics.js).
 * @param {string} metricId
 * @param {{ from: string | null, to: string | null }} [dateRange]
 */
export function buildDashboardKpiHref(metricId, dateRange) {
  if (metricId === "revenuePipeline") {
    return buildInvoicesHref(dateRange);
  }
  return Object.hasOwn(FIGURES, metricId) ? buildFigureHref(metricId, dateRange) : "/portal";
}

const BUCKET_FIGURES = {
  active: "activeQueries",
  closed: "lostQueries",
  confirmed: "confirmedJobs",
};

/**
 * @param {'active' | 'confirmed' | 'closed'} bucket
 * @param {string} queryType
 * @param {{ from: string | null, to: string | null }} [dateRange]
 */
export function buildQueryTypeTileHref(bucket, queryType, dateRange) {
  return buildFigureHref(BUCKET_FIGURES[bucket], dateRange, { queryType });
}

/** @param {{ id: string, type: string, entityType?: string, entityId?: string, href?: string, label?: string }} action */
export function buildUrgentActionHref(action) {
  if (action.href) {
    return action.href;
  }

  const entityId = action.entityId || action.id;
  const entityType = action.entityType || urgentEntityType(action.type);

  if (entityType && entityId) {
    if (action.type === "accounts") {
      return buildDashboardListUrl({
        deepLink: { open: "jobCard", queryId: entityId },
        view: "accounts-job-cards",
      });
    }
    return getNotificationHref({
      entityId,
      entityType,
      title: action.type === "accounts" ? "Order confirmed" : "",
    });
  }

  const hrefByActionType = new Map([
    [
      "approvals",
      buildDashboardListUrl({
        deepLink: { id: entityId, open: "approval" },
        listFilters: { status: "Pending" },
        view: "approvals",
      }),
    ],
    ["finance", buildDashboardListUrl({ view: "finance" })],
    [
      "accounts",
      buildDashboardListUrl({
        deepLink: { open: "jobCard", queryId: entityId },
        view: "accounts-job-cards",
      }),
    ],
    [
      "ticketing",
      buildDashboardListUrl({
        deepLink: { id: entityId, open: "ticket" },
        view: "tickets",
      }),
    ],
  ]);
  return hrefByActionType.get(action.type) ?? "/portal/activity";
}

function urgentEntityType(type) {
  switch (type) {
    case "approvals":
      return "approval";
    case "finance":
      return "invoice";
    case "accounts":
      return "query";
    case "ticketing":
      return "ticket";
    default:
      return "";
  }
}

/** @param {string} type */
export function buildUrgentViewAllHref(type, dateRange) {
  switch (type) {
    case "approvals":
      return buildFigureHref("pendingApprovals", dateRange);
    case "finance":
      return buildDashboardListUrl({ dateRange, view: "finance" });
    case "accounts":
      return buildDashboardListUrl({ dateRange, view: "accounts-job-cards" });
    case "ticketing":
      return buildFigureHref("ticketsAttention", dateRange);
    default:
      return "/portal";
  }
}

export function buildJobCardHref(jobCardId, dateRange) {
  if (jobCardId) {
    return `/portal/job-cards/${jobCardId}`;
  }
  return buildDashboardListUrl({
    dateRange,
    deepLink: { id: jobCardId, open: "jobCard" },
    view: "job-cards",
  });
}

export function buildPipelineStageHref(stage, dateRange) {
  return buildDashboardListUrl({
    dateRange: dateRange || { from: null, to: null },
    listFilters: stage ? { leadStage: stage } : {},
    view: "pipeline",
  });
}
