import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useEffect, useRef, useState } from "react";
import type { PortalAccessSnapshot } from "@/components/portal/PortalAccessContext";
import type { QueryListArgs } from "@/components/portal/pipeline/useColumnPages";
import { PORTAL_PERMISSIONS } from "@/lib/portal/constants";
import {
  type CursorPaginationStatus,
  shouldContinueCursorPage,
} from "@/lib/portal/cursorPagination";
import { hasOwnKey, propertiesWhen } from "../../../lib/runtimeValues";

interface FocusedJobCardArgs {
  jobCardId?: string;
  queryId?: string;
}

import { fiscalYearForDate } from "@/lib/portal/leavePolicy";
import {
  isPortalMeasurementEnabled,
  measurePortalNavigationWorkload,
  PORTAL_PERFORMANCE_TARGETS,
  type PortalPerformanceSubscription,
  type PortalPerformanceTarget,
  recordPortalNavigationWorkload,
} from "@/lib/portal/navigationPerformance";
import { getDeepLinkQueryId, NOTIFICATION_INBOX_PAGE_SIZE } from "@/lib/portal/notificationTargets";
import { mergeFocusedRow } from "@/lib/portal/paginatedRows";
import { endOfDateOnly, parseDateOnly } from "@/lib/portal/periodFilter";
import {
  canHeadAssignQueryTeams,
  canUseTeamPicker,
  canViewPassportScansInWorkspace,
} from "@/lib/portal/permissions";
import {
  getDialogDataDependencies,
  getPortalDataDependencies,
  type PortalDataDependency,
} from "@/lib/portal/portalDataDependencies";
import { queryHistoryScopeForView } from "@/lib/portal/queryHistory";
import {
  useTrackedPaginatedQuery as usePaginatedQuery,
  usePortalSubscriptionSummary,
  useTrackedQuery as useQuery,
} from "@/lib/portal/trackedConvexSubscriptions";
import {
  useActiveLocalReferenceDate,
  useActiveOperationReferenceNow,
} from "./usePortalReferenceClock";
import { useRowsDuringSearch, viewerScope } from "./useRowsDuringSearch";
import type { DateRangeState, ListFiltersState, PortalWorkspaceForm } from "./workspaceStateTypes";

const P = PORTAL_PERMISSIONS;
const TICKET_FILTER_STATUSES = [
  "Cancelled",
  "Issued",
  "Name Change Required",
  "Pending Issue",
  "Refund Pending",
  "Refunded",
  "Reissue Required",
] as const;
const SEAT_FILTER_STATUSES = ["Assigned", "Available", "Blocked", "Held"] as const;
const EXPENSE_APPROVAL_FILTER_STATUSES = ["Approved", "Needs Info", "Pending", "Rejected"] as const;
const REIMBURSEMENT_FILTER_STATUSES = ["Not Submitted", "Pending", "Reimbursed"] as const;

function allowedFilterValue<const Options extends readonly string[]>(
  value: string | undefined,
  options: Options
): Options[number] | undefined {
  return options.find((option) => option === value);
}

interface UsePortalWorkspaceDataInput {
  access: PortalAccessSnapshot | null | undefined;
  /** Sales Queries shows its travel calendar instead of its list. */
  calendarOpen?: boolean;
  canFetch: boolean | undefined;
  /** As picked. `dateRangeArg` is what the server is asked, which leaves out an unusable period. */
  dateRange: DateRangeState;
  dateRangeArg: { from?: string; to?: string } | undefined;
  deepLinkId: null | string;
  deepLinkOpen: null | string;
  deepLinkQueryId: null | string;
  form: PortalWorkspaceForm;
  has: (permission: string) => boolean;
  jobCardFilter: string;
  listFilters: ListFiltersState;
  modal: null | string;
  search: string;
  view: string;
}

const PAGE_SIZE = 50;
const MAX_AUTOMATIC_CURSOR_LOADS = 2;
const PASSENGER_IMPORT_MODALS = [
  "passengerImport",
  "passportImport",
  "roomingImport",
  "travellerImport",
  "visaImport",
];
const PASSENGER_EXPORT_MODALS = [
  "passengerExport",
  "passportExport",
  "roomingExport",
  "travellerExport",
  "visaExport",
];

const PASSPORT_EXPIRY_URGENCIES = ["critical", "expired", "ok", "unknown", "warning"] as const;
const ROOM_TYPES = ["Twin", "Single", "Double", "Triple", "Child with Bed", "Family Room"] as const;
const VISA_STATUSES = [
  "Rejected",
  "Checklist Shared",
  "Approved",
  "Not Required",
  "Not Started",
  "Documents Pending",
  "Documents Verified",
  "Appointment Scheduled",
  "Submitted",
  "Awaiting",
  "Re-applied",
] as const;
const LEAVE_STATUSES = ["Rejected", "Pending", "Approved"] as const;
const TOUR_MANAGER_STATUSES = ["Available", "Assigned", "Inactive"] as const;

function matchingOption<const Options extends readonly string[]>(
  value: string | undefined,
  options: Options
): Options[number] | undefined {
  return options.find((option) => option === value);
}

function usePaginationControl(
  result: {
    loadMore: (count: number) => void;
    results: readonly unknown[];
    status: CursorPaginationStatus;
  },
  signature: string
) {
  const [cursorTarget, setCursorTarget] = useState({ signature, targetCount: PAGE_SIZE });
  const automaticLoadsRef = useRef({ count: 0, signature });
  const { loadMore: loadMorePage, results, status } = result;
  const sameSignature = cursorTarget.signature === signature;
  const targetCount = sameSignature ? cursorTarget.targetCount : PAGE_SIZE;

  useEffect(() => {
    const automaticLoads =
      automaticLoadsRef.current.signature === signature ? automaticLoadsRef.current.count : 0;
    if (
      shouldContinueCursorPage({
        automaticLoads,
        loadedCount: results.length,
        maxAutomaticLoads: MAX_AUTOMATIC_CURSOR_LOADS,
        status,
        targetCount,
      })
    ) {
      automaticLoadsRef.current = { count: automaticLoads + 1, signature };
      loadMorePage(PAGE_SIZE);
    }
  }, [loadMorePage, results.length, signature, status, targetCount]);

  const loadMore = () => {
    automaticLoadsRef.current = { count: 0, signature };
    setCursorTarget((current) => ({
      signature,
      targetCount: (current.signature === signature ? current.targetCount : PAGE_SIZE) + PAGE_SIZE,
    }));
    if (status === "CanLoadMore") {
      loadMorePage(PAGE_SIZE);
    }
  };

  return {
    awaitingRows:
      status === "LoadingFirstPage" || (status === "LoadingMore" && results.length === 0),
    canLoadMore: status === "CanLoadMore",
    isLoadingMore: status === "LoadingMore",
    loadedCount: results.length,
    loadMore,
    status,
  };
}

function combinePaginationControls(...controls: ReturnType<typeof usePaginationControl>[]) {
  return {
    canLoadMore: controls.some((control) => control.canLoadMore),
    isLoadingMore: controls.some((control) => control.isLoadingMore),
    loadedCount: controls.reduce((total, control) => total + control.loadedCount, 0),
    loadMore: () => {
      for (const control of controls) {
        if (control.canLoadMore) {
          control.loadMore();
        }
      }
    },
  };
}

function loadedResults<Row>(page: { results: Row[]; status: CursorPaginationStatus }) {
  return page.status === "LoadingFirstPage" ? undefined : page.results;
}

/** Rows of a permission-gated list, with any focused (deep-linked) row pinned first. */
function gatedFocusedRows<Row extends { id: string }, FocusedRow extends { id: string }>(
  shouldLoad: boolean,
  rows: Row[] | undefined,
  focused: FocusedRow | null | undefined
) {
  return shouldLoad ? mergeFocusedRow(rows, focused) : undefined;
}

/**
 * Whose rows these are and in which view. Rows are never kept across a change here; the search and
 * the filters are not part of it, so the last rows stay until the ones asked for arrive.
 */
function searchedRowsScope(context: WorkspaceQueryContext, searched: boolean, permitted: boolean) {
  if (!(searched && permitted) || context.searchPreparing) {
    return null;
  }
  return JSON.stringify({
    ...viewerScope(context.access),
    referenceDate: context.referenceDate,
    view: context.view,
  });
}

/** What a list was asked for. Rows kept from an earlier request are read with that request. */
function rowsRequestOf({
  dateRange,
  jobCardFilter,
  listFilters,
  search,
}: UsePortalWorkspaceDataInput) {
  return { dateRange, jobCardFilter, listFilters, search };
}

function parseOptionalBoolean(value: string | undefined) {
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
}

interface DateBounds {
  createdAtFrom?: number;
  createdAtTo?: number;
}

interface WorkspaceRuntimeState {
  dateBounds: DateBounds;
  dialogNeedsTeam: boolean;
  isJobCardSearchView: boolean;
  isProposalSearchView: boolean;
  isQueryListView: boolean;
  isTravellerSearchView: boolean;
  jobCardSearchPreparing: boolean;
  navigationReferenceNow: number;
  needs: (dependency: PortalDataDependency) => boolean;
  normalizedSearch: string;
  operationReferenceNow: number;
  pageNeedsTeam: boolean;
  passengerExportModalActive: boolean;
  passengerImportModalActive: boolean;
  portalSubscriptionSummary: ReturnType<typeof usePortalSubscriptionSummary>;
  proposalSearchPreparing: boolean;
  querySearchPreparing: boolean;
  referenceDate: string;
  searchPreparing: boolean;
  searchReadiness: (typeof api.crm.listSearch.getReadiness)["_returnType"] | undefined;
  shouldLoadSearchReadiness: boolean;
  travellerSearchPreparing: boolean;
}

type WorkspaceQueryContext = UsePortalWorkspaceDataInput & WorkspaceRuntimeState;

function buildDateBounds(dateRangeArg: UsePortalWorkspaceDataInput["dateRangeArg"]): DateBounds {
  return {
    createdAtFrom: dateRangeArg?.from ? (parseDateOnly(dateRangeArg.from) ?? undefined) : undefined,
    createdAtTo: dateRangeArg?.to ? (endOfDateOnly(dateRangeArg.to) ?? undefined) : undefined,
  };
}

function isPassengerModalActive(
  canFetch: boolean | undefined,
  modal: null | string,
  modals: string[]
) {
  return Boolean(canFetch && modals.includes(modal ?? ""));
}

function shouldActivateReferenceDate(
  input: UsePortalWorkspaceDataInput,
  needs: WorkspaceRuntimeState["needs"]
) {
  if (!input.canFetch) {
    return false;
  }
  if (needs("financeOverview") && input.has(P.VIEW_FINANCE)) {
    return true;
  }
  if (needs("leaves") && input.has(P.VIEW_LEAVE)) {
    return true;
  }
  return Boolean(
    input.view === "passport" &&
      input.has(P.VIEW_TRAVELLERS) &&
      input.listFilters.passportExpiryUrgency
  );
}

function searchViewState(view: string) {
  const isQueryListView = ["accounts-job-cards", "contracting", "pipeline", "queries"].includes(
    view
  );
  const isJobCardSearchView = view === "job-cards";
  const isProposalSearchView = view === "proposals";
  const isTravellerSearchView = ["hotels", "passport", "travellers"].includes(view);
  return {
    isJobCardSearchView,
    isProposalSearchView,
    isQueryListView,
    isSearchableListView:
      isQueryListView || isJobCardSearchView || isProposalSearchView || isTravellerSearchView,
    isTravellerSearchView,
  };
}

function searchPreparationState({
  isJobCardSearchView,
  isProposalSearchView,
  isQueryListView,
  isTravellerSearchView,
  searchReadiness,
  shouldLoadSearchReadiness,
}: {
  isJobCardSearchView: boolean;
  isProposalSearchView: boolean;
  isQueryListView: boolean;
  isTravellerSearchView: boolean;
  searchReadiness: WorkspaceRuntimeState["searchReadiness"];
  shouldLoadSearchReadiness: boolean;
}) {
  const querySearchPreparing = Boolean(
    shouldLoadSearchReadiness && isQueryListView && searchReadiness?.tables.queries !== true
  );
  const jobCardSearchPreparing = Boolean(
    shouldLoadSearchReadiness && isJobCardSearchView && searchReadiness?.tables.jobCards !== true
  );
  const proposalSearchPreparing = Boolean(
    shouldLoadSearchReadiness && isProposalSearchView && searchReadiness?.tables.proposals !== true
  );
  const travellerSearchPreparing = Boolean(
    shouldLoadSearchReadiness &&
      isTravellerSearchView &&
      searchReadiness?.tables.travellers !== true
  );
  const searchBlocked =
    querySearchPreparing ||
    jobCardSearchPreparing ||
    proposalSearchPreparing ||
    travellerSearchPreparing;
  return {
    jobCardSearchPreparing,
    proposalSearchPreparing,
    querySearchPreparing,
    // Lists wait for the answer, but staff are told only once the answer is "not ready".
    searchPreparing: searchBlocked && searchReadiness !== undefined,
    travellerSearchPreparing,
  };
}

function useWorkspaceRuntimeState(input: UsePortalWorkspaceDataInput): WorkspaceRuntimeState {
  const portalSubscriptionSummary = usePortalSubscriptionSummary();
  const dependencies = getPortalDataDependencies({
    deepLinkOpen: input.deepLinkOpen,
    modal: input.modal,
    view: input.view,
  });
  const needs = (dependency: PortalDataDependency) => dependencies.has(dependency);
  const normalizedSearch = input.search.trim();
  const [navigationReferenceNow] = useState(() => Date.now());
  const passengerImportModalActive = isPassengerModalActive(
    input.canFetch,
    input.modal,
    PASSENGER_IMPORT_MODALS
  );
  const passengerExportModalActive = isPassengerModalActive(
    input.canFetch,
    input.modal,
    PASSENGER_EXPORT_MODALS
  );
  const jobCardDeletionClockActive = Boolean(
    input.canFetch && needs("jobCardDeletionOperations") && input.has(P.MANAGE_JOB_CARDS)
  );
  const operationReferenceNow = useActiveOperationReferenceNow(
    passengerImportModalActive || passengerExportModalActive || jobCardDeletionClockActive
  );
  const referenceDate = useActiveLocalReferenceDate(shouldActivateReferenceDate(input, needs));
  const views = searchViewState(input.view);
  const shouldLoadSearchReadiness = Boolean(
    input.canFetch && normalizedSearch && views.isSearchableListView
  );
  const searchReadiness = useQuery(
    api.crm.listSearch.getReadiness,
    shouldLoadSearchReadiness ? { referenceNow: navigationReferenceNow } : "skip"
  );
  const preparation = searchPreparationState({
    ...views,
    searchReadiness,
    shouldLoadSearchReadiness,
  });
  return {
    dateBounds: buildDateBounds(input.dateRangeArg),
    dialogNeedsTeam: getDialogDataDependencies(input).includes("team"),
    ...views,
    ...preparation,
    navigationReferenceNow,
    needs,
    normalizedSearch,
    operationReferenceNow,
    pageNeedsTeam:
      getPortalDataDependencies({ view: input.view }).has("team") &&
      // Contracting shows its team only to those who assign it.
      (input.view !== "contracting" || canHeadAssignQueryTeams(input.access ?? {})),
    passengerExportModalActive,
    passengerImportModalActive,
    portalSubscriptionSummary,
    referenceDate,
    searchReadiness,
    shouldLoadSearchReadiness,
  };
}

function resolveFocusedQueryId(context: WorkspaceQueryContext) {
  const currentCreation = context.modal === "jobCard" && !context.form.entityId;
  const creationUrlHandled =
    context.deepLinkOpen === "jobCard" &&
    !context.deepLinkId &&
    context.deepLinkQueryId === context.form._creationNotificationQueryId;
  if (currentCreation && (!context.deepLinkOpen || creationUrlHandled)) {
    return String(context.form.queryId || "");
  }
  const deepLinkId = getDeepLinkQueryId({
    id: context.deepLinkId,
    open: context.deepLinkOpen,
    queryId: context.deepLinkQueryId,
  });
  if (deepLinkId) {
    return deepLinkId;
  }
  if (currentCreation) {
    return String(context.form.queryId || "");
  }
  if (context.modal === "query" && context.form.focusedDetailType === "query") {
    return String(context.form.entityId || "");
  }
  return null;
}

function shouldLoadQueries(context: WorkspaceQueryContext) {
  return Boolean(
    context.canFetch &&
      context.needs("queries") &&
      (context.has(P.VIEW_QUERIES) ||
        context.has(P.VIEW_CONTRACTING) ||
        context.has(P.MANAGE_JOB_CARDS))
  );
}

/** The filters both the list and the calendar send. */
function queryListFilters(context: WorkspaceQueryContext) {
  return {
    ...context.dateBounds,
    contractingStatus: context.listFilters.contractingStatus || undefined,
    historyScope: queryHistoryScopeForView(context.view, context.listFilters),
    leadStage: context.listFilters.leadStage || undefined,
    needsJobCard: context.view === "accounts-job-cards" || undefined,
    queryType: context.listFilters.queryType || undefined,
    salesStatus: context.listFilters.salesStatus || undefined,
    search: context.normalizedSearch || undefined,
  };
}

function queryListArguments(context: WorkspaceQueryContext) {
  return context.isQueryListView ? queryListFilters(context) : {};
}

/**
 * The calendar and the pipeline board load their own Queries. They need no list page, unless a
 * dialog that picks from the listed queries is open.
 */
function isQueryListPaused(context: WorkspaceQueryContext) {
  return Boolean(
    (context.calendarOpen || context.view === "pipeline") &&
      [context.modal, context.deepLinkOpen].every((dialog) => !dialog || dialog === "query")
  );
}

/** The list's own filters for the calendar; null while neither may be asked for yet. */
function queryCalendarFilters(context: WorkspaceQueryContext, shouldLoad: boolean) {
  if (!(context.calendarOpen && shouldLoad) || context.querySearchPreparing) {
    return null;
  }
  // SAFETY: these are the values the list page sends; the server refuses any other.
  return queryListFilters(context) as (typeof api.crm.queries.travelCalendarUndated)["_args"];
}

/** The list's own filters for the board's columns; null while they may not be asked for yet. */
function queryPipelineFilters(context: WorkspaceQueryContext, shouldLoad: boolean) {
  if (!(context.view === "pipeline" && shouldLoad) || context.querySearchPreparing) {
    return null;
  }
  // SAFETY: these are the values the list page sends; the server refuses any other.
  return queryListFilters(context) as QueryListArgs;
}

function queryDeepLinkDetailFor(
  focusedId: null | string,
  shouldLoad: boolean,
  focused: (typeof api.crm.queries.getDetail)["_returnType"] | undefined
) {
  return focusedId ? { id: focusedId, row: shouldLoad ? focused : null } : null;
}

function useQueryWorkspaceData(context: WorkspaceQueryContext) {
  const shouldLoad = shouldLoadQueries(context);
  const listArgs = queryListArguments(context);
  const listPaused = isQueryListPaused(context);
  const listActive = shouldLoad && !context.querySearchPreparing && !listPaused;
  const page = usePaginatedQuery(api.crm.queries.listPage, listActive ? listArgs : "skip", {
    initialNumItems: PAGE_SIZE,
  });
  const pagination = usePaginationControl(page, JSON.stringify(listArgs));
  const focusedId = resolveFocusedQueryId(context);
  const focused = useQuery(
    api.crm.queries.getDetail,
    shouldLoad && focusedId ? { queryId: focusedId } : "skip"
  );
  const searchedRows = useRowsDuringSearch({
    request: rowsRequestOf(context),
    rows: loadedResults(page),
    scope: searchedRowsScope(context, context.isQueryListView && !listPaused, shouldLoad),
  });
  const rows = gatedFocusedRows(shouldLoad, searchedRows.rows, focused);
  const queryDeepLinkDetail = queryDeepLinkDetailFor(focusedId, shouldLoad, focused);
  return {
    calendarFilters: queryCalendarFilters(context, shouldLoad),
    focused,
    focusedId,
    listActive,
    page,
    pagination,
    pipelineFilters: queryPipelineFilters(context, shouldLoad),
    queryDeepLinkDetail,
    rows,
    searchedRows,
    shouldLoad,
  };
}

function resolveFocusedProposalId(context: WorkspaceQueryContext) {
  if (context.modal === "proposal" && context.form.focusedDetailType === "proposal") {
    return String(context.form.entityId || "");
  }
  if (
    context.modal &&
    ["addProposalCollaborator", "removeProposalCollaborator"].includes(context.modal)
  ) {
    return String(context.form.proposalId || context.form.entityId || "");
  }
  return null;
}

function hydrateFocusedProposal(
  focused: (typeof api.crm.proposals.getDetail)["_returnType"] | undefined,
  focusedId: null | string,
  linkedQueries: (typeof api.crm.proposals.listLinkedQueriesPage)["_returnType"]["page"],
  linksStatus: CursorPaginationStatus
) {
  if (focused === undefined || focused === null) {
    return focused;
  }
  if (focusedId && linksStatus !== "Exhausted") {
    return;
  }
  return {
    ...focused,
    queries: linkedQueries,
    query: linkedQueries[0] ?? null,
    queryId: linkedQueries[0]?.id ?? null,
    queryIds: linkedQueries.map((query) => query.id),
  };
}

function resolveJobCardProposalId(
  context: WorkspaceQueryContext,
  focusedQuery: ReturnType<typeof useQueryWorkspaceData>["focused"]
) {
  if (context.modal !== "jobCard" || context.form.entityId || !context.form.queryId) {
    return null;
  }
  if (context.form.proposalId) {
    return String(context.form.proposalId);
  }
  const proposalId = focusedQuery?.confirmedOffer?.proposalId;
  return proposalId ? String(proposalId) : null;
}

function shouldLoadProposals(context: WorkspaceQueryContext) {
  return Boolean(
    context.canFetch &&
      context.needs("proposals") &&
      (context.has(P.VIEW_PROPOSALS) ||
        context.has(P.VIEW_CONTRACTING) ||
        context.has(P.MANAGE_JOB_CARDS))
  );
}

function proposalListArguments(context: WorkspaceQueryContext) {
  return context.view === "proposals"
    ? {
        ...context.dateBounds,
        search: context.normalizedSearch || undefined,
        status: context.listFilters.status || undefined,
      }
    : {};
}

function useProposalWorkspaceData(
  context: WorkspaceQueryContext,
  queryData: ReturnType<typeof useQueryWorkspaceData>
) {
  const shouldLoad = shouldLoadProposals(context);
  const listArgs = proposalListArguments(context);
  const page = usePaginatedQuery(
    api.crm.proposals.listPage,
    shouldLoad && !context.proposalSearchPreparing ? listArgs : "skip",
    { initialNumItems: PAGE_SIZE }
  );
  const pagination = usePaginationControl(page, JSON.stringify(listArgs));
  const focusedId = resolveFocusedProposalId(context);
  const focused = useQuery(
    api.crm.proposals.getDetail,
    shouldLoad && focusedId ? { proposalId: focusedId } : "skip"
  );
  const linksPage = usePaginatedQuery(
    api.crm.proposals.listLinkedQueriesPage,
    shouldLoad && focusedId ? { proposalId: focusedId } : "skip",
    { initialNumItems: PAGE_SIZE }
  );
  const { loadMore, results: linkedQueries, status: linksStatus } = linksPage;
  useEffect(() => {
    if (focusedId && linksStatus === "CanLoadMore") {
      loadMore(PAGE_SIZE);
    }
  }, [focusedId, linksStatus, loadMore]);
  const hydratedFocused = hydrateFocusedProposal(focused, focusedId, linkedQueries, linksStatus);
  const jobCardProposalId = resolveJobCardProposalId(context, queryData.focused);
  const jobCardProposal = useQuery(
    api.crm.proposals.getDetail,
    shouldLoad && jobCardProposalId ? { proposalId: jobCardProposalId } : "skip"
  );
  const searchedRows = useRowsDuringSearch({
    request: rowsRequestOf(context),
    rows: loadedResults(page),
    scope: searchedRowsScope(context, context.isProposalSearchView, shouldLoad),
  });
  const rows = shouldLoad
    ? mergeFocusedRow(mergeFocusedRow(searchedRows.rows, hydratedFocused), jobCardProposal)
    : undefined;
  return {
    focusedId,
    hydratedFocused,
    jobCardProposal,
    jobCardProposalId,
    linkedQueries,
    linksStatus,
    page,
    pagination,
    rows,
    searchedRows,
    shouldLoad,
  };
}

function resolveFocusedJobCardId(context: WorkspaceQueryContext) {
  if (context.deepLinkOpen === "jobCard") {
    return context.deepLinkId;
  }
  if (context.modal === "jobCard" && context.form.focusedDetailType === "jobCard") {
    return String(context.form.entityId || "");
  }
  if (
    context.modal &&
    ["addJobCardCollaborator", "removeJobCardCollaborator"].includes(context.modal)
  ) {
    return String(context.form.jobCardId || context.form.entityId || "");
  }
  return null;
}

function focusedJobCardArguments(context: WorkspaceQueryContext, focusedId: null | string) {
  const args: FocusedJobCardArgs = {};
  if (focusedId) {
    args.jobCardId = focusedId;
  }
  if (context.deepLinkOpen === "jobCard" && context.deepLinkQueryId) {
    args.queryId = context.deepLinkQueryId;
  }
  return args;
}

function jobCardListArguments(context: WorkspaceQueryContext) {
  return context.view === "job-cards"
    ? {
        ...context.dateBounds,
        queryType: context.listFilters.queryType || undefined,
        search: context.normalizedSearch || undefined,
        status: context.listFilters.status || undefined,
      }
    : {};
}

function hasFocusedJobCardTarget(context: WorkspaceQueryContext, focusedId: null | string) {
  return Boolean((context.deepLinkOpen === "jobCard" && context.deepLinkQueryId) || focusedId);
}

function useJobCardWorkspaceData(context: WorkspaceQueryContext) {
  const shouldLoad = Boolean(
    context.canFetch && context.needs("jobCards") && context.has(P.VIEW_JOB_CARDS)
  );
  const deletionArgs = dependencyArguments(
    context,
    "jobCardDeletionOperations",
    P.MANAGE_JOB_CARDS,
    { referenceNow: context.operationReferenceNow }
  );
  const shouldLoadDeletionOperations = deletionArgs !== "skip";
  const deletionOperations = useQuery(api.crm.jobCards.listMyDeletionOperations, deletionArgs);
  const listArgs = jobCardListArguments(context);
  const page = usePaginatedQuery(
    api.crm.jobCards.listPage,
    shouldLoad && !context.jobCardSearchPreparing ? listArgs : "skip",
    { initialNumItems: PAGE_SIZE }
  );
  const pagination = usePaginationControl(page, JSON.stringify(listArgs));
  const focusedId = resolveFocusedJobCardId(context);
  const focusedArgs = focusedJobCardArguments(context, focusedId);
  const focused = useQuery(
    api.crm.jobCards.getDetail,
    shouldLoad && hasFocusedJobCardTarget(context, focusedId) ? focusedArgs : "skip"
  );
  const searchedRows = useRowsDuringSearch({
    request: rowsRequestOf(context),
    rows: loadedResults(page),
    scope: searchedRowsScope(context, context.isJobCardSearchView, shouldLoad),
  });
  const rows = gatedFocusedRows(shouldLoad, searchedRows.rows, focused);
  return {
    deletionOperations,
    focused,
    focusedId,
    page,
    pagination,
    rows,
    searchedRows,
    shouldLoad,
    shouldLoadDeletionOperations,
  };
}

function travellerListArguments(context: WorkspaceQueryContext) {
  const isTravellerView = ["hotels", "passport", "travellers"].includes(context.view);
  // The server refuses the expiry-urgency filter without Staff Workspace passport access.
  const urgencyFilterAllowed =
    context.view === "passport" && canViewPassportScansInWorkspace(context.access);
  return {
    ...propertiesWhen(isTravellerView, () => context.dateBounds),
    callingStatus:
      context.view === "travellers" ? context.listFilters.callingStatus || undefined : undefined,
    jobCardId: context.jobCardFilter || undefined,
    passportExpiryUrgency: urgencyFilterAllowed
      ? matchingOption(context.listFilters.passportExpiryUrgency, PASSPORT_EXPIRY_URGENCIES)
      : undefined,
    passportReferenceDate:
      urgencyFilterAllowed && context.listFilters.passportExpiryUrgency
        ? context.referenceDate
        : undefined,
    passportStatus:
      context.view === "passport" ? context.listFilters.passportStatus || undefined : undefined,
    roomType:
      context.view === "hotels"
        ? matchingOption(context.listFilters.roomType, ROOM_TYPES)
        : undefined,
    search: isTravellerView ? context.normalizedSearch || undefined : undefined,
    ticketStatus:
      context.view === "travellers" ? context.listFilters.ticketStatus || undefined : undefined,
    visaStatus:
      context.view === "travellers" ? context.listFilters.visaStatus || undefined : undefined,
  };
}

function travellerPaginationSignature(context: WorkspaceQueryContext) {
  return JSON.stringify({
    dateBounds: context.dateBounds,
    jobCardFilter: context.jobCardFilter,
    listFilters: context.listFilters,
    search: context.search,
    view: context.view,
  });
}

function focusedTravellerArguments(context: WorkspaceQueryContext, shouldLoad: boolean) {
  if (!(shouldLoad && context.deepLinkOpen === "traveller" && context.deepLinkId)) {
    return "skip" as const;
  }
  return { travellerId: context.deepLinkId ?? "" };
}

function roomCountSummaryArguments(
  context: WorkspaceQueryContext,
  shouldLoad: boolean,
  jobCardData: ReturnType<typeof useJobCardWorkspaceData>
) {
  if (!(shouldLoad && context.view === "hotels")) {
    return "skip" as const;
  }
  return {
    dateRange: context.dateRangeArg,
    jobCardId: context.jobCardFilter || undefined,
    jobCardPageComplete:
      jobCardData.pagination.status === "Exhausted" && (jobCardData.rows?.length ?? 0) <= 100,
    visibleJobCardIds: (jobCardData.rows || []).slice(0, 100).map((jobCard) => jobCard.id),
  };
}

function useTravellerWorkspaceData(
  context: WorkspaceQueryContext,
  jobCardData: ReturnType<typeof useJobCardWorkspaceData>
) {
  const shouldLoad = Boolean(
    context.canFetch && context.needs("travellers") && context.has(P.VIEW_TRAVELLERS)
  );
  const listArgs = travellerListArguments(context);
  const page = usePaginatedQuery(
    api.crm.travellers.listPage,
    shouldLoad && !context.travellerSearchPreparing ? listArgs : "skip",
    { initialNumItems: PAGE_SIZE }
  );
  const pagination = usePaginationControl(page, travellerPaginationSignature(context));
  const focused = useQuery(
    api.crm.travellers.getListRow,
    focusedTravellerArguments(context, shouldLoad)
  );
  const searchedRows = useRowsDuringSearch({
    request: rowsRequestOf(context),
    rows: loadedResults(page),
    // Hotels keeps its travellers together with its other lists.
    scope: searchedRowsScope(
      context,
      context.isTravellerSearchView && context.view !== "hotels",
      shouldLoad
    ),
  });
  const rows = gatedFocusedRows(shouldLoad, searchedRows.rows, focused);
  const roomCountSummary = useQuery(
    api.crm.travellers.getRoomCountSummary,
    roomCountSummaryArguments(context, shouldLoad, jobCardData)
  );
  return { focused, page, pagination, roomCountSummary, rows, searchedRows, shouldLoad };
}

function useVisaWorkspaceData(context: WorkspaceQueryContext) {
  const shouldLoad = Boolean(
    context.canFetch && context.needs("visas") && context.has(P.VIEW_VISA)
  );
  const page = usePaginatedQuery(
    api.crm.visa.list,
    shouldLoad
      ? {
          jobCardId: context.jobCardFilter || undefined,
          status:
            context.view === "visa"
              ? matchingOption(context.listFilters.status, VISA_STATUSES)
              : undefined,
        }
      : "skip",
    { initialNumItems: PAGE_SIZE }
  );
  const pagination = usePaginationControl(
    page,
    JSON.stringify({
      jobCardFilter: context.jobCardFilter,
      status: context.listFilters.status,
      view: context.view,
    })
  );
  const rows = page.status === "LoadingFirstPage" ? undefined : page.results;
  return { page, pagination, rows, shouldLoad };
}

function dependencyArguments<Arguments>(
  context: WorkspaceQueryContext,
  dependency: PortalDataDependency,
  permission: string,
  args: Arguments
) {
  if (!(context.canFetch && context.needs(dependency) && context.has(permission))) {
    return "skip" as const;
  }
  return args;
}

function ticketingArguments<Arguments>(
  context: WorkspaceQueryContext,
  dependency: PortalDataDependency,
  args: Arguments
) {
  return dependencyArguments(context, dependency, P.VIEW_TICKETING, args);
}

function useTicketWorkspaceData(context: WorkspaceQueryContext) {
  const dashboard = useQuery(
    api.crm.ticketing.dashboard,
    ticketingArguments(context, "ticketDashboard", {
      dateRange: context.dateRangeArg,
      referenceNow: context.navigationReferenceNow,
    })
  );
  const pnrPage = usePaginatedQuery(
    api.crm.ticketing.listPnrs,
    ticketingArguments(context, "pnrs", {
      jobCardId: context.jobCardFilter || undefined,
      status: context.view === "flights" ? context.listFilters.status || undefined : undefined,
    }),
    { initialNumItems: PAGE_SIZE }
  );
  const pnrPagination = usePaginationControl(
    pnrPage,
    JSON.stringify({
      jobCardFilter: context.jobCardFilter,
      status: context.listFilters.status,
      view: context.view,
    })
  );
  const ticketPage = usePaginatedQuery(
    api.crm.ticketing.listTickets,
    ticketingArguments(context, "tickets", {
      jobCardId: context.jobCardFilter || undefined,
      ticketStatus:
        context.view === "tickets"
          ? allowedFilterValue(context.listFilters.ticketStatus, TICKET_FILTER_STATUSES)
          : undefined,
    }),
    { initialNumItems: PAGE_SIZE }
  );
  const ticketPagination = usePaginationControl(
    ticketPage,
    JSON.stringify({
      jobCardFilter: context.jobCardFilter,
      ticketStatus: context.listFilters.ticketStatus,
      view: context.view,
    })
  );
  const seatPage = usePaginatedQuery(
    api.crm.ticketing.listSeatAllocations,
    ticketingArguments(context, "seats", {
      jobCardId: context.jobCardFilter || undefined,
      status:
        context.view === "seat-allocation"
          ? allowedFilterValue(context.listFilters.status, SEAT_FILTER_STATUSES)
          : undefined,
    }),
    { initialNumItems: PAGE_SIZE }
  );
  const seatPagination = usePaginationControl(
    seatPage,
    JSON.stringify({
      jobCardFilter: context.jobCardFilter,
      status: context.listFilters.status,
      view: context.view,
    })
  );
  return {
    dashboard,
    pnrPage,
    pnrPagination,
    pnrs: pnrPage.status === "LoadingFirstPage" ? undefined : pnrPage.results,
    seatPage,
    seatPagination,
    seats: seatPage.status === "LoadingFirstPage" ? undefined : seatPage.results,
    ticketPage,
    ticketPagination,
    tickets: ticketPage.status === "LoadingFirstPage" ? undefined : ticketPage.results,
  };
}

function useTravelOperationsWorkspaceData(context: WorkspaceQueryContext) {
  const flightItineraryPage = usePaginatedQuery(
    api.crm.imports.listFlightItinerary,
    dependencyArguments(context, "flightItinerary", P.VIEW_TICKETING, {
      // SAFETY: jobCardFilter can only be selected from IDs returned by the jobCards query.
      jobCardId: (context.jobCardFilter || undefined) as Id<"jobCards"> | undefined,
    }),
    { initialNumItems: PAGE_SIZE }
  );
  const flightItineraryPagination = usePaginationControl(
    flightItineraryPage,
    context.jobCardFilter
  );
  const hotelPage = usePaginatedQuery(
    api.crm.ops.listHotels,
    dependencyArguments(context, "hotels", P.VIEW_OPERATIONS, {
      jobCardId: context.jobCardFilter || undefined,
    }),
    { initialNumItems: PAGE_SIZE }
  );
  const hotelPagination = usePaginationControl(hotelPage, context.jobCardFilter);
  const tourManagerPage = usePaginatedQuery(
    api.crm.ops.listTourManagers,
    dependencyArguments(context, "tourManagers", P.VIEW_TOUR_MANAGERS, {
      callingStatus: context.listFilters.callingStatus || undefined,
      jobCardId: context.jobCardFilter || undefined,
      // Another page may load this list for a form; its own status filter is not about it.
      status:
        context.view === "tour-managers"
          ? matchingOption(context.listFilters.status, TOUR_MANAGER_STATUSES)
          : undefined,
    }),
    { initialNumItems: PAGE_SIZE }
  );
  const tourManagerPagination = usePaginationControl(
    tourManagerPage,
    JSON.stringify({
      jobCardFilter: context.jobCardFilter,
      listFilters: context.listFilters,
      view: context.view,
    })
  );
  return {
    flightItinerary: loadedResults(flightItineraryPage),
    flightItineraryPage,
    flightItineraryPagination,
    hotelPage,
    hotelPagination,
    hotels: loadedResults(hotelPage),
    tourManagerPage,
    tourManagerPagination,
    tourManagers: loadedResults(tourManagerPage),
  };
}

function expenseArguments(context: WorkspaceQueryContext) {
  if (!(context.canFetch && context.needs("expenses") && context.has(P.VIEW_EXPENSES))) {
    return "skip" as const;
  }
  return {
    approvalStatus: allowedFilterValue(
      context.listFilters.approvalStatus,
      EXPENSE_APPROVAL_FILTER_STATUSES
    ),
    category: context.listFilters.category || undefined,
    jobCardId: context.jobCardFilter || undefined,
    reimbursementStatus: allowedFilterValue(
      context.listFilters.reimbursementStatus,
      REIMBURSEMENT_FILTER_STATUSES
    ),
  };
}

function useInvoiceExpenseWorkspaceData(context: WorkspaceQueryContext) {
  const invoicePage = usePaginatedQuery(
    api.crm.finance.listInvoices,
    dependencyArguments(context, "invoices", P.VIEW_FINANCE, {
      jobCardId: context.jobCardFilter || undefined,
      status: context.view === "finance" ? context.listFilters.status || undefined : undefined,
    }),
    { initialNumItems: PAGE_SIZE }
  );
  const invoicePagination = usePaginationControl(
    invoicePage,
    JSON.stringify({
      jobCardFilter: context.jobCardFilter,
      status: context.listFilters.status,
      view: context.view,
    })
  );
  const expensePage = usePaginatedQuery(api.crm.finance.listExpenses, expenseArguments(context), {
    initialNumItems: PAGE_SIZE,
  });
  const expensePagination = usePaginationControl(
    expensePage,
    JSON.stringify({
      jobCardFilter: context.jobCardFilter,
      listFilters: context.listFilters,
      view: context.view,
    })
  );
  return {
    expensePage,
    expensePagination,
    expenses: loadedResults(expensePage),
    invoicePage,
    invoicePagination,
    invoices: loadedResults(invoicePage),
  };
}

/** The totals with their two lists, and the same again as `arrived` once nothing is left to load. */
function financeOverviewOf<
  Summary extends { aggregateCoverage: { complete: boolean } },
  Details extends { outstanding: unknown; pnl: unknown },
>(summary: Summary | undefined, details: Details) {
  if (!summary) {
    return {};
  }
  const overview = { ...summary, ...details, updating: false };
  // The lists are only read once the totals are complete.
  const whole = !summary.aggregateCoverage.complete || (details.outstanding && details.pnl);
  return { arrived: whole ? overview : undefined, overview };
}

/** The totals and their two lists as they last arrived whole, while those of other dates load. */
function useKeptFinanceOverview<Overview>(
  context: WorkspaceQueryContext,
  arrived: Overview | undefined
) {
  const { rows, updating } = useRowsDuringSearch({
    request: context.dateRangeArg,
    rows: arrived ? [arrived] : undefined,
    scope: searchedRowsScope(
      context,
      context.view === "finance",
      Boolean(context.canFetch && context.has(P.VIEW_FINANCE))
    ),
  });
  return updating ? rows?.[0] : undefined;
}

function useFinanceOverviewWorkspaceData(context: WorkspaceQueryContext) {
  const summary = useQuery(
    api.crm.finance.getFinanceOverview,
    context.canFetch && context.has(P.VIEW_FINANCE) && context.needs("financeOverview")
      ? { dateRange: context.dateRangeArg }
      : "skip"
  );
  const detailsReady = Boolean(summary?.aggregateCoverage.complete);
  const shouldLoadDetails = Boolean(
    context.canFetch &&
      context.has(P.VIEW_FINANCE) &&
      context.needs("financeOverview") &&
      detailsReady
  );
  const pnlPage = usePaginatedQuery(
    api.crm.finance.listFinancePnl,
    shouldLoadDetails ? { dateRange: context.dateRangeArg } : "skip",
    { initialNumItems: PAGE_SIZE }
  );
  const pnlPagination = usePaginationControl(
    pnlPage,
    JSON.stringify({ dateRangeArg: context.dateRangeArg, detail: "pnl", view: context.view })
  );
  const outstandingPage = usePaginatedQuery(
    api.crm.finance.listFinanceOutstanding,
    shouldLoadDetails
      ? { dateRange: context.dateRangeArg, referenceDate: context.referenceDate }
      : "skip",
    { initialNumItems: PAGE_SIZE }
  );
  const outstandingPagination = usePaginationControl(
    outstandingPage,
    JSON.stringify({
      dateRangeArg: context.dateRangeArg,
      detail: "outstanding",
      view: context.view,
    })
  );
  const { arrived, overview } = financeOverviewOf(summary, {
    outstanding: loadedResults(outstandingPage),
    outstandingPagination,
    pnl: loadedResults(pnlPage),
    pnlPagination,
  });
  const keptOverview = useKeptFinanceOverview(context, arrived);
  return {
    detailsReady,
    outstandingPage,
    overview: keptOverview
      ? { ...keptOverview, outstandingPagination, pnlPagination, updating: true }
      : overview,
    pnlPage,
    summary,
  };
}

function useApprovalReportWorkspaceData(context: WorkspaceQueryContext) {
  const page = usePaginatedQuery(
    api.crm.approvals.list,
    context.canFetch && context.needs("approvals") && context.has(P.VIEW_APPROVALS)
      ? {
          status: context.listFilters.status || undefined,
          type: context.listFilters.type || undefined,
        }
      : "skip",
    { initialNumItems: PAGE_SIZE }
  );
  const pagination = usePaginationControl(
    page,
    JSON.stringify({ listFilters: context.listFilters, view: context.view })
  );
  const reports = useQuery(
    api.crm.reports.overview,
    context.canFetch && context.has(P.VIEW_REPORTS) && context.needs("reports")
      ? { dateRange: context.dateRangeArg }
      : "skip"
  );
  return {
    approvals: page.status === "LoadingFirstPage" ? undefined : page.results,
    page,
    pagination,
    reports,
  };
}

/** The Team page's own list: one page at a time, and only the department being looked at. */
function readsTeamDirectory(context: WorkspaceQueryContext) {
  return Boolean(context.canFetch && context.pageNeedsTeam && context.has(P.VIEW_TEAM));
}

/** Every active person at once: for an open dialog, and for a page whose staff cannot see Team. */
function readsTeamOptions(context: WorkspaceQueryContext) {
  const pageNeedsOptions = context.pageNeedsTeam && !context.has(P.VIEW_TEAM);
  return Boolean(
    context.canFetch &&
      (context.dialogNeedsTeam || pageNeedsOptions) &&
      canUseTeamPicker(context.access)
  );
}

function useTeamWorkspaceData(context: WorkspaceQueryContext) {
  const directoryPage = usePaginatedQuery(
    api.crm.staff.listDirectory,
    readsTeamDirectory(context)
      ? { department: context.listFilters.department || undefined }
      : "skip",
    { initialNumItems: PAGE_SIZE }
  );
  const pagination = usePaginationControl(
    directoryPage,
    JSON.stringify({ department: context.listFilters.department, view: context.view })
  );
  const directory = directoryPage.status === "LoadingFirstPage" ? undefined : directoryPage.results;
  const options = useQuery(api.crm.staff.listTeamOptions, readsTeamOptions(context) ? {} : "skip");
  const canListTeam = context.has(P.VIEW_TEAM) || canUseTeamPicker(context.access);
  const team = context.has(P.VIEW_TEAM) ? directory : options;
  return {
    dialogTeam: options ?? [],
    directoryPage,
    loading: canListTeam && !team,
    options,
    pagination,
    team,
  };
}

function useActivityWorkspaceData(context: WorkspaceQueryContext) {
  const page = usePaginatedQuery(
    api.crm.activity.listActivity,
    context.canFetch && context.needs("activity") && context.has(P.VIEW_ACTIVITY)
      ? {
          action: context.listFilters.action || undefined,
          entityType: context.listFilters.entityType || undefined,
        }
      : "skip",
    { initialNumItems: PAGE_SIZE }
  );
  const pagination = usePaginationControl(
    page,
    JSON.stringify({ listFilters: context.listFilters, view: context.view })
  );
  const emailDeliverySummaries = useQuery(
    api.crm.notificationEmailLedger.listDeliverySummary,
    context.canFetch && context.needs("activity") && context.has(P.VIEW_EMAIL_DELIVERY_STATUS)
      ? { limit: 25 }
      : "skip"
  );
  return {
    activity: page.status === "LoadingFirstPage" ? undefined : page.results,
    emailDeliverySummaries,
    page,
    pagination,
  };
}

function usePassengerOperationWorkspaceData(context: WorkspaceQueryContext) {
  const importOperations = useQuery(
    api.crm.imports.listMyPassengerImportOperations,
    context.passengerImportModalActive ? { referenceNow: context.operationReferenceNow } : "skip"
  );
  const exportOperations = useQuery(
    api.crm.imports.listMyPassengerExportOperations,
    context.passengerExportModalActive ? { referenceNow: context.operationReferenceNow } : "skip"
  );
  return { exportOperations, importOperations };
}

function leaveBalanceArguments(context: WorkspaceQueryContext) {
  if (!(context.canFetch && context.needs("leaves") && context.has(P.VIEW_LEAVE))) {
    return null;
  }
  return {
    referenceDate: context.referenceDate,
    ...propertiesWhen(
      context.has(P.MANAGE_LEAVE) && context.modal === "leave_create" && context.form.staffId,
      () => ({ staffId: context.form.staffId })
    ),
    ...propertiesWhen(context.modal === "leave_create" && context.form.startDate, () => ({
      fiscalYear: fiscalYearForDate(context.form.startDate),
    })),
  };
}

function useLeaveWorkspaceData(context: WorkspaceQueryContext) {
  const page = usePaginatedQuery(
    api.crm.leave.list,
    context.canFetch && context.needs("leaves") && context.has(P.VIEW_LEAVE)
      ? {
          staffId: context.listFilters.staffId || undefined,
          status: matchingOption(context.listFilters.status, LEAVE_STATUSES),
        }
      : "skip",
    { initialNumItems: PAGE_SIZE }
  );
  const pagination = usePaginationControl(
    page,
    JSON.stringify({ listFilters: context.listFilters, view: context.view })
  );
  const balances = useQuery(api.crm.leave.balances, leaveBalanceArguments(context) ?? "skip");
  return {
    balances,
    leaves: page.status === "LoadingFirstPage" ? undefined : page.results,
    page,
    pagination,
  };
}

function useStaffSupportWorkspaceData(context: WorkspaceQueryContext) {
  const notifications = useQuery(
    api.crm.activity.listNotifications,
    context.canFetch && context.needs("activity") ? { limit: NOTIFICATION_INBOX_PAGE_SIZE } : "skip"
  );
  const dropdowns = useQuery(
    api.crm.settings.listDropdowns,
    dependencyArguments(context, "dropdowns", P.MANAGE_STAFF, {})
  );
  const staffPage = usePaginatedQuery(
    api.crm.staff.listStaff,
    dependencyArguments(context, "staff", P.MANAGE_STAFF, {
      active: parseOptionalBoolean(context.listFilters.active),
      department: context.listFilters.department || undefined,
    }),
    { initialNumItems: PAGE_SIZE }
  );
  const staffPagination = usePaginationControl(
    staffPage,
    JSON.stringify({ listFilters: context.listFilters, view: context.view })
  );
  const accountsJobCardCreators = useQuery(
    api.crm.staff.listAccountsForJobCards,
    dependencyArguments(context, "accountsJobCardCreators", P.MANAGE_JOB_CARDS, {})
  );
  const leaveHeadApproverCandidates = useQuery(
    api.crm.leaveApprovers.listHeadApproverCandidates,
    dependencyArguments(context, "leaveHeadApproverCandidates", P.MANAGE_STAFF, {})
  );
  const travellersWithoutVisa = useQuery(
    api.crm.visa.listTravellersWithoutVisa,
    dependencyArguments(context, "travellersWithoutVisa", P.VIEW_VISA, {})
  );
  return {
    accountsJobCardCreators,
    dropdowns,
    leaveHeadApproverCandidates,
    notifications,
    staff: loadedResults(staffPage),
    staffPage,
    staffPagination,
    travellersWithoutVisa,
  };
}

function commercialPerformanceSubscriptions(
  context: WorkspaceQueryContext,
  queryData: ReturnType<typeof useQueryWorkspaceData>,
  proposalData: ReturnType<typeof useProposalWorkspaceData>
): PortalPerformanceSubscription[] {
  return [
    {
      active: context.shouldLoadSearchReadiness,
      name: "crm.listSearch.getReadiness",
      payload: context.searchReadiness,
      ready: context.searchReadiness !== undefined,
    },
    {
      active: queryData.listActive,
      name: "crm.queries.listPage",
      payload: queryData.page.results,
      ready: queryData.page.status !== "LoadingFirstPage",
    },
    {
      active: queryData.shouldLoad && Boolean(queryData.focusedId),
      name: "crm.queries.getDetail",
      payload: queryData.focused,
      ready: queryData.focused !== undefined,
    },
    {
      active: proposalData.shouldLoad && !context.proposalSearchPreparing,
      name: "crm.proposals.listPage",
      payload: proposalData.page.results,
      ready: proposalData.page.status !== "LoadingFirstPage",
    },
    {
      active: proposalData.shouldLoad && Boolean(proposalData.focusedId),
      name: "crm.proposals.getDetail",
      payload: proposalData.hydratedFocused,
      ready: proposalData.hydratedFocused !== undefined,
    },
    {
      active: proposalData.shouldLoad && Boolean(proposalData.focusedId),
      name: "crm.proposals.listLinkedQueriesPage",
      payload: proposalData.linkedQueries,
      ready: proposalData.linksStatus === "Exhausted",
    },
    {
      active: proposalData.shouldLoad && Boolean(proposalData.jobCardProposalId),
      name: "crm.proposals.getDetail",
      payload: proposalData.jobCardProposal,
      ready: proposalData.jobCardProposal !== undefined,
    },
  ];
}

function travellerPerformanceSubscriptions(
  context: WorkspaceQueryContext,
  jobCardData: ReturnType<typeof useJobCardWorkspaceData>,
  travellerData: ReturnType<typeof useTravellerWorkspaceData>,
  visaData: ReturnType<typeof useVisaWorkspaceData>
): PortalPerformanceSubscription[] {
  return [
    {
      active: jobCardData.shouldLoad && !context.jobCardSearchPreparing,
      name: "crm.jobCards.listPage",
      payload: jobCardData.page.results,
      ready: jobCardData.page.status !== "LoadingFirstPage",
    },
    {
      active: jobCardData.shouldLoad && Boolean(jobCardData.focusedId),
      name: "crm.jobCards.getDetail",
      payload: jobCardData.focused,
      ready: jobCardData.focused !== undefined,
    },
    {
      active: jobCardData.shouldLoadDeletionOperations,
      name: "crm.jobCards.listMyDeletionOperations",
      payload: jobCardData.deletionOperations,
      ready: jobCardData.deletionOperations !== undefined,
    },
    {
      active: travellerData.shouldLoad && !context.travellerSearchPreparing,
      name: "crm.travellers.listPage",
      payload: travellerData.page.results,
      ready: travellerData.page.status !== "LoadingFirstPage",
    },
    {
      active: travellerData.shouldLoad && context.view === "hotels",
      name: "crm.travellers.getRoomCountSummary",
      payload: travellerData.roomCountSummary,
      ready: travellerData.roomCountSummary !== undefined,
    },
    {
      active: visaData.shouldLoad,
      name: "crm.visa.list",
      payload: visaData.page.results,
      ready: visaData.page.status !== "LoadingFirstPage",
    },
  ];
}

function operationsPerformanceSubscriptions(
  context: WorkspaceQueryContext,
  ticketData: ReturnType<typeof useTicketWorkspaceData>,
  travelOperationsData: ReturnType<typeof useTravelOperationsWorkspaceData>
): PortalPerformanceSubscription[] {
  return [
    {
      active: Boolean(
        context.canFetch && context.needs("tickets") && context.has(P.VIEW_TICKETING)
      ),
      name: "crm.ticketing.listTickets",
      payload: ticketData.ticketPage.results,
      ready: ticketData.ticketPage.status !== "LoadingFirstPage",
    },
    {
      active: Boolean(
        context.canFetch && context.needs("hotels") && context.has(P.VIEW_OPERATIONS)
      ),
      name: "crm.ops.listHotels",
      payload: travelOperationsData.hotelPage.results,
      ready: travelOperationsData.hotelPage.status !== "LoadingFirstPage",
    },
  ];
}

function financePerformanceSubscriptions(
  context: WorkspaceQueryContext,
  invoiceExpenseData: ReturnType<typeof useInvoiceExpenseWorkspaceData>,
  financeData: ReturnType<typeof useFinanceOverviewWorkspaceData>
): PortalPerformanceSubscription[] {
  const financeActive = Boolean(
    context.canFetch && context.has(P.VIEW_FINANCE) && context.needs("financeOverview")
  );
  const financeDetailsActive = financeActive && financeData.detailsReady;
  return [
    {
      active: Boolean(context.canFetch && context.needs("invoices") && context.has(P.VIEW_FINANCE)),
      name: "crm.finance.listInvoices",
      payload: invoiceExpenseData.invoicePage.results,
      ready: invoiceExpenseData.invoicePage.status !== "LoadingFirstPage",
    },
    {
      active: financeActive,
      name: "crm.finance.getFinanceOverview",
      payload: financeData.summary,
      ready: financeData.summary !== undefined,
    },
    {
      active: financeDetailsActive,
      name: "crm.finance.listFinancePnl",
      payload: financeData.pnlPage.results,
      ready: financeData.pnlPage.status !== "LoadingFirstPage",
    },
    {
      active: financeDetailsActive,
      name: "crm.finance.listFinanceOutstanding",
      payload: financeData.outstandingPage.results,
      ready: financeData.outstandingPage.status !== "LoadingFirstPage",
    },
  ];
}

function teamPerformanceSubscriptions(
  context: WorkspaceQueryContext,
  teamData: ReturnType<typeof useTeamWorkspaceData>,
  staffSupportData: ReturnType<typeof useStaffSupportWorkspaceData>
): PortalPerformanceSubscription[] {
  return [
    {
      active: readsTeamDirectory(context),
      name: "crm.staff.listDirectory",
      payload: teamData.directoryPage.results,
      ready: teamData.directoryPage.status !== "LoadingFirstPage",
    },
    {
      active: readsTeamOptions(context),
      name: "crm.staff.listTeamOptions",
      payload: teamData.options,
      ready: teamData.options !== undefined,
    },
    {
      active: Boolean(
        context.canFetch && context.has(P.VIEW_VISA) && context.needs("travellersWithoutVisa")
      ),
      name: "crm.visa.listTravellersWithoutVisa",
      payload: staffSupportData.travellersWithoutVisa,
      ready: staffSupportData.travellersWithoutVisa !== undefined,
    },
  ];
}

interface WorkspacePerformanceData {
  finance: ReturnType<typeof useFinanceOverviewWorkspaceData>;
  invoiceExpense: ReturnType<typeof useInvoiceExpenseWorkspaceData>;
  jobCard: ReturnType<typeof useJobCardWorkspaceData>;
  proposal: ReturnType<typeof useProposalWorkspaceData>;
  query: ReturnType<typeof useQueryWorkspaceData>;
  staffSupport: ReturnType<typeof useStaffSupportWorkspaceData>;
  team: ReturnType<typeof useTeamWorkspaceData>;
  ticket: ReturnType<typeof useTicketWorkspaceData>;
  traveller: ReturnType<typeof useTravellerWorkspaceData>;
  travelOperations: ReturnType<typeof useTravelOperationsWorkspaceData>;
  visa: ReturnType<typeof useVisaWorkspaceData>;
}

function measureWorkspaceWorkload(context: WorkspaceQueryContext, data: WorkspacePerformanceData) {
  return measurePortalNavigationWorkload([
    ...commercialPerformanceSubscriptions(context, data.query, data.proposal),
    ...travellerPerformanceSubscriptions(context, data.jobCard, data.traveller, data.visa),
    ...operationsPerformanceSubscriptions(context, data.ticket, data.travelOperations),
    ...financePerformanceSubscriptions(context, data.invoiceExpense, data.finance),
    ...teamPerformanceSubscriptions(context, data.team, data.staffSupport),
  ]);
}

function usePortalWorkspacePerformance(
  context: WorkspaceQueryContext,
  data: WorkspacePerformanceData
) {
  const target: PortalPerformanceTarget | null =
    PORTAL_PERFORMANCE_TARGETS.find((candidate) => candidate === context.view) ?? null;
  const workload =
    target && isPortalMeasurementEnabled() ? measureWorkspaceWorkload(context, data) : null;
  useEffect(() => {
    if (!(target && workload) || context.portalSubscriptionSummary.logicalSubscriptions === 0) {
      return;
    }
    recordPortalNavigationWorkload({
      applicationPayloadBytes: workload.applicationPayloadBytes,
      duplicateSubscriptions: context.portalSubscriptionSummary.duplicateSubscriptions,
      logicalSubscriptions: context.portalSubscriptionSummary.logicalSubscriptions,
      subscriptions: [...context.portalSubscriptionSummary.subscriptions],
      target,
    });
  }, [context.portalSubscriptionSummary, target, workload]);
}

interface PageLists {
  activity: ReturnType<typeof useActivityWorkspaceData>["activity"];
  approvals: ReturnType<typeof useApprovalReportWorkspaceData>["approvals"];
  expenses: ReturnType<typeof useInvoiceExpenseWorkspaceData>["expenses"];
  flightItinerary: ReturnType<typeof useTravelOperationsWorkspaceData>["flightItinerary"];
  hotels: ReturnType<typeof useTravelOperationsWorkspaceData>["hotels"];
  invoices: ReturnType<typeof useInvoiceExpenseWorkspaceData>["invoices"];
  jobCards: ReturnType<typeof useJobCardWorkspaceData>["rows"];
  leaves: ReturnType<typeof useLeaveWorkspaceData>["leaves"];
  pnrs: ReturnType<typeof useTicketWorkspaceData>["pnrs"];
  roomCountSummary: ReturnType<typeof useTravellerWorkspaceData>["roomCountSummary"];
  seats: ReturnType<typeof useTicketWorkspaceData>["seats"];
  team: ReturnType<typeof useTeamWorkspaceData>["team"];
  tickets: ReturnType<typeof useTicketWorkspaceData>["tickets"];
  tourManagers: ReturnType<typeof useTravelOperationsWorkspaceData>["tourManagers"];
  travellers: ReturnType<typeof useTravellerWorkspaceData>["rows"];
  visas: ReturnType<typeof useVisaWorkspaceData>["rows"];
}

/** A list, and the permission its read needs. */
type KeptList = [name: keyof PageLists, permission: string];

/**
 * The lists each page shows that a filter reads again, with the permission that read needs. The four
 * lists the server searches keep their own rows. Another page may read one of these lists for a form;
 * it keeps nothing there.
 */
const KEPT_PAGE_LISTS = {
  activity: [["activity", P.VIEW_ACTIVITY]],
  approvals: [["approvals", P.VIEW_APPROVALS]],
  "employees-on-leave": [["leaves", P.VIEW_LEAVE]],
  expenses: [["expenses", P.VIEW_EXPENSES]],
  finance: [["invoices", P.VIEW_FINANCE]],
  flights: [
    ["flightItinerary", P.VIEW_TICKETING],
    ["pnrs", P.VIEW_TICKETING],
  ],
  hotels: [
    ["hotels", P.VIEW_OPERATIONS],
    ["jobCards", P.VIEW_JOB_CARDS],
    ["roomCountSummary", P.VIEW_TRAVELLERS],
    ["travellers", P.VIEW_TRAVELLERS],
  ],
  "seat-allocation": [["seats", P.VIEW_TICKETING]],
  team: [["team", P.VIEW_TEAM]],
  tickets: [["tickets", P.VIEW_TICKETING]],
  "tour-managers": [["tourManagers", P.VIEW_TOUR_MANAGERS]],
  visa: [["visas", P.VIEW_VISA]],
} satisfies Partial<Record<string, KeptList[]>>;

/**
 * Keeps the page's lists in view while another filter loads. They change together once all have
 * arrived, so every row on the page belongs to the one request it is read with.
 */
function useKeptPageLists(context: WorkspaceQueryContext, lists: PageLists) {
  const pageLists: KeptList[] = hasOwnKey(KEPT_PAGE_LISTS, context.view)
    ? KEPT_PAGE_LISTS[context.view]
    : [];
  const names = pageLists.filter(([, permission]) => context.has(permission)).map(([name]) => name);
  const arrived = names.every((name) => lists[name] !== undefined);
  const empty = names.every((name) => {
    const list = lists[name];
    return Array.isArray(list) && list.length === 0;
  });
  // SAFETY: each name is a key of `lists`, paired with its own value.
  const page = Object.fromEntries(names.map((name) => [name, lists[name]])) as Partial<PageLists>;
  const loaded = empty ? [] : [page];
  const { request, rows, updating } = useRowsDuringSearch({
    request: rowsRequestOf(context),
    rows: arrived ? loaded : undefined,
    scope: searchedRowsScope(context, names.length > 0, Boolean(context.canFetch)),
  });
  return { lists: updating ? rows?.[0] : undefined, request, updating };
}

/** The rows, once their first page is in. A focused record alone is not the list. */
function rowsOfLoaded<Rows>(page: { status: CursorPaginationStatus }, rows: Rows) {
  return page.status === "LoadingFirstPage" ? undefined : rows;
}

export function usePortalWorkspaceData(input: UsePortalWorkspaceDataInput) {
  const context = { ...input, ...useWorkspaceRuntimeState(input) };
  const queryData = useQueryWorkspaceData(context);
  const {
    focused: focusedQuery,
    pagination: queryPagination,
    queryDeepLinkDetail,
    rows: queries,
  } = queryData;
  const proposalData = useProposalWorkspaceData(context, queryData);
  const {
    hydratedFocused: hydratedFocusedProposal,
    pagination: proposalPagination,
    rows: proposals,
  } = proposalData;
  const jobCardData = useJobCardWorkspaceData(context);
  const {
    deletionOperations: jobCardDeletionOperations,
    focused: focusedJobCard,
    pagination: jobCardPagination,
    rows: jobCards,
  } = jobCardData;
  const travellerData = useTravellerWorkspaceData(context, jobCardData);
  const { pagination: travellerPagination, roomCountSummary, rows: travellers } = travellerData;
  const visaData = useVisaWorkspaceData(context);
  const { pagination: visaPagination, rows: visas } = visaData;
  const ticketData = useTicketWorkspaceData(context);
  const {
    dashboard: ticketDashboard,
    pnrPagination,
    pnrs,
    seatPagination,
    seats,
    ticketPagination,
    tickets,
  } = ticketData;
  const travelOperationsData = useTravelOperationsWorkspaceData(context);
  const {
    flightItinerary,
    flightItineraryPagination,
    hotelPagination,
    hotels,
    tourManagerPagination,
    tourManagers,
  } = travelOperationsData;
  // The schedule stands on both lists, so nothing counts as loaded before its flights are here.
  const flightOperationsPagination = flightItineraryPagination.awaitingRows
    ? combinePaginationControls()
    : combinePaginationControls(pnrPagination, flightItineraryPagination);
  const hotelOperationsPagination = combinePaginationControls(hotelPagination, travellerPagination);
  const invoiceExpenseData = useInvoiceExpenseWorkspaceData(context);
  const { expensePagination, expenses, invoicePagination, invoices } = invoiceExpenseData;
  const financeOverviewData = useFinanceOverviewWorkspaceData(context);
  const { overview: financeOverview } = financeOverviewData;
  const approvalReportData = useApprovalReportWorkspaceData(context);
  const { approvals, pagination: approvalPagination, reports } = approvalReportData;
  const teamData = useTeamWorkspaceData(context);
  const { dialogTeam, pagination: teamPagination, team } = teamData;
  const activityData = useActivityWorkspaceData(context);
  const { activity, emailDeliverySummaries, pagination: activityPagination } = activityData;
  const passengerOperationData = usePassengerOperationWorkspaceData(context);
  const {
    exportOperations: passengerExportOperations,
    importOperations: passengerImportOperations,
  } = passengerOperationData;
  const leaveData = useLeaveWorkspaceData(context);
  const { balances: leaveBalances, leaves, pagination: leavePagination } = leaveData;
  const staffSupportData = useStaffSupportWorkspaceData(context);
  const {
    accountsJobCardCreators,
    dropdowns,
    leaveHeadApproverCandidates,
    notifications,
    staff,
    staffPagination,
    travellersWithoutVisa,
  } = staffSupportData;
  usePortalWorkspacePerformance(context, {
    finance: financeOverviewData,
    invoiceExpense: invoiceExpenseData,
    jobCard: jobCardData,
    proposal: proposalData,
    query: queryData,
    staffSupport: staffSupportData,
    team: teamData,
    ticket: ticketData,
    traveller: travellerData,
    travelOperations: travelOperationsData,
    visa: visaData,
  });

  const pageLists = {
    activity,
    approvals,
    expenses,
    flightItinerary,
    hotels,
    invoices,
    jobCards,
    leaves,
    pnrs,
    roomCountSummary,
    seats,
    team,
    tickets,
    tourManagers,
    travellers,
    visas,
  };
  const keptPage = useKeptPageLists(context, {
    ...pageLists,
    jobCards: rowsOfLoaded(jobCardData.page, jobCards),
    travellers: rowsOfLoaded(travellerData.page, travellers),
  });
  const shownLists = { ...pageLists, ...keptPage.lists };

  // The kept rows are filtered with the request that loaded them, not with the one on its way.
  const updatingList = [
    queryData.searchedRows,
    proposalData.searchedRows,
    jobCardData.searchedRows,
    travellerData.searchedRows,
    keptPage,
  ].find((list) => list.updating);

  return {
    accountsJobCardCreators,
    activity: shownLists.activity,
    approvals: shownLists.approvals,
    dialogTeam,
    dropdowns,
    emailDeliverySummaries,
    expenses: shownLists.expenses,
    financeOverview,
    flightItinerary: shownLists.flightItinerary,
    focusedJobCard,
    focusedProposal: hydratedFocusedProposal,
    focusedQuery,
    hotels: shownLists.hotels,
    invoices: shownLists.invoices,
    jobCardDeletionOperations,
    jobCards: shownLists.jobCards,
    leaveBalances,
    leaveHeadApproverCandidates,
    leaves: shownLists.leaves,
    notifications,
    pagination: {
      activity: activityPagination,
      approvals: approvalPagination,
      expenses: expensePagination,
      flightItinerary: flightItineraryPagination,
      flightOperations: flightOperationsPagination,
      hotelOperations: hotelOperationsPagination,
      hotels: hotelPagination,
      invoices: invoicePagination,
      jobCards: jobCardPagination,
      leaves: leavePagination,
      pnrs: pnrPagination,
      proposals: proposalPagination,
      queries: queryPagination,
      seats: seatPagination,
      staff: staffPagination,
      team: { ...teamPagination, awaitingRows: teamData.loading },
      tickets: ticketPagination,
      tourManagers: tourManagerPagination,
      travellers: {
        ...travellerPagination,
        // Passport opens for staff who may not load travellers; for them no page is on its way.
        // Asked by permission, not by `shouldLoad`, which is also false while the browser signs in.
        awaitingRows: context.has(P.VIEW_TRAVELLERS) && travellerPagination.awaitingRows,
      },
      visas: visaPagination,
    },
    passengerExportOperations,
    passengerImportOperations,
    pipelineFilters: queryData.pipelineFilters,
    pnrs: shownLists.pnrs,
    proposals,
    queries,
    queryCalendarFilters: queryData.calendarFilters,
    queryDeepLinkDetail,
    reports,
    roomCountSummary: shownLists.roomCountSummary,
    rowsRequest: updatingList?.request ?? rowsRequestOf(input),
    rowsUpdating: updatingList !== undefined,
    searchPreparing: context.searchPreparing,
    seats: shownLists.seats,
    staff,
    team: shownLists.team ?? [],
    ticketDashboard,
    tickets: shownLists.tickets,
    tourManagers: shownLists.tourManagers,
    travellers: shownLists.travellers,
    travellersWithoutVisa,
    visas: shownLists.visas,
  };
}
