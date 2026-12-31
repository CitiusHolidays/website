import { getListFilterConfig, getViewFilterSearchKeys } from "@/lib/portal/listFilterConfig";
import { EMPTY_DATE_RANGE, filterByDateRange } from "@/lib/portal/periodFilter";
import { filterRows, pipeViewRows } from "@/lib/portal/pipeViewRows";
import { buildViewResultCountMap, getViewResultCount } from "@/lib/portal/viewResultCounts";
import type { PortalNotificationRow } from "./portalViewTypes";
import type {
  DateRangeState,
  ListFiltersState,
  WorkspaceJobCardRow,
  WorkspaceListRow,
  WorkspaceProposalRow,
  WorkspaceQueryRow,
} from "./workspaceStateTypes";
import { compactRows } from "./workspaceStateTypes";

/** Lists that arrive page by page, keyed as in `pagination`. */
type PortalListSource =
  | "activity"
  | "approvals"
  | "expenses"
  | "flightItinerary"
  | "invoices"
  | "jobCards"
  | "leaves"
  | "pnrs"
  | "proposals"
  | "queries"
  | "seats"
  | "team"
  | "tickets";

interface BuildPortalWorkspaceRowsInput {
  activity: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
  approvals: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
  dateRange: DateRangeState;
  expenses: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
  flightItinerary: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
  invoices: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
  jobCardFilter: string;
  jobCards: readonly (WorkspaceJobCardRow | null | undefined)[] | null | undefined;
  leaves: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
  listFilterConfig: ReturnType<typeof getListFilterConfig>;
  listFilters: ListFiltersState;
  notifications: readonly (PortalNotificationRow | null | undefined)[] | null | undefined;
  pagination: Partial<Record<PortalListSource, { awaitingRows: boolean }>>;
  pnrs: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
  proposals: readonly (WorkspaceProposalRow | null | undefined)[] | null | undefined;
  queries: readonly (WorkspaceQueryRow | null | undefined)[] | null | undefined;
  search: string;
  seats: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
  staff: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
  team: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
  tickets: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
  view: string;
}

export function buildPortalWorkspaceRows({
  activity,
  approvals,
  dateRange,
  expenses,
  flightItinerary,
  invoices,
  jobCardFilter,
  jobCards,
  leaves,
  listFilterConfig,
  listFilters,
  notifications,
  pagination,
  pnrs,
  proposals,
  queries,
  search,
  seats,
  staff,
  team,
  tickets,
  view,
}: BuildPortalWorkspaceRowsInput) {
  const periodFiltered = {
    activity: filterByDateRange(compactRows(activity), dateRange, "createdAt"),
    approvals: filterByDateRange(compactRows(approvals), dateRange, "createdAt"),
    expenses: filterByDateRange(
      compactRows(expenses).map((row) => ({
        ...row,
        periodDate: row.expenseDate || row.createdAt,
      })),
      dateRange,
      "periodDate"
    ),
    flightItinerary: filterByDateRange(compactRows(flightItinerary), dateRange, "departureDate"),
    invoices: filterByDateRange(compactRows(invoices), dateRange, "createdAt"),
    jobCards: filterByDateRange(compactRows(jobCards), dateRange, "createdAt"),
    leaves: filterByDateRange(compactRows(leaves), dateRange, "createdAt"),
    // A date filter carried from another workspace must not hide unread inbox items.
    notifications: compactRows(notifications),
    pnrs: filterByDateRange(compactRows(pnrs), dateRange, "createdAt"),
    proposals: filterByDateRange(compactRows(proposals), dateRange, "createdAt"),
    queries: filterByDateRange(compactRows(queries), dateRange, "createdAt"),
    seats: filterByDateRange(compactRows(seats), dateRange, "createdAt"),
    tickets: filterByDateRange(compactRows(tickets), dateRange, "createdAt"),
  };

  /** While a list is loading, no rows means "not known yet" (undefined), never an empty list. */
  const knownRows = <Rows extends { length: number }>(source: PortalListSource, rows: Rows) =>
    rows.length === 0 && pagination[source]?.awaitingRows ? undefined : rows;

  const filters = { dateRange, jobCardFilter, listFilters, search };
  const viewRows = (
    source: Exclude<PortalListSource, "team">,
    listView: string,
    filterConfig = getListFilterConfig(listView)
  ) =>
    knownRows(
      source,
      pipeViewRows(periodFiltered[source], {
        ...filters,
        filterConfig,
        searchKeys: getViewFilterSearchKeys(listView),
        view: listView,
      })
    );

  const filteredQueries = viewRows("queries", "queries", listFilterConfig);
  const filteredContractingQueries = viewRows("queries", "contracting");
  const filteredProposals = viewRows("proposals", "proposals");
  const filteredAccountsQueries = viewRows("queries", "accounts-job-cards");
  const filteredJobCards = viewRows("jobCards", "job-cards");
  const filteredTickets = viewRows("tickets", "ticketing");
  const filteredPnrs = viewRows("pnrs", "flights");
  const filteredAllTickets = viewRows("tickets", "tickets");
  const filteredSeats = viewRows("seats", "seat-allocation");
  const filteredInvoices = viewRows("invoices", "finance");
  const filteredExpenses = viewRows("expenses", "expenses");
  const filteredApprovals = viewRows("approvals", "approvals");
  const filteredLeaves = viewRows("leaves", "employees-on-leave");
  const filteredActivity = viewRows("activity", "activity");
  const filteredTeam = knownRows(
    "team",
    pipeViewRows(compactRows(team), {
      dateRange: EMPTY_DATE_RANGE,
      filterConfig: getListFilterConfig("team"),
      jobCardFilter: "",
      listFilters,
      search,
      searchKeys: getViewFilterSearchKeys("team"),
      view: "team",
    })
  );
  const itineraryRows = knownRows("flightItinerary", periodFiltered.flightItinerary);
  const filteredStaff = staff
    ? filterRows(compactRows(staff), search, [
        "name",
        "email",
        "department",
        "function",
        "location",
        "mobile",
        "roles",
        "onboardingStatus",
      ])
    : staff;

  const viewResultCountMap = buildViewResultCountMap({
    filteredActivity,
    filteredAllTickets,
    filteredApprovals,
    filteredContractingQueries,
    filteredExpenses,
    filteredJobCards,
    filteredLeaves,
    filteredProposals,
    filteredQueries,
    filteredSeats,
    filteredTeam,
  });
  const viewResultCount = getViewResultCount(view, viewResultCountMap);

  const workspaceRows = {
    accountsQueries: filteredAccountsQueries,
    activity: filteredActivity,
    allTickets: filteredAllTickets,
    approvals: filteredApprovals,
    contractingQueries: filteredContractingQueries,
    expenses: filteredExpenses,
    invoices: filteredInvoices,
    jobCards: filteredJobCards,
    leaves: filteredLeaves,
    pnrs: filteredPnrs,
    proposals: filteredProposals,
    queries: filteredQueries,
    seats: filteredSeats,
    staff: filteredStaff,
    team: filteredTeam,
    tickets: filteredTickets,
  };

  return {
    filteredAccountsQueries,
    filteredActivity,
    filteredAllTickets,
    filteredApprovals,
    filteredContractingQueries,
    filteredExpenses,
    filteredInvoices,
    filteredJobCards,
    filteredLeaves,
    filteredPnrs,
    filteredProposals,
    filteredQueries,
    filteredSeats,
    filteredStaff,
    filteredTeam,
    filteredTickets,
    itineraryRows,
    periodFiltered,
    viewResultCount,
    viewResultCountMap,
    workspaceRows,
  };
}
