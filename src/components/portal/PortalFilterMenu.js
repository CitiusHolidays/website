"use client";

import { ListFilter } from "lucide-react";
import { useState } from "react";
import { PortalDateRangeFilter } from "@/components/portal/PortalDateRangeFilter";
import { PortalListFilters } from "@/components/portal/PortalListFilters";
import { PortalPopover } from "@/components/portal/PortalPopover";
import { PortalSelectFilter } from "@/components/portal/PortalSelectFilter";
import { Button } from "@/components/ui/application-button";
import { getViewFilterSearchKeys } from "@/lib/portal/listFilterConfig";
import { enrichJobCardFilterOptions, filterScopeRows } from "@/lib/portal/listFilters";

function JobCardFilter({
  config,
  onChange,
  options,
  rows,
  search,
  searchKeys,
  showCounts,
  value,
  values,
  view,
}) {
  const scopedRows = filterScopeRows(rows, { jobCardFilter: "", search, searchKeys, view });
  return (
    <PortalSelectFilter
      id="portal-list-job-card-filter"
      label="Job Card"
      onChange={onChange}
      options={
        showCounts
          ? enrichJobCardFilterOptions({
              config,
              filterValues: values,
              options,
              rows: scopedRows,
            })
          : options
      }
      showLabel
      value={value}
    />
  );
}

/** The fields themselves. They mount only while the menu is open, with their option counts. */
function FilterFields({
  config,
  dateRange,
  dateRangeSubject,
  jobCardFilter,
  jobCardOptions,
  rows,
  search,
  setDateRange,
  setJobCardFilter,
  setListFilterValue,
  showCounts,
  showPeriodFilter,
  values,
  view,
}) {
  const searchKeys = getViewFilterSearchKeys(view);
  return (
    <div className="grid gap-4">
      {showPeriodFilter ? (
        <PortalDateRangeFilter
          dateRange={dateRange}
          inlineError
          setDateRange={setDateRange}
          stacked
          subject={dateRangeSubject}
        />
      ) : null}
      {jobCardOptions ? (
        <JobCardFilter
          config={config}
          onChange={setJobCardFilter}
          options={jobCardOptions}
          rows={rows}
          search={search}
          searchKeys={searchKeys}
          showCounts={showCounts}
          value={jobCardFilter}
          values={values}
          view={view}
        />
      ) : null}
      <PortalListFilters
        config={config}
        jobCardFilter={jobCardFilter}
        onChange={setListFilterValue}
        rows={rows}
        search={search}
        searchKeys={searchKeys}
        showCounts={showCounts}
        showLabels
        values={values}
        view={view}
      />
    </div>
  );
}

/** The Filters button, how many of its filters are on, and the menu that holds them. */
export function PortalFilterMenu({ activeCount, ...fields }) {
  const [open, setOpen] = useState(false);
  const renderTrigger = (props) => (
    <Button
      {...props}
      className={`portal-toolbar-btn border bg-white ${
        open || activeCount > 0
          ? "border-citius-blue text-citius-blue"
          : "border-brand-border text-brand-dark hover:border-citius-blue"
      }`}
      data-filters-trigger=""
      type="button"
    >
      <ListFilter aria-hidden size={16} />
      <span className="sr-only sm:not-sr-only">Filters</span>
      {activeCount > 0 ? (
        <>
          <span aria-hidden className="tabular-nums">
            {activeCount}
          </span>
          <span className="sr-only">, {activeCount} active</span>
        </>
      ) : null}
    </Button>
  );
  return (
    <PortalPopover
      align="left"
      aria-label="Filters"
      className="w-[min(25rem,calc(100vw-1rem))] rounded-xl"
      contentClassName="max-h-[inherit] overflow-y-auto p-4"
      onOpenChange={setOpen}
      open={open}
      trigger={renderTrigger}
    >
      <FilterFields {...fields} />
    </PortalPopover>
  );
}
