import { withLeadStage } from "./leadStageFilter";
import { getListFilterConfig } from "./listFilterConfig";
import { calendarMonthParam, QUERY_CALENDAR_TAB, serializeUrlFilterState } from "./urlFilterState";

/** Sales Queries as a list, a board or a calendar. The board is its own page. */
export type QueryView = "board" | "calendar" | "list";

interface QueryViewFilters {
  dateRange: { from?: string | null; to?: string | null };
  jobCardFilter: string;
  listFilters: Record<string, string>;
  search: string;
}

export function isQueryCalendarOpen(view: string, searchParams: URLSearchParams) {
  return view === "queries" && searchParams.get("tab") === QUERY_CALENDAR_TAB;
}

/** What the calendar needs from the workspace; null while another view is open. */
export function queryCalendarSlice<Filters>(
  open: boolean,
  filters: Filters,
  searchParams: URLSearchParams
) {
  return open ? { filters, month: calendarMonthParam(searchParams) } : null;
}

/** Each view's address with the current filters. */
export function queryViewHrefs(filters: QueryViewFilters) {
  const { listFilters } = filters;
  const state = {
    ...filters,
    dateRange: { from: filters.dateRange.from ?? "", to: filters.dateRange.to ?? "" },
    // Links to the board may name Lost as a stage; the list only knows it as a Sales Decision.
    listFilters:
      listFilters.leadStage === "Lost" ? withLeadStage(listFilters, "Lost") : listFilters,
  };
  const address = (pathname: string, params: URLSearchParams) => {
    const query = params.toString();
    return query ? `${pathname}?${query}` : pathname;
  };
  const queryParams = serializeUrlFilterState(state, getListFilterConfig("queries"));
  const calendarParams = new URLSearchParams(queryParams);
  calendarParams.set("tab", QUERY_CALENDAR_TAB);
  return {
    board: address(
      "/portal/pipeline",
      serializeUrlFilterState(state, getListFilterConfig("pipeline"))
    ),
    calendar: address("/portal/queries", calendarParams),
    list: address("/portal/queries", queryParams),
  };
}
