"use client";

import { X } from "lucide-react";
import { useRef } from "react";
import { PortalFilterChips } from "@/components/portal/PortalFilterChips";
import { PortalFilterMenu } from "@/components/portal/PortalFilterMenu";
import { PortalPageSearchField } from "@/components/portal/PortalPageSearchField";
import { PortalToolbarSlot } from "@/components/portal/PortalToolbarSlot";
import { Button } from "@/components/ui/application-button";
import { activeListFilters } from "@/lib/portal/activeListFilters";
import { listAmount } from "@/lib/portal/listAmount";
import { measureListHead } from "@/lib/portal/listHeadHeight";
import { PORTAL_Z } from "@/lib/portal/zIndex";

const EMPTY_JOB_CARDS = [];
const EMPTY_LIST_FILTER_CONFIG = [];
const EMPTY_LIST_FILTERS = {};
const EMPTY_FILTER_SOURCE_ROWS = [];

/**
 * The title, how much of the list is loaded, and the page's main action. As tall as a button even without
 * one, so the toolbar sits at the same height on every page.
 */
function TitleRow({ actions, amount, title, updating }) {
  return (
    <div className="flex min-h-(--portal-toolbar-height) items-center justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-x-3 md:flex-row md:items-baseline">
        <h2 className="portal-page-title text-balance font-heading font-semibold text-brand-dark">
          {title}
        </h2>
        {amount ? (
          <span
            aria-busy={updating || undefined}
            className="truncate text-brand-muted text-xs tabular-nums md:text-sm"
          >
            {amount}
            {updating ? " · updating" : ""}
          </span>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-2" data-testid="portal-list-toolbar-actions">
          {actions}
        </div>
      ) : null}
    </div>
  );
}

function ClearFiltersButton({ onClear }) {
  return (
    <Button
      className="portal-toolbar-btn shrink-0 whitespace-nowrap text-citius-blue hover:bg-portal-accent-soft"
      onClick={onClear}
      type="button"
    >
      <X aria-hidden className="md:hidden" size={16} />
      <span className="sr-only md:not-sr-only">
        Clear<span className="@max-3xl:sr-only"> filters</span>
      </span>
    </Button>
  );
}

/**
 * Search, filters and view controls. From a tablet up they share one row that never wraps, and the
 * chips give way first. On a phone the search keeps most of the row, so the controls beside it take a
 * row of their own when they need more than is left.
 */
function ControlsRow({
  chips,
  filterMenu,
  onClearAllFilters,
  searchInput,
  searchLabel,
  searchPlaceholder,
  showSearch,
  viewSwitch,
}) {
  const rowRef = useRef(null);
  // The control that was used goes away with its filter; the next one must not start at the page top.
  const keepFocusHere = () => {
    const row = rowRef.current;
    (row?.querySelector("[data-filters-trigger]") ?? row?.querySelector("input"))?.focus();
  };
  const clearAll = () => {
    onClearAllFilters();
    keepFocusHere();
  };
  return (
    <div
      className="@container flex min-w-0 flex-wrap items-center gap-2 md:flex-nowrap"
      ref={rowRef}
    >
      {showSearch ? (
        <PortalPageSearchField
          className="h-[var(--portal-toolbar-height)]"
          id="portal-list-search"
          label={searchPlaceholder || searchLabel}
          placeholder={searchPlaceholder || "Search"}
          searchInput={searchInput}
          wrapperClassName="min-w-0 grow basis-full md:min-w-40 md:max-w-72 md:grow md:basis-0"
        />
      ) : null}
      <div
        className="flex min-w-0 grow items-center gap-2 max-md:not-has-[button,a]:hidden md:contents"
        data-slot="list-controls"
      >
        {filterMenu}
        <PortalFilterChips filters={chips} onRemoved={keepFocusHere} />
        {onClearAllFilters ? <ClearFiltersButton onClear={clearAll} /> : null}
        {/* Empty until the table moves its Columns menu in; then it must not leave a gap at the edge. */}
        <div className="ms-auto flex not-has-[button,a]:hidden shrink-0 items-center gap-2">
          <PortalToolbarSlot />
          {viewSwitch}
        </div>
      </div>
    </div>
  );
}

/**
 * The page head every staff list shares: a title row, an optional summary such as a stage bar, and
 * one toolbar row. The page's table moves its Columns menu into that row by itself.
 */
export default function PortalListToolbar({
  title,
  search,
  searchInput,
  /** Names the search field for a page that already had a name for it. */
  searchLabel = "Search this page",
  /** What this list can be searched by. Shown in the empty field, and its name too. */
  searchPlaceholder = "",
  showSearch = true,
  dateRange,
  /** Which date the period filter reads, where it could be taken for another one. */
  dateRangeSubject = "",
  setDateRange,
  showPeriodFilter = true,
  listFilterConfig = EMPTY_LIST_FILTER_CONFIG,
  listFilters = EMPTY_LIST_FILTERS,
  setListFilterValue,
  filterSourceRows = /** @type {unknown[] | null} */ (EMPTY_FILTER_SOURCE_ROWS),
  showJobCardFilter = false,
  jobCardFilter = "",
  setJobCardFilter,
  jobCards = EMPTY_JOB_CARDS,
  jobCardFilterOptions,
  filtersActive = false,
  onClearAllFilters,
  actions,
  view = "",
  resultCount = /** @type {number | null} */ (null),
  /** Only a total the server counted for exactly this list. */
  resultTotal = /** @type {number | null} */ (null),
  resultsPartial = false,
  resultsUpdating = false,
  resultsWholeList = /** @type {"limited" | "loading" | undefined} */ (undefined),
  summary = /** @type {import('react').ReactNode} */ (null),
  viewSwitch = /** @type {import('react').ReactNode} */ (null),
}) {
  const jobCardOptions = showJobCardFilter ? jobCardFilterOptions(jobCards) : null;
  const active = activeListFilters({
    config: listFilterConfig,
    dateRange: showPeriodFilter ? dateRange : undefined,
    dateRangeSubject,
    jobCardLabel:
      jobCardFilter && jobCardOptions
        ? (jobCardOptions.find((option) => option.value === jobCardFilter)?.label ?? "1 selected")
        : "",
    setDateRange,
    setJobCardFilter,
    setListFilterValue,
    values: listFilters,
  });
  const menuConfig = listFilterConfig.filter((definition) => !definition.control);
  const hasFilterMenu = showPeriodFilter || showJobCardFilter || menuConfig.length > 0;

  return (
    <div
      className={`portal-list-head top-[var(--portal-chrome-height)] lg:sticky ${PORTAL_Z.toolbar} -mt-3 mb-4 grid gap-3 border-brand-border border-b bg-white py-3`}
      ref={measureListHead}
    >
      <TitleRow
        actions={actions}
        amount={listAmount({
          count: resultCount,
          partial: resultsPartial,
          total: resultTotal,
          wholeList: resultsWholeList,
        })}
        title={title}
        updating={resultsUpdating}
      />
      {summary}
      <ControlsRow
        chips={active}
        filterMenu={
          hasFilterMenu ? (
            <PortalFilterMenu
              activeCount={active.filter((filter) => filter.menu).length}
              config={menuConfig}
              dateRange={dateRange}
              dateRangeSubject={dateRangeSubject}
              jobCardFilter={jobCardFilter}
              jobCardOptions={jobCardOptions}
              rows={filterSourceRows}
              search={search}
              setDateRange={setDateRange}
              setJobCardFilter={setJobCardFilter}
              setListFilterValue={setListFilterValue}
              // Counts of the rows loaded so far would read as counts of the whole list.
              showCounts={filterSourceRows !== null && !resultsPartial}
              showPeriodFilter={showPeriodFilter}
              values={listFilters}
              view={view}
            />
          ) : null
        }
        onClearAllFilters={filtersActive ? onClearAllFilters : null}
        searchInput={searchInput}
        searchLabel={searchLabel}
        searchPlaceholder={searchPlaceholder}
        showSearch={showSearch}
        viewSwitch={viewSwitch}
      />
    </div>
  );
}
