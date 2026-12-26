import { withLeadStage } from "@/lib/portal/leadStageFilter";
import { viewHasPeriodFilter } from "@/lib/portal/listFilterConfig";
import { hasActiveListFilters } from "@/lib/portal/listFilters";
import { EMPTY_DATE_RANGE } from "@/lib/portal/periodFilter";
import { VIEWS_WITH_JOB_CARD_FILTER } from "@/lib/portal/pipeViewRows";
import { isRecordKind } from "@/lib/portal/recordLink";
import { runMutation } from "@/lib/portal/runMutation";
import {
  currentFiltersToSavedViewInput,
  normalizeSavedViewState,
  savedViewToUrl,
} from "@/lib/portal/savedViews";
import type { PortalSearchInput } from "@/lib/portal/searchInput";
import { serializeUrlFilterState } from "@/lib/portal/urlFilterState";
import type {
  DateRangeState,
  ListFiltersState,
  MutationLike,
  SaveCurrentViewOptions,
  SavedViewRecord,
  StateUpdate,
} from "./workspaceStateTypes";
import { resolveUpdate } from "./workspaceStateTypes";

interface FilterSnapshot {
  dateRange: DateRangeState;
  jobCardFilter: string;
  listFilters: ListFiltersState;
  search: string;
}

interface ToastLike {
  error: (message: string) => void;
  success: (message: string) => void;
}

interface BuildPortalWorkspaceFiltersInput extends FilterSnapshot {
  allowed: boolean | undefined;
  createSavedView: MutationLike<CreateSavedViewArgs>;
  listFilterConfig: SavedViewFilterConfig[] | undefined;
  pathname: string;
  removeSavedView: MutationLike<{ savedViewId: string }>;
  savedViews: readonly SavedViewRecord[] | null | undefined;
  searchInput: PortalSearchInput;
  setDateRange: (value: StateUpdate<DateRangeState>) => void;
  setJobCardFilter: (value: StateUpdate<string>) => void;
  setListFilters: (value: StateUpdate<ListFiltersState>) => void;
  setSearch: (value: StateUpdate<string>) => void;
  showToast: ToastLike;
  updateSavedView: MutationLike<UpdateSavedViewArgs>;
  view: string;
}

interface SavedViewFilterConfig {
  field: string;
}

interface SavedViewInput extends FilterSnapshot {
  filterConfig: SavedViewFilterConfig[] | undefined;
  pathname: string;
  view: string;
}

interface SavedViewMutationInput {
  filterState: object;
  pathname: string;
  view: string;
}

interface CreateSavedViewArgs extends SavedViewMutationInput {
  isFavorite: boolean;
  isPinnedToDashboard: boolean;
  name: string;
  sharedRole?: string;
}

interface UpdateSavedViewArgs {
  isFavorite?: boolean;
  isPinnedToDashboard?: boolean;
  savedViewId: string;
}

interface SerializeFilterOptions {
  preserveDeepLink?: boolean;
  preserveRouteContext?: boolean;
  preserveTab?: boolean;
  searchParams: URLSearchParams;
}

function currentWorkspaceFiltersToSavedViewInput(input: SavedViewInput): SavedViewMutationInput {
  // SAFETY: this intersection adds the documented checked-JS parameter contract without erasing it.
  const createInput = currentFiltersToSavedViewInput as ((
    value: SavedViewInput
  ) => SavedViewMutationInput) &
    typeof currentFiltersToSavedViewInput;
  return createInput(input);
}

function normalizeWorkspaceSavedViewState(
  filterState: SavedViewRecord["filterState"],
  filterConfig: SavedViewFilterConfig[] | undefined
): FilterSnapshot {
  const normalized = normalizeSavedViewState(filterState ?? {}, filterConfig);
  const listFilters: ListFiltersState = {};
  for (const [field, value] of Object.entries(normalized.listFilters)) {
    if (value) {
      listFilters[field] = String(value);
    }
  }
  return {
    dateRange: {
      from: normalized.dateRange.from || null,
      to: normalized.dateRange.to || null,
    },
    jobCardFilter: String(normalized.jobCardFilter ?? ""),
    listFilters,
    search: normalized.search,
  };
}

export function serializeWorkspaceUrlFilterState(
  filters: FilterSnapshot,
  filterConfig: SavedViewFilterConfig[] | undefined,
  options?: SerializeFilterOptions
): URLSearchParams {
  return serializeUrlFilterState(
    {
      ...filters,
      dateRange: {
        from: filters.dateRange.from ?? "",
        to: filters.dateRange.to ?? "",
      },
    },
    filterConfig,
    options
  );
}

export function buildPortalWorkspaceFilters({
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
  showToast,
  updateSavedView,
  view,
}: BuildPortalWorkspaceFiltersInput) {
  const writeFilterUrl = (
    nextFilters: FilterSnapshot,
    preserve: Omit<SerializeFilterOptions, "searchParams">
  ) => {
    if (!allowed || window.location.pathname !== pathname) {
      return;
    }
    const params = serializeWorkspaceUrlFilterState(nextFilters, listFilterConfig, {
      ...preserve,
      searchParams: new URLSearchParams(window.location.search),
    });
    const qs = params.toString();
    const nextUrl = qs ? `${pathname}?${qs}` : pathname;
    const currentQs = new URLSearchParams(window.location.search).toString();
    const currentUrl = currentQs ? `${pathname}?${currentQs}` : pathname;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(null, "", `${nextUrl}${window.location.hash}`);
    }
  };

  const replaceFilterUrl = (nextFilters: FilterSnapshot) =>
    writeFilterUrl(nextFilters, { preserveRouteContext: true });

  /** Text still waiting for its pause joins whatever filter change happens first. */
  const settleSearch = () => {
    const pending = searchInput.takePending();
    if (pending === null) {
      return search;
    }
    setSearch(pending);
    return pending;
  };

  /**
   * Remove a closed dialog's deep link, unless it names the record still open in the drawer. Written in place like every other filter URL, so it cannot
   * arrive late and undo a search typed after the dialog closed.
   */
  const clearDeepLinkUrl = () =>
    writeFilterUrl(
      { dateRange, jobCardFilter, listFilters, search: settleSearch() },
      {
        preserveDeepLink: isRecordKind(new URLSearchParams(window.location.search).get("open")),
        preserveTab: true,
      }
    );

  const showJobCardFilter = VIEWS_WITH_JOB_CARD_FILTER.has(view);
  const filtersActive =
    Boolean(search.trim()) ||
    (showJobCardFilter && Boolean(jobCardFilter)) ||
    (viewHasPeriodFilter(view) && Boolean(dateRange.from || dateRange.to)) ||
    hasActiveListFilters(listFilters, listFilterConfig);

  const clearAllFilters = () => {
    const clearedFilters = {
      dateRange: EMPTY_DATE_RANGE,
      jobCardFilter: "",
      listFilters: {},
      search: "",
    };
    searchInput.reset(clearedFilters.search);
    setSearch(clearedFilters.search);
    setJobCardFilter(clearedFilters.jobCardFilter);
    setListFilters(clearedFilters.listFilters);
    setDateRange(clearedFilters.dateRange);
    replaceFilterUrl(clearedFilters);
  };

  const commitSearch = (nextSearch: string) => {
    // Another page is already in the address bar: this text belongs to the one being left.
    if (nextSearch === search || window.location.pathname !== pathname) {
      return;
    }
    setSearch(nextSearch);
    replaceFilterUrl({ dateRange, jobCardFilter, listFilters, search: nextSearch });
  };

  const setDateRangeWithUrl = (value: StateUpdate<DateRangeState>) => {
    const nextDateRange = resolveUpdate(value, dateRange);
    setDateRange(nextDateRange);
    replaceFilterUrl({
      dateRange: nextDateRange,
      jobCardFilter,
      listFilters,
      search: settleSearch(),
    });
  };

  const setJobCardFilterWithUrl = (value: StateUpdate<string>) => {
    const nextJobCardFilter = resolveUpdate(value, jobCardFilter);
    setJobCardFilter(nextJobCardFilter);
    replaceFilterUrl({
      dateRange,
      jobCardFilter: nextJobCardFilter,
      listFilters,
      search: settleSearch(),
    });
  };

  const setListFilterValue = (field: string, value: string) => {
    const nextSearch = settleSearch();
    setListFilters((current) => {
      const next = { ...current };
      if (value) {
        next[field] = value;
      } else {
        delete next[field];
      }
      replaceFilterUrl({ dateRange, jobCardFilter, listFilters: next, search: nextSearch });
      return next;
    });
  };

  const setQueryHistoryScope = (scope: "active" | "lost") => {
    const nextSearch = settleSearch();
    setListFilters((current) => {
      const {
        salesStatus: _sales,
        contractingStatus: _contracting,
        leadStage: _stage,
        show: _show,
        ...next
      } = current;
      if (scope === "lost") {
        next[view === "contracting" ? "contractingStatus" : "salesStatus"] = "Order Lost";
      }
      replaceFilterUrl({ dateRange, jobCardFilter, listFilters: next, search: nextSearch });
      return next;
    });
  };

  /** One step from any stage to any other, Lost included, or to none with an empty stage. */
  const setLeadStage = (stage: string) => {
    const nextSearch = settleSearch();
    setListFilters((current) => {
      const next = withLeadStage(current, stage);
      replaceFilterUrl({ dateRange, jobCardFilter, listFilters: next, search: nextSearch });
      return next;
    });
  };

  const applySavedView = (savedView: SavedViewRecord) => {
    const normalized = normalizeWorkspaceSavedViewState(savedView.filterState, listFilterConfig);
    searchInput.reset(normalized.search);
    setSearch(normalized.search);
    setDateRange(normalized.dateRange);
    setJobCardFilter(normalized.jobCardFilter);
    setListFilters(normalized.listFilters);
    replaceFilterUrl(normalized);
  };

  const saveCurrentView = async (name: string, options: SaveCurrentViewOptions = {}) => {
    const currentSearch = settleSearch();
    if (currentSearch !== search) {
      replaceFilterUrl({ dateRange, jobCardFilter, listFilters, search: currentSearch });
    }
    const input = currentWorkspaceFiltersToSavedViewInput({
      dateRange,
      filterConfig: listFilterConfig,
      jobCardFilter,
      listFilters,
      pathname,
      search: currentSearch,
      view,
    });
    return await runMutation({ showToast, successMessage: "Saved view created." }, () =>
      createSavedView({
        ...input,
        isFavorite: options.isFavorite ?? true,
        isPinnedToDashboard: options.isPinnedToDashboard ?? false,
        name,
        sharedRole: options.sharedRole || undefined,
      })
    );
  };

  const deleteSavedView = async (savedViewId: string) =>
    await runMutation({ showToast, successMessage: "Saved view deleted." }, () =>
      removeSavedView({ savedViewId })
    );

  const toggleSavedViewFavorite = async (savedView: SavedViewRecord) =>
    await runMutation({ showToast }, () =>
      updateSavedView({
        isFavorite: !savedView.isFavorite,
        savedViewId: savedView.id,
      })
    );

  const toggleSavedViewPinned = async (savedView: SavedViewRecord) =>
    await runMutation({ showToast }, () =>
      updateSavedView({
        isPinnedToDashboard: !savedView.isPinnedToDashboard,
        savedViewId: savedView.id,
      })
    );

  const savedViewLinks = (savedViews ?? []).map((savedView) => ({
    ...savedView,
    href: savedViewToUrl(savedView.pathname || pathname, savedView, listFilterConfig),
  }));

  return {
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
  };
}
