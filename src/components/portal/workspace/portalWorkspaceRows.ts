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
  | "hotels"
  | "invoices"
  | "jobCards"
  | "leaves"
  | "pnrs"
  | "proposals"
  | "queries"
  | "seats"
  | "team"
  | "tickets"
  | "tourManagers"
  | "travellers"
  | "visas";

interface BuildPortalWorkspaceRowsInput {
  activity: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
  approvals: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
  dateRange: DateRangeState;
  expenses: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
  flightItinerary: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
  hotels: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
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
  tourManagers: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
  travellersWithPassportExpiry: readonly WorkspaceListRow[];
  view: string;
  visas: readonly (WorkspaceListRow | null | undefined)[] | null | undefined;
}

export function buildPortalWorkspaceRows({
  activity,
  approvals,
  dateRange,
  expenses,
  flightItinerary,
  hotels,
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
  tourManagers,
  travellersWithPassportExpiry,
  view,
  visas,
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
    hotels: filterByDateRange(compactRows(hotels), dateRange, "createdAt"),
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
    tourManagers: filterByDateRange(compactRows(tourManagers), dateRange, "createdAt"),
    travellers: filterByDateRange(travellersWithPassportExpiry, dateRange, "createdAt"),
    visas: filterByDateRange(compactRows(visas), dateRange, "createdAt"),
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
  const filteredTravellers = viewRows("travellers", "travellers");
  // The page's own filters: someone who may not filter by the check has it dropped, not applied.
  const filteredPassportTravellers = viewRows(
    "travellers",
    "passport",
    view === "passport" ? listFilterConfig : undefined
  );
  const filteredVisas = viewRows("visas", "visa");
  const filteredTickets = viewRows("tickets", "ticketing");
  const filteredPnrs = viewRows("pnrs", "flights");
  const filteredAllTickets = viewRows("tickets", "tickets");
  const filteredSeats = viewRows("seats", "seat-allocation");
  const filteredHotels = knownRows(
    "hotels",
    pipeViewRows(periodFiltered.hotels, {
      ...filters,
      filterConfig: [],
      listFilters: {},
      searchKeys: ["name", "city", "jobCode"],
      view: "hotels",
    })
  );
  const filteredRoomingTravellers = knownRows(
    "travellers",
    pipeViewRows(
      periodFiltered.travellers.filter(
        (row: WorkspaceListRow) => row.roomType || row.hotelAllocation
      ),
      {
        ...filters,
        filterConfig: getListFilterConfig("hotels"),
        searchKeys: getViewFilterSearchKeys("hotels"),
        view: "hotels",
      }
    )
  );
  const filteredTourManagers = viewRows("tourManagers", "tour-managers");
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
  const travellerCountRows = knownRows("travellers", periodFiltered.travellers);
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
    filteredPassportTravellers,
    filteredProposals,
    filteredQueries,
    filteredSeats,
    filteredTeam,
    filteredTravellers,
    filteredVisas,
  });
  const viewResultCount = getViewResultCount(view, viewResultCountMap);

  const workspaceRows = {
    accountsQueries: filteredAccountsQueries,
    activity: filteredActivity,
    allTickets: filteredAllTickets,
    approvals: filteredApprovals,
    contractingQueries: filteredContractingQueries,
    expenses: filteredExpenses,
    hotels: filteredHotels,
    invoices: filteredInvoices,
    jobCards: filteredJobCards,
    leaves: filteredLeaves,
    passportTravellers: filteredPassportTravellers,
    pnrs: filteredPnrs,
    proposals: filteredProposals,
    queries: filteredQueries,
    roomingTravellers: filteredRoomingTravellers,
    seats: filteredSeats,
    staff: filteredStaff,
    team: filteredTeam,
    tickets: filteredTickets,
    tourManagers: filteredTourManagers,
    travellers: filteredTravellers,
    visas: filteredVisas,
  };

  return {
    filteredAccountsQueries,
    filteredActivity,
    filteredAllTickets,
    filteredApprovals,
    filteredContractingQueries,
    filteredExpenses,
    filteredHotels,
    filteredInvoices,
    filteredJobCards,
    filteredLeaves,
    filteredPassportTravellers,
    filteredPnrs,
    filteredProposals,
    filteredQueries,
    filteredRoomingTravellers,
    filteredSeats,
    filteredStaff,
    filteredTeam,
    filteredTickets,
    filteredTourManagers,
    filteredTravellers,
    filteredVisas,
    itineraryRows,
    periodFiltered,
    travellerCountRows,
    viewResultCount,
    viewResultCountMap,
    workspaceRows,
  };
}
