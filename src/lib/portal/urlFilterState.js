import { isRecordKind } from "./recordLink";
import { isCalendarMonth } from "./travelCalendar";

const FILTER_PARAM_PREFIX = "f_";
/** The calendar view of Sales Queries; `month` belongs to it. */
export const QUERY_CALENDAR_TAB = "calendar";
const KEPT_TABS = new Set([
  "hotels",
  "invoices",
  "rooming",
  "room-count",
  "schedule",
  "pnrs",
  QUERY_CALENDAR_TAB,
]);
/** Links that open a form. Those that open a record are in `RECORD_KINDS`. */
const FORM_DEEP_LINKS = new Set([
  "assignContracting",
  "assignContractingOwner",
  "assignOperationsOwner",
  "assignQueryTeams",
  "assignQueryTicketing",
  "assignTicketingOwner",
  "jobCard",
  "leave_create",
  "queryStatus",
  "salesDecision",
]);

function parsePortalFilterParams(searchParams) {
  const search = searchParams.get("q") ?? "";
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";
  const jc = searchParams.get("jc") ?? "";
  const listFilters = {};
  for (const [key, value] of searchParams.entries()) {
    if (key.startsWith(FILTER_PARAM_PREFIX) && value) {
      listFilters[key.slice(FILTER_PARAM_PREFIX.length)] = value;
    }
  }
  return {
    dateRange: { from, to },
    jobCardFilter: jc,
    listFilters,
    search,
  };
}

/** @param {URLSearchParams} searchParams @param {Array<{ field: string }>} filterConfig */
export function parseUrlFilterState(searchParams, filterConfig = []) {
  const parsed = parsePortalFilterParams(searchParams);
  const allowed = new Set(filterConfig.map((def) => def.field));
  /** @type {Record<string, string>} */
  const listFilters = {};
  for (const [field, value] of Object.entries(parsed.listFilters)) {
    if (!allowed.size || allowed.has(field)) {
      listFilters[field] = value;
    }
  }
  return { ...parsed, listFilters };
}

function serializePortalFilterParams({
  search,
  dateRange,
  jobCardFilter,
  listFilters,
  deepLink = null,
  tab = null,
  month = null,
}) {
  const params = new URLSearchParams();
  const term = (search || "").trim();
  if (term) {
    params.set("q", term);
  }
  if (dateRange?.from) {
    params.set("from", dateRange.from);
  }
  if (dateRange?.to) {
    params.set("to", dateRange.to);
  }
  if (jobCardFilter) {
    params.set("jc", jobCardFilter);
  }
  for (const [field, value] of Object.entries(listFilters || {})) {
    if (value) {
      params.set(`${FILTER_PARAM_PREFIX}${field}`, value);
    }
  }
  if (deepLink?.open) {
    params.set("open", deepLink.open);
    if (deepLink.id) {
      params.set("id", deepLink.id);
    }
    if (deepLink.queryId) {
      params.set("queryId", deepLink.queryId);
    }
  }
  if (KEPT_TABS.has(tab)) {
    params.set("tab", tab);
  }
  if (month) {
    params.set("month", month);
  }
  return params;
}

/** The month a calendar address names, or null for "the current month". */
export function calendarMonthParam(searchParams) {
  const month = searchParams.get("month") || "";
  return isCalendarMonth(month) ? month : null;
}

function recognizedDeepLink(searchParams) {
  const open = searchParams?.get("open") || "";
  const id = searchParams?.get("id") || "";
  const queryId = searchParams?.get("queryId") || "";
  if (!((isRecordKind(open) || FORM_DEEP_LINKS.has(open)) && (id || queryId))) {
    return null;
  }
  return {
    id: id || undefined,
    open,
    queryId: queryId || undefined,
  };
}

/**
 * @param {{ search: string, dateRange: { from: string, to: string }, jobCardFilter: string, listFilters: Record<string, string> }} state
 * @param {Array<{ field: string }>} filterConfig
 * @param {{ preserveDeepLink?: boolean, preserveRouteContext?: boolean, preserveTab?: boolean, searchParams?: URLSearchParams }} options
 */
export function serializeUrlFilterState(state, filterConfig = [], options = {}) {
  const preserveDeepLink = options.preserveRouteContext || options.preserveDeepLink;
  const preserveTab = options.preserveRouteContext || options.preserveTab;
  const deepLink = preserveDeepLink ? recognizedDeepLink(options.searchParams) : null;
  const currentTab = options.searchParams?.get("tab") || "";
  const tab = preserveTab && KEPT_TABS.has(currentTab) ? currentTab : null;
  const month = tab === QUERY_CALENDAR_TAB ? calendarMonthParam(options.searchParams) : null;
  const allowed = new Set(filterConfig.map((def) => def.field));
  const listFilters = {};
  for (const [field, value] of Object.entries(state.listFilters || {})) {
    if (value && (!allowed.size || allowed.has(field))) {
      listFilters[field] = value;
    }
  }
  return serializePortalFilterParams({
    dateRange: state.dateRange,
    deepLink: deepLink?.open ? deepLink : null,
    jobCardFilter: state.jobCardFilter,
    listFilters,
    month,
    search: state.search,
    tab,
  });
}

export function buildFilterUrl(pathname, state, deepLink = null) {
  const params = serializePortalFilterParams({ ...state, deepLink });
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

export function hasAnyFilterState({ search, dateRange, jobCardFilter, listFilters }) {
  if ((search || "").trim()) {
    return true;
  }
  if (jobCardFilter) {
    return true;
  }
  if (dateRange?.from || dateRange?.to) {
    return true;
  }
  return Object.values(listFilters || {}).some(Boolean);
}
