"use client";

import { api } from "@convex/_generated/api";
import { useConvexAuth, useMutation } from "convex/react";
import { usePathname } from "next/navigation";
import type { FormEvent } from "react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { type PortalConfirmGate, usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { usePortalToast } from "@/components/portal/PortalToast";
import type { PipelineMode } from "@/components/portal/pipeline/pipelineModel";
import type { JsonValue } from "@/lib/jsonValue";
import { PORTAL_PERMISSIONS } from "@/lib/portal/constants";
import { fetchWhenQuiet } from "@/lib/portal/lateCode";
import { getListFilterConfig } from "@/lib/portal/listFilterConfig";
import {
  createFocusedEditModalForm,
  createInitialModalForm,
  JOB_CARD_MODALS,
  jobCardProposalLinkPatch,
} from "@/lib/portal/modalLifecycle";
import { modalSubmission } from "@/lib/portal/modalSubmission";
import { openNewRecordTab } from "@/lib/portal/newRecordTab";
import { usePatchReducer } from "@/lib/portal/patchReducer";
import { closedLinksNews, closeOutdatedLinks } from "@/lib/portal/paymentLinkRequests";
import { dateRangeQueryArg } from "@/lib/portal/periodFilter";
import {
  canViewPassportExpiryInWorkspace,
  canViewPassportScansInWorkspace,
} from "@/lib/portal/permissions";
import {
  canMoveContractingPipelineForAccess,
  canMoveSalesPipelineForAccess,
} from "@/lib/portal/pipelineMovementAccess";
import type { PortalDialogId } from "@/lib/portal/portalDialogs";
import { canAccessPortalRoute, getPortalRouteDefinition } from "@/lib/portal/portalRouteManifest";
import {
  isProposalPricingComplete,
  PROPOSAL_HANDOFF_TO_SALES_ERROR,
} from "@/lib/portal/proposalPricing";
import { isQueryCalendarOpen, queryCalendarSlice } from "@/lib/portal/queryViews";
import { changeForm, UnfinishedSaveError } from "@/lib/portal/recordChanges";
import { formDeepLink } from "@/lib/portal/recordLink";
import { mapMutationError, runMutation } from "@/lib/portal/runMutation";
import { createPortalSearchInput } from "@/lib/portal/searchInput";
import { useSteadyActions, useSteadyFields } from "@/lib/portal/steadyValue";
import { useTrackedQuery as useQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { parseUrlFilterState } from "@/lib/portal/urlFilterState";
import { type DeleteArgs, deleteQuestionTitle, INITIAL_FORM } from "@/lib/portal/workspaceContract";
import { propertiesWhen } from "@/lib/runtimeValues";
import { useFormStillOpen } from "./useFormStillOpen";
import {
  buildPortalWorkspaceFilters,
  serializeWorkspaceUrlFilterState,
} from "./workspace/portalWorkspaceFilters";
import { createPortalWorkspaceModel } from "./workspace/portalWorkspaceModel";
import { buildPortalWorkspaceRows } from "./workspace/portalWorkspaceRows";
import { useCallingBoard } from "./workspace/useCallingBoard";
import { useDashboardSummary } from "./workspace/usePortalDashboardSummary";
import { usePortalWorkspaceData } from "./workspace/usePortalWorkspaceData";
import { usePortalWorkspaceMutations } from "./workspace/usePortalWorkspaceMutations";
import type {
  ConfirmFn,
  DateRangeState,
  ListFiltersState,
  MutationLike,
  PortalToastApi,
  PortalWorkspaceForm,
  StateUpdate,
  WorkspaceProposalRow,
} from "./workspace/workspaceStateTypes";
import { compactRows, resetWorkspaceView, resolveUpdate } from "./workspace/workspaceStateTypes";

const P = PORTAL_PERMISSIONS;

function normalizeListFilters<Value extends object>(value: Value): ListFiltersState {
  const normalized: ListFiltersState = {};
  for (const [field, filterValue] of Object.entries(value)) {
    if (filterValue) {
      normalized[field] = String(filterValue);
    }
  }
  return normalized;
}

interface WorkspaceState {
  dateRange: DateRangeState;
  error: string;
  fieldErrors: Record<string, string>;
  form: PortalWorkspaceForm;
  isSaving: boolean;
  jobCardFilter: string;
  listFilters: ListFiltersState;
  modal: string | null;
  pendingExpenseProofFiles: File[];
  pendingProposalFiles: File[];
  pendingQueryFiles: File[];
  pipelineMode: PipelineMode;
  search: string;
}
interface InitialWorkspaceModalFormInput {
  access: ReturnType<typeof usePortalServerAccess>;
  initial: PortalWorkspaceForm;
  initialForm: typeof INITIAL_FORM;
  jobCardFilter?: string;
  jobCards: object[];
  pnrs: object[];
  proposals: object[];
  queries: object[];
  travellers: object[];
  travellersWithoutVisa: object[];
  type: string;
  visas: object[];
}

interface SubmissionCheck {
  error: string;
  fieldErrors: Record<string, string>;
  ok: boolean;
}

function validateSubmission(
  { isPortalValidationError, validateModalForm }: Awaited<ReturnType<typeof modalSubmission.load>>,
  modal: string | null,
  form: PortalWorkspaceForm,
  access: ReturnType<typeof usePortalServerAccess>,
  has: (permission: string) => boolean
): SubmissionCheck {
  const authorityBlocker = modalAuthorityBlocker(modal, form);
  if (authorityBlocker) {
    return { error: authorityBlocker, fieldErrors: {}, ok: false };
  }
  try {
    validateModalForm(modal ?? "", form, { access, has, jobCardModals: JOB_CARD_MODALS });
    return { error: "", fieldErrors: {}, ok: true };
  } catch (validationError) {
    if (isPortalValidationError(validationError)) {
      return { error: "", fieldErrors: validationError.fields, ok: false };
    }
    return {
      error: validationError instanceof Error ? validationError.message : "Unable to save.",
      fieldErrors: {},
      ok: false,
    };
  }
}

type InitialWorkspaceModalFormFactory = (
  input: InitialWorkspaceModalFormInput
) => PortalWorkspaceForm;

function createInitialWorkspaceModalForm(
  input: InitialWorkspaceModalFormInput
): PortalWorkspaceForm {
  // SAFETY: modalLifecycle owns this exact input contract; the intersection preserves its JS type.
  const factory = createInitialModalForm as InitialWorkspaceModalFormFactory &
    typeof createInitialModalForm;
  return factory(input);
}

function resolveFocusedDetail(
  type: PortalWorkspaceForm["focusedDetailType"],
  details: {
    jobCard: object | null | undefined;
    proposal: object | null | undefined;
    query: object | null | undefined;
  }
) {
  if (type === "query") {
    return details.query;
  }
  if (type === "proposal") {
    return details.proposal;
  }
  if (type === "jobCard") {
    return details.jobCard;
  }
}

/** What the form keeps after a save that did not finish, so that the next press goes on from there. */
function unfinishedSavePatch(
  error: Error,
  modal: string | null,
  form: PortalWorkspaceForm
): Partial<WorkspaceState> {
  if (!(error instanceof UnfinishedSaveError)) {
    return {};
  }
  const { filesLeft, formPatch } = error;
  const files = filesLeft ?? [];
  return {
    form: { ...form, ...formPatch },
    ...propertiesWhen(filesLeft && modal === "expense", () => ({
      pendingExpenseProofFiles: files,
    })),
    ...propertiesWhen(filesLeft && modal === "query", () => ({ pendingQueryFiles: files })),
  };
}

function modalAuthorityBlocker(modal: string | null, form: PortalWorkspaceForm) {
  if (["loading", "missing"].includes(String(form._focusedDetailState ?? ""))) {
    return "Wait for the current record to load before saving.";
  }
  if (modal !== "jobCard" || form.entityId) {
    return null;
  }
  if (form._confirmedOfferState === "loading") {
    return "Wait for the Confirmed Offer to load before opening the Job Card.";
  }
  if (form._confirmedOfferState !== "ready") {
    return "This Query has no Confirmed Offer. A Job Card cannot be opened.";
  }
  return null;
}

function usePortalWorkspaceImplementation(view: string, searchParams: URLSearchParams) {
  const pathname = usePathname();
  const toast: PortalToastApi = usePortalToast();
  const { confirm }: { confirm: ConfirmFn } = usePortalConfirm();
  const bootstrapListFilterConfig = getListFilterConfig(view, { pipelineMode: "sales" });
  const initialUrlFilters = parseUrlFilterState(searchParams, bootstrapListFilterConfig);
  const initialWorkspaceState: WorkspaceState = {
    dateRange: initialUrlFilters.dateRange,
    error: "",
    fieldErrors: {},
    form: INITIAL_FORM,
    isSaving: false,
    jobCardFilter: initialUrlFilters.jobCardFilter,
    listFilters: normalizeListFilters(initialUrlFilters.listFilters),
    modal: null,
    pendingExpenseProofFiles: [],
    pendingProposalFiles: [],
    pendingQueryFiles: [],
    pipelineMode: "sales",
    search: initialUrlFilters.search,
  };
  const [searchInput] = useState(() => createPortalSearchInput(initialUrlFilters.search));
  const [workspace, patchWorkspace, , dispatchWorkspace] = usePatchReducer(initialWorkspaceState);
  const {
    modal,
    form,
    pendingQueryFiles,
    pendingProposalFiles,
    pendingExpenseProofFiles,
    error,
    fieldErrors,
    isSaving,
    pipelineMode,
    search,
    dateRange,
    jobCardFilter,
    listFilters,
  } = workspace;
  const patchState = (patch: Partial<WorkspaceState>) => patchWorkspace(patch);
  const setModal = (value: StateUpdate<string | null>) =>
    patchState({ modal: resolveUpdate(value, modal) });
  const setForm = (value: StateUpdate<PortalWorkspaceForm>) =>
    patchState({ form: resolveUpdate(value, form) });
  const setPendingQueryFiles = (value: StateUpdate<File[]>) =>
    patchState({
      pendingQueryFiles: resolveUpdate(value, pendingQueryFiles),
    });
  const setPendingProposalFiles = (value: StateUpdate<File[]>) =>
    patchState({
      pendingProposalFiles: resolveUpdate(value, pendingProposalFiles),
    });
  const setPendingExpenseProofFiles = (value: StateUpdate<File[]>) =>
    patchState({
      pendingExpenseProofFiles: resolveUpdate(value, pendingExpenseProofFiles),
    });
  const setError = (value: StateUpdate<string>) =>
    patchState({ error: resolveUpdate(value, error) });
  const setFieldErrors = (value: StateUpdate<Record<string, string>>) =>
    patchState({ fieldErrors: resolveUpdate(value, fieldErrors) });
  const setIsSaving = (value: StateUpdate<boolean>) =>
    patchState({ isSaving: resolveUpdate(value, isSaving) });
  const _setPipelineMode = (value: StateUpdate<PipelineMode>) =>
    patchState({ pipelineMode: resolveUpdate(value, pipelineMode) });
  const setSearch = (value: StateUpdate<string>) =>
    patchState({ search: resolveUpdate(value, search) });
  const setDateRange = (value: StateUpdate<DateRangeState>) =>
    patchState({ dateRange: resolveUpdate(value, dateRange) });
  const setJobCardFilter = (value: StateUpdate<string>) =>
    patchState({ jobCardFilter: resolveUpdate(value, jobCardFilter) });
  const setListFilters = (value: StateUpdate<ListFiltersState>) =>
    patchState({ listFilters: resolveUpdate(value, listFilters) });
  const dateRangeArg = dateRangeQueryArg(dateRange);
  const urlFilterSignature = searchParams.toString();
  const calendarOpen = isQueryCalendarOpen(view, searchParams);
  const deepLinkId = searchParams.get("id");
  const deepLinkOpen = formDeepLink(searchParams.get("open"));
  const deepLinkQueryId = searchParams.get("queryId");
  const deepLinkHandledRef = useRef("");
  const submissionPendingRef = useRef(false);
  const previousViewRef = useRef(view);

  const restoreUrlFilters = useEffectEvent((signature: string) => {
    const viewChanged = previousViewRef.current !== view;
    if (!viewChanged && signature !== new URLSearchParams(window.location.search).toString()) {
      // An earlier update of ours, still on its way through the router. The address bar and this
      // state have moved on.
      return;
    }
    const filterConfig = getListFilterConfig(view, { pipelineMode });
    const restored = parseUrlFilterState(new URLSearchParams(signature), filterConfig);
    const restoredFilters = {
      dateRange: restored.dateRange,
      jobCardFilter: restored.jobCardFilter,
      listFilters: normalizeListFilters(restored.listFilters),
      search: restored.search,
    };
    const filterSignature = (filters: Pick<WorkspaceState, keyof typeof restoredFilters>) =>
      serializeWorkspaceUrlFilterState(filters, filterConfig).toString();
    const currentFilters = { dateRange, jobCardFilter, listFilters, search };
    if (!viewChanged && filterSignature(restoredFilters) === filterSignature(currentFilters)) {
      // Our own update came back. Keep the text as typed; the URL only holds it trimmed.
      return;
    }
    searchInput.reset(restored.search);
    dispatchWorkspace({
      patch: { ...resetWorkspaceView(previousViewRef, view), ...restoredFilters },
      type: "patch",
    });
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: The view and pipeline mode choose how the same URL is read.
  useEffect(() => {
    restoreUrlFilters(urlFilterSignature);
  }, [pipelineMode, urlFilterSignature, view]);

  // Back and Forward win over text that was still waiting to be searched, even when both entries
  // hold the same filters.
  const dropPendingSearch = useEffectEvent(() => searchInput.reset(search));
  useEffect(() => {
    const handleHistory = () => dropPendingSearch();
    window.addEventListener("popstate", handleHistory);
    return () => {
      window.removeEventListener("popstate", handleHistory);
      searchInput.stop();
    };
  }, [searchInput]);

  const { isAuthenticated } = useConvexAuth();
  const serverAccess = usePortalServerAccess();
  const liveAccess = useQuery(api.crm.staff.getMyPortalAccess, isAuthenticated ? {} : "skip");
  const access = liveAccess ?? serverAccess;
  const has = (permission: string) => Boolean(access?.permissions?.includes(permission));
  const listFilterConfig = getListFilterConfig(view, {
    canViewPassportExpiry: canViewPassportExpiryInWorkspace(access),
    canViewPassportScans: canViewPassportScansInWorkspace(access),
    pipelineMode,
  });
  const meta = getPortalRouteDefinition(view);
  const allowed = canAccessPortalRoute({
    access,
    eventPhotoBooth: serverAccess?.eventPhotoBooth,
    has,
    view,
  });
  const canFetch = isAuthenticated && access?.allowed;
  const [referenceNow] = useState(() => Date.now());

  const summary = useDashboardSummary(
    allowed,
    canFetch,
    dateRangeArg,
    referenceNow,
    meta.dependencies.includes("dashboard")
  );
  const savedViews = useQuery(
    api.crm.savedViews.listForPortal,
    canFetch && allowed ? { view } : "skip"
  );
  const createSavedView = useMutation(api.crm.savedViews.create);
  const updateSavedView = useMutation(api.crm.savedViews.update);
  const removeSavedView = useMutation(api.crm.savedViews.remove);
  const {
    accountsJobCardCreators,
    activity,
    approvals,
    dialogTeam,
    dropdowns,
    emailDeliverySummaries,
    expenses,
    financeOverview,
    flightItinerary,
    focusedJobCard,
    focusedProposal,
    focusedQuery,
    queryDeepLinkDetail,
    hotels,
    invoices,
    jobCardDeletionOperations,
    jobCards,
    leaveBalances,
    leaveHeadApproverCandidates,
    leaves,
    notifications,
    passengerExportOperations,
    passengerImportOperations,
    pagination,
    pipelineFilters,
    pnrs,
    proposals,
    queries,
    queryCalendarFilters,
    reports,
    roomCountSummary,
    rowsRequest,
    rowsUpdating,
    searchPreparing,
    seats,
    staff,
    team,
    ticketDashboard,
    tickets,
    tourManagers,
    travellers,
    travellersWithoutVisa,
    visas,
  } = usePortalWorkspaceData({
    access,
    calendarOpen,
    canFetch,
    dateRange,
    dateRangeArg,
    deepLinkId,
    deepLinkOpen,
    deepLinkQueryId,
    form,
    has,
    jobCardFilter,
    listFilters,
    modal,
    pnrListOpen: searchParams.get("tab") === "pnrs",
    search,
    view,
  });
  const {
    applySalesDecision,
    addJobCardCollaborator,
    addProposalCollaborator,
    assignContracting,
    assignContractingOwner,
    assignJobCardCreator,
    assignOperationsOwner,
    assignQueryTeams,
    assignQueryTicketing,
    assignTicketingOwner,
    attachExpenseProof,
    attachFinalizedPdf,
    attachProposalFile,
    attachQueryFile,
    commitFlightImport,
    commitPassengerImport,
    createExpense,
    createHotel,
    createInvoice,
    createJobCard,
    createLeave,
    createPnr,
    createProposal,
    createQuery,
    createTicket,
    createTourManager,
    createTravelBatch,
    createTraveller,
    createVisa,
    decideApproval,
    decideExpenseFinance,
    decideExpenseManager,
    decideLeave,
    encryptAndStorePassport,
    generateExpenseUploadUrl,
    generateFinalizedPdfUploadUrl,
    generateProposalUploadUrl,
    generateQueryUploadUrl,
    generateUploadUrl,
    getExpenseAttachmentUrl,
    getFinalizedPdfUrl,
    getPassengerExportDownload,
    getPassportDocument,
    getProposalAttachmentUrl,
    getQueryAttachmentUrl,
    markNotificationRead,
    moveContractingPipelineStageMutation,
    moveSalesPipelineStageMutation,
    previewPassengerImport,
    removeApproval,
    removeExpense,
    removeExpenseProof,
    removeFinalizedPdf,
    removeHotel,
    removeInvoice,
    removeJobCard,
    removeJobCardCollaborator,
    removeLeave,
    removeManyHotels,
    removeManyPnrs,
    removeManySeatAllocations,
    removeManyTickets,
    removeManyTourManagers,
    removeManyTravellers,
    removeManyVisas,
    removeNotification,
    removePassport,
    removePnr,
    removeProposal,
    removeProposalAttachment,
    removeProposalCollaborator,
    removeQuery,
    removeQueryAttachment,
    removeSeatAllocation,
    removeStaff,
    removeTicket,
    removeTourManager,
    removeTraveller,
    removeVisa,
    saveSeat,
    sendProposalToSales: sendProposalToSalesMutation,
    setJobCardCreatorAccess,
    startStaffOnboarding,
    startPassengerExport,
    submitExpenseForApproval,
    submitToContractingMutation,
    updateCallingStatus,
    updateExpense,
    updateHotel,
    updateInvoice,
    updateJobCard,
    updateJobStatus,
    updateLeave,
    updatePnr,
    updateProposal,
    updateQuery,
    updateContractingProgress,
    updateSeatAllocation,
    updateTicket,
    updateTourManager,
    updateTravelBatch,
    updateTraveller,
    updateVisaRecord,
    upsertStaff,
  } = usePortalWorkspaceMutations();

  const canViewTravellers = Boolean(access?.permissions?.includes(P.VIEW_TRAVELLERS));
  const pipelineRoles = access?.roles ?? [];
  const canMoveSalesPipeline = canMoveSalesPipelineForAccess(has(P.MANAGE_QUERIES), pipelineRoles);
  const canMoveContractingPipeline = canMoveContractingPipelineForAccess(
    has(P.MANAGE_PROPOSALS),
    pipelineRoles
  );
  const moveContractingPipelineStage = moveContractingPipelineStageMutation;
  const moveSalesPipelineStage = moveSalesPipelineStageMutation;
  const travellerRows = compactRows(travellers);
  const travellersWithPassportExpiry = travellerRows;
  const {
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
  } = buildPortalWorkspaceRows({
    ...rowsRequest,
    activity,
    approvals,
    expenses,
    flightItinerary,
    hotels,
    invoices,
    jobCards,
    leaves,
    listFilterConfig,
    notifications,
    pagination,
    pnrs,
    proposals,
    queries,
    seats,
    staff,
    team,
    tickets,
    tourManagers,
    travellersWithPassportExpiry,
    view,
    visas,
  });
  const callingBoard = useCallingBoard({
    allowed,
    canFetch,
    tourManagers: filteredTourManagers,
    view,
  });

  const {
    applySavedView,
    clearAllFilters,
    clearDeepLinkUrl,
    commitSearch,
    deleteSavedView,
    filtersActive,
    replaceFilterUrl,
    saveCurrentView,
    savedViewLinks,
    setDateRangeWithUrl,
    setJobCardFilterWithUrl,
    setLeadStage,
    setListFilterValue,
    setQueryHistoryScope,
    showJobCardFilter,
    toggleSavedViewFavorite,
    toggleSavedViewPinned,
  } = buildPortalWorkspaceFilters({
    allowed,
    createSavedView,
    dateRange,
    jobCardFilter,
    listFilterConfig,
    listFilters,
    pathname,
    removeSavedView,
    savedViews,
    search,
    searchInput,
    setDateRange,
    setJobCardFilter,
    setListFilters,
    setSearch,
    showToast: toast,
    updateSavedView,
    view,
  });

  useEffect(() => {
    searchInput.connect(commitSearch);
  }, [commitSearch, searchInput]);

  useEffect(() => fetchWhenQuiet(modalSubmission, { withList: true }), []);

  const openModal = (type: PortalDialogId, initial: PortalWorkspaceForm = {}) => {
    if (submissionPendingRef.current) {
      return;
    }
    modalSubmission.ahead();
    setError("");
    setFieldErrors({});
    const next = initial.focusedDetailType
      ? { ...initial }
      : createInitialWorkspaceModalForm({
          access,
          initial,
          initialForm: INITIAL_FORM,
          jobCardFilter,
          jobCards: compactRows(jobCards),
          pnrs: compactRows(pnrs),
          proposals: compactRows(proposals),
          queries: compactRows(queries),
          travellers: compactRows(travellers),
          travellersWithoutVisa: compactRows(travellersWithoutVisa),
          type,
          visas: compactRows(visas),
        });
    // An edit form names what its fields held, so that saving sends only what this person changed.
    setForm({ ...next, _opened: {} });
    setModal(type);
    if (type !== "query") {
      setPendingQueryFiles([]);
    }
    if (type !== "proposal") {
      setPendingProposalFiles([]);
    }
    if (type !== "expense") {
      setPendingExpenseProofFiles([]);
    }
  };

  const dropForm = () =>
    patchState({
      error: "",
      fieldErrors: {},
      form: INITIAL_FORM,
      isSaving: false,
      modal: null,
      pendingExpenseProofFiles: [],
      pendingProposalFiles: [],
      pendingQueryFiles: [],
    });

  const dismissModal = () => {
    dropForm();
    clearDeepLinkUrl();
  };

  const closeModal = () => {
    if (!submissionPendingRef.current) {
      dismissModal();
    }
  };

  // Next keeps a page that was left, hidden, with its state. Its form closes as it goes, or it would
  // show again over whatever the next link to this page names. A link that names a form opens it anew.
  // One that is still saving stays: closing it would free Save while its own save can still close or
  // fill the next form. If that save fails, it is there on return with its text, files and message.
  const linkLeftRef = useRef("");
  const closeFormOnLeave = useEffectEvent(() => {
    linkLeftRef.current = deepLinkHandledRef.current;
    deepLinkHandledRef.current = "";
    if (!submissionPendingRef.current) {
      dropForm();
    }
  });
  useLayoutEffect(() => () => closeFormOnLeave(), []);

  // A successful save stays "pending" until the closed dialog is on screen, so a second click that
  // lands between the save finishing and the dialog leaving cannot send the command again.
  useEffect(() => {
    if (!modal) {
      submissionPendingRef.current = false;
    }
  }, [modal]);

  const focusedDetail = resolveFocusedDetail(form.focusedDetailType, {
    jobCard: focusedJobCard,
    proposal: focusedProposal,
    query: focusedQuery,
  });
  const focusedDetailForm: PortalWorkspaceForm = (() => {
    if (!form.focusedDetailType) {
      return form;
    }
    const { focusedDetailType, ...draftOverrides } = form;
    if (focusedDetail === undefined) {
      return { ...draftOverrides, _focusedDetailState: "loading", focusedDetailType };
    }
    if (focusedDetail === null) {
      return { ...draftOverrides, _focusedDetailState: "missing", focusedDetailType };
    }
    const initial = createFocusedEditModalForm(focusedDetailType, focusedDetail);
    return {
      ...initial,
      ...draftOverrides,
      _focusedDetailState: "ready",
      focusedDetailType,
    };
  })();
  const jobCardLinkPatch = jobCardProposalLinkPatch({
    focusedQueryDetail: queryDeepLinkDetail,
    form: focusedDetailForm,
    modal,
    queries: compactRows(queries),
  });
  const jobCardLinkPatchSignature = JSON.stringify(jobCardLinkPatch);
  useEffect(() => {
    if (!jobCardLinkPatchSignature) {
      return;
    }
    // SAFETY: this parses the JSON serialization produced from jobCardLinkPatch in the same render.
    const persistedJobCardLinkPatch = JSON.parse(
      jobCardLinkPatchSignature
    ) as typeof jobCardLinkPatch;
    if (!persistedJobCardLinkPatch) {
      return;
    }
    dispatchWorkspace({
      patch: { form: { ...form, ...persistedJobCardLinkPatch } },
      type: "patch",
    });
    // The serialized patch changes only when focused detail reaches a new
    // authority state. Persisting its query marker prevents later renders
    // from overwriting Accounts edits to pax or dates.
  }, [dispatchWorkspace, form, jobCardLinkPatchSignature]);
  const effectiveForm = jobCardLinkPatch
    ? { ...focusedDetailForm, ...jobCardLinkPatch }
    : focusedDetailForm;

  const updateForm = (field: string, value: JsonValue) => {
    if (submissionPendingRef.current) {
      return;
    }
    setForm((current) => changeForm(current, effectiveForm, { [field]: value }));
    if (fieldErrors[field]) {
      setFieldErrors((current) => {
        const next = { ...current };
        delete next[field];
        return next;
      });
    }
  };

  const patchForm = (patch: PortalWorkspaceForm) => {
    if (submissionPendingRef.current) {
      return;
    }
    setForm((current) => changeForm(current, effectiveForm, patch));
    const patchedErrorFields = Object.keys(patch).filter((field) => fieldErrors[field]);
    if (patchedErrorFields.length > 0) {
      setFieldErrors((current) => {
        const next = { ...current };
        for (const field of patchedErrorFields) {
          delete next[field];
        }
        return next;
      });
    }
  };

  const submitToContracting = async ({ queryId }: { queryId: string }) => {
    try {
      await runMutation({ showToast: toast, successMessage: "Submitted to Contracting" }, () =>
        submitToContractingMutation({ queryId })
      );
    } catch {
      // Toast already shown by runMutation
    }
  };

  const deleteItem = async <Args extends DeleteArgs>(
    label: string,
    mutation: MutationLike<Args>,
    args: Args,
    options: { confirmMessage?: string; gate?: PortalConfirmGate } = {}
  ) => {
    setError("");
    const confirmMessage = options.confirmMessage || `Delete ${label}? This cannot be undone.`;
    await confirm({
      confirmLabel: "Delete",
      danger: true,
      gate: options.gate,
      message: confirmMessage,
      onConfirm: () =>
        runMutation({ label, showToast: toast, successMessage: `${label} deleted` }, () =>
          mutation(args)
        ),
      title: deleteQuestionTitle(args),
    });
  };

  const deleteSelected = async <Args extends object>(
    count: number,
    entityLabel: string,
    mutation: MutationLike<Args>,
    buildArgs: () => Args
  ) => {
    setError("");
    if (count === 0) {
      return false;
    }
    const noun = count === 1 ? entityLabel : `${entityLabel}s`;
    return await confirm({
      confirmLabel: "Delete",
      danger: true,
      message: `Delete ${count} selected ${noun}? This cannot be undone.`,
      onConfirm: () =>
        runMutation({ showToast: toast, successMessage: `Deleted ${count} ${noun}` }, () =>
          mutation(buildArgs())
        ),
      title: "Delete selected",
    });
  };

  const proposalById = (proposalId: string): WorkspaceProposalRow | undefined =>
    compactRows(proposals).find((proposal) => proposal.id === proposalId);

  const rejectIncompleteProposalHandoff = (
    proposal: WorkspaceProposalRow | undefined,
    message: string
  ) => {
    if (!proposal || isProposalPricingComplete(proposal)) {
      return false;
    }
    setError(message);
    toast.error(message);
    return true;
  };

  const sendProposalToSales = async ({
    proposalId,
    proposalRevision,
    queryId,
  }: {
    proposalId: string;
    proposalRevision: number;
    queryId: string;
  }) => {
    setError("");
    if (
      rejectIncompleteProposalHandoff(proposalById(proposalId), PROPOSAL_HANDOFF_TO_SALES_ERROR)
    ) {
      return false;
    }
    try {
      await runMutation(
        {
          label: "Send to Sales",
          onError: (message) => setError(message),
          showToast: toast,
          successMessage: "Proposal sent to Sales.",
        },
        () => sendProposalToSalesMutation({ proposalId, proposalRevision, queryId })
      );
      return true;
    } catch {
      return false;
    }
  };

  const isFormOpen = useFormStillOpen(modal);
  // The open form shows why a save failed. A notice says it only when that form has gone.
  /** Saved sums can leave an open payment link asking for too much. The save does not wait for it. */
  const saveInvoice = async (values: Parameters<typeof updateInvoice>[0]) => {
    const saved = await updateInvoice(values);
    if (values.expectedAmount !== undefined || values.receivedAmount !== undefined) {
      closeOutdatedLinks(values.invoiceId).then((outcome) => {
        const news = closedLinksNews(outcome);
        if (news) {
          (news.act ? toast.error : toast.success)(news.text);
        }
      });
    }
    return saved;
  };
  const reportLostFailure = (message: string) => (isFormOpen(modal) ? "" : toast.error(message));

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submissionPendingRef.current) {
      return;
    }
    submissionPendingRef.current = true;
    // The code that saves is still on its way: the form is locked from the press, as in any save.
    if (modalSubmission.read().status !== "ready") {
      patchState({ error: "", fieldErrors: {}, isSaving: true });
    }
    // No `?.`, `??` or `? :` inside this try: React Compiler then skips the whole hook, and every row is drawn again.
    try {
      const submission = await modalSubmission.load();
      const validation = validateSubmission(submission, modal, effectiveForm, access, has);
      setError(validation.error);
      setFieldErrors(validation.fieldErrors);
      if (!validation.ok) {
        setIsSaving(false);
        submissionPendingRef.current = false;
        return;
      }
      setIsSaving(true);
      let saveSuccessMessage = "Saved";
      await runMutation(
        {
          label: "Save",
          onError: (message) => setError(message),
          showToast: { error: reportLostFailure, success: toast.success },
          successMessage: () => saveSuccessMessage,
        },
        async () => {
          saveSuccessMessage = await submission.executeModalCommand({
            adapter: submission.createProductionModalCommandAdapter({
              administration: {
                attachExpenseProof,
                createExpense,
                createInvoice,
                createLeave,
                decideApproval,
                decideExpenseFinance,
                decideExpenseManager,
                generateExpenseUploadUrl,
                has,
                pendingExpenseProofFiles,
                updateExpense,
                updateInvoice: saveInvoice,
                updateLeave,
                uploadExpenseProofFiles: submission.uploadExpenseProofFiles,
                upsertStaff,
              },
              commercial: {
                addJobCardCollaborator,
                addProposalCollaborator,
                applySalesDecision,
                assignContracting,
                assignContractingOwner,
                assignJobCardCreator,
                assignOperationsOwner,
                assignQueryTeams,
                assignQueryTicketing,
                assignTicketingOwner,
                attachQueryFile,
                createJobCard,
                createProposal,
                createQuery,
                generateQueryUploadUrl,
                has,
                pendingQueryFiles,
                queries: queries || [],
                removeJobCardCollaborator,
                removeProposalCollaborator,
                team: dialogTeam,
                updateContractingProgress,
                updateJobCard,
                updateProposal,
                updateQuery,
                uploadQueryFiles: submission.uploadQueryFiles,
              },
              operations: {
                createHotel,
                createPnr,
                createTicket,
                createTourManager,
                createTravelBatch,
                createTraveller,
                createVisa,
                saveSeat,
                team: dialogTeam,
                updateHotel,
                updatePnr,
                updateSeatAllocation,
                updateTicket,
                updateTourManager,
                updateTravelBatch,
                updateTraveller,
                updateVisaRecord,
              },
              policy: {
                access,
                has,
                jobCardModals: JOB_CARD_MODALS,
              },
            }),
            form: effectiveForm,
            modal,
          });
        }
      );
      dismissModal();
      openNewRecordTab(modal, effectiveForm);
    } catch (err) {
      const failure = err instanceof Error ? err : new Error("Unable to save.");
      patchState(unfinishedSavePatch(failure, modal, form));
      setError(mapMutationError(failure, "Unable to save."));
      setIsSaving(false);
      submissionPendingRef.current = false;
      if (!isFormOpen(modal)) {
        // The link that opened this form must not open it afresh over what was kept.
        deepLinkHandledRef.current = linkLeftRef.current;
      }
    }
  };

  let gate = "denied";
  if (
    access === undefined ||
    !(isAuthenticated || serverAccess?.allowed) ||
    (view === "event-photo-booth" && serverAccess?.eventPhotoBooth === undefined)
  ) {
    gate = "loading";
  } else if (allowed) {
    gate = "ready";
  }

  return {
    access,
    accountsJobCardCreators,
    activity,
    addJobCardCollaborator,
    addProposalCollaborator,
    allowed,
    applySavedView,
    approvals,
    assignContracting,
    assignJobCardCreator,
    assignQueryTeams,
    assignQueryTicketing,
    attachExpenseProof,
    attachFinalizedPdf,
    attachProposalFile,
    attachQueryFile,
    calendarOpen,
    callingBoard,
    canFetch,
    canMoveContractingPipeline,
    canMoveSalesPipeline,
    canViewTravellers,
    clearAllFilters,
    closeModal,
    commitFlightImport,
    commitPassengerImport,
    createExpense,
    createHotel,
    createInvoice,
    createJobCard,
    createLeave,
    createPnr,
    createProposal,
    createQuery,
    createTicket,
    createTourManager,
    createTraveller,
    createVisa,
    dateRange,
    decideApproval,
    decideExpenseFinance,
    decideExpenseManager,
    decideLeave,
    deepLinkHandledRef,
    deleteItem,
    deleteSavedView,
    deleteSelected,
    dialogTeam,
    dropdowns,
    emailDeliverySummaries,
    encryptAndStorePassport,
    error,
    expenses,
    fieldErrors,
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
    filtersActive,
    financeOverview,
    flightItinerary,
    form: effectiveForm,
    gate,
    generateExpenseUploadUrl,
    generateFinalizedPdfUploadUrl,
    generateProposalUploadUrl,
    generateQueryUploadUrl,
    generateUploadUrl,
    getExpenseAttachmentUrl,
    getFinalizedPdfUrl,
    getPassengerExportDownload,
    getPassportDocument,
    getProposalAttachmentUrl,
    getQueryAttachmentUrl,
    has,
    hotels,
    invoices,
    isSaving,
    itineraryRows,
    jobCardDeletionOperations,
    jobCardFilter,
    jobCards,
    leaveBalances,
    leaveHeadApproverCandidates,
    leaves,
    listFilterConfig,
    listFilters,
    markNotificationRead,
    meta,
    modal,
    moveContractingPipelineStage,
    moveSalesPipelineStage,
    notifications,
    openModal,
    pagination,
    passengerExportOperations,
    passengerImportOperations,
    patchForm,
    pathname,
    pendingExpenseProofFiles,
    pendingProposalFiles,
    pendingQueryFiles,
    periodFiltered,
    pipelineFilters,
    pipelineMode,
    pnrs,
    previewPassengerImport,
    proposals,
    queries,
    queryCalendar: queryCalendarSlice(calendarOpen, queryCalendarFilters, searchParams),
    queryDeepLinkDetail,
    removeApproval,
    removeExpense,
    removeExpenseProof,
    removeFinalizedPdf,
    removeHotel,
    removeInvoice,
    removeJobCard,
    removeJobCardCollaborator,
    removeLeave,
    removeManyHotels,
    removeManyPnrs,
    removeManySeatAllocations,
    removeManyTickets,
    removeManyTourManagers,
    removeManyTravellers,
    removeManyVisas,
    removeNotification,
    removePassport,
    removePnr,
    removeProposal,
    removeProposalAttachment,
    removeProposalCollaborator,
    removeQuery,
    removeQueryAttachment,
    removeSeatAllocation,
    removeStaff,
    removeTicket,
    removeTourManager,
    removeTraveller,
    removeVisa,
    replaceFilterUrl,
    reports,
    roomCountSummary,
    rowsRequest,
    rowsUpdating,
    saveCurrentView,
    savedViews: savedViewLinks,
    saveSeat,
    search,
    searchInput,
    searchParams,
    searchPreparing,
    seats,
    sendProposalToSales,
    setDateRangeWithUrl,
    setJobCardCreatorAccess,
    setJobCardFilterWithUrl,
    setLeadStage,
    setListFilterValue,
    setPendingExpenseProofFiles,
    setPendingProposalFiles,
    setPendingQueryFiles,
    setPipelineMode: _setPipelineMode,
    setQueryHistoryScope,
    showJobCardFilter,
    staff,
    startPassengerExport,
    startStaffOnboarding,
    submit,
    submitExpenseForApproval,
    submitToContracting,
    summary,
    team,
    ticketDashboard,
    tickets,
    toast,
    toggleSavedViewFavorite,
    toggleSavedViewPinned,
    tourManagers,
    travellerCountRows,
    travellerRows,
    travellers,
    travellersWithoutVisa,
    travellersWithPassportExpiry,
    updateCallingStatus,
    updateContractingProgress,
    updateExpense,
    updateForm,
    updateHotel,
    updateInvoice,
    updateJobCard,
    updateJobStatus,
    updateLeave,
    updatePnr,
    updateProposal,
    updateQuery,
    updateSeatAllocation,
    updateTicket,
    updateTourManager,
    updateTraveller,
    updateVisaRecord,
    upsertStaff,
    view,
    viewResultCount,
    visas,
  };
}

export type PortalWorkspaceImplementationState = ReturnType<
  typeof usePortalWorkspaceImplementation
>;

/** What rows, menus and dialogs call on an event. None of these is asked while drawing. */
function eventActions(workspace: PortalWorkspaceImplementationState) {
  return {
    applySavedView: workspace.applySavedView,
    clearAllFilters: workspace.clearAllFilters,
    closeModal: workspace.closeModal,
    deleteItem: workspace.deleteItem,
    deleteSavedView: workspace.deleteSavedView,
    deleteSelected: workspace.deleteSelected,
    openModal: workspace.openModal,
    patchForm: workspace.patchForm,
    replaceFilterUrl: workspace.replaceFilterUrl,
    saveCurrentView: workspace.saveCurrentView,
    sendProposalToSales: workspace.sendProposalToSales,
    setDateRangeWithUrl: workspace.setDateRangeWithUrl,
    setJobCardFilterWithUrl: workspace.setJobCardFilterWithUrl,
    setLeadStage: workspace.setLeadStage,
    setListFilterValue: workspace.setListFilterValue,
    setQueryHistoryScope: workspace.setQueryHistoryScope,
    submit: workspace.submit,
    submitToContracting: workspace.submitToContracting,
    toggleSavedViewFavorite: workspace.toggleSavedViewFavorite,
    toggleSavedViewPinned: workspace.toggleSavedViewPinned,
    updateForm: workspace.updateForm,
  };
}

export function usePortalWorkspaceState(view: string, searchParams: URLSearchParams) {
  const workspace = usePortalWorkspaceImplementation(view, searchParams);
  const actions = useSteadyActions(eventActions(workspace));
  return createPortalWorkspaceModel(useSteadyFields({ ...workspace, ...actions }));
}
