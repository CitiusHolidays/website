"use client";

import { ChevronDown } from "lucide-react";
import { useRef, useState } from "react";
import { PortalDateRangeFilter } from "@/components/portal/PortalDateRangeFilter";
import { PortalPopover } from "@/components/portal/PortalPopover";
import { Button } from "@/components/ui/application-button";
import { EMPTY_DATE_RANGE, getFilterDateRangeError } from "@/lib/portal/periodFilter";
import { DashboardPeriodPresets } from "./DashboardPeriodPresets";
import { getDashboardPeriodPresetId } from "./periodPresets";
import { formatPeriodLabel } from "./utils";

function dashboardPeriodSummary(dateRange) {
  const presetId = getDashboardPeriodPresetId(dateRange);
  if (presetId === "all") {
    return "All time";
  }
  if (presetId === "30d") {
    return "30d";
  }
  if (presetId === "mtd") {
    return "This month";
  }
  return formatPeriodLabel(dateRange);
}

/** The presets and, for Custom, the two dates. A wide window and the phone's window each draw their own. */
function PeriodChoice({ custom, dateRange, inlineError, onCustom, onPreset, setCustomRange }) {
  const allTimeRef = useRef(null);
  // The pressed button goes away with the dates, so the choice it leads to takes the focus.
  const clearDates = () => {
    allTimeRef.current?.focus();
    onPreset(EMPTY_DATE_RANGE);
  };
  return (
    <>
      <DashboardPeriodPresets
        allTimeRef={allTimeRef}
        custom={custom}
        dateRange={dateRange}
        onCustom={onCustom}
        onPreset={onPreset}
      />
      {custom ? (
        <PortalDateRangeFilter
          dateRange={dateRange}
          inlineError={inlineError}
          onClear={clearDates}
          setDateRange={setCustomRange}
        />
      ) : null}
    </>
  );
}

export function DashboardPeriodControls({ dateRange, setDateRange }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [customChosen, setCustomChosen] = useState(false);
  // Dates that are no preset came from the address or an earlier visit, so they are shown as well.
  const custom = customChosen || getDashboardPeriodPresetId(dateRange) === undefined;
  const summary = dashboardPeriodSummary(dateRange);
  const rangeError = getFilterDateRangeError(dateRange);
  const triggerLabel = `Period: ${summary}${rangeError ? ", check dates" : ""}`;
  const choice = {
    custom,
    dateRange,
    onCustom: () => setCustomChosen(true),
    onPreset: (range) => {
      setCustomChosen(false);
      setDateRange(range);
    },
    // Dates typed one after the other can pass through "none" or a preset; the boxes stay for that.
    setCustomRange: (range) => {
      setCustomChosen(true);
      setDateRange(range);
    },
  };
  const renderTrigger = (props) => (
    <Button
      {...props}
      aria-label={triggerLabel}
      className={`flex min-h-11 max-w-full items-center gap-2 rounded-lg border bg-white px-3.5 text-left text-sm ${
        rangeError
          ? "border-portal-danger text-portal-danger"
          : "border-portal-control text-brand-dark"
      }`}
      type="button"
    >
      <span className="font-semibold text-citius-blue">Period</span>
      <span className="min-w-0 truncate text-[length:var(--portal-meta-size)] text-brand-muted">
        {summary}
      </span>
      <ChevronDown
        aria-hidden
        className={`shrink-0 transition-transform duration-150 ease-[var(--portal-ease-out)] motion-reduce:transition-none ${mobileOpen ? "rotate-180" : ""}`}
        size={16}
      />
    </Button>
  );

  return (
    <>
      <div
        className="hidden min-h-11 flex-wrap items-center gap-x-4 gap-y-2.5 lg:flex"
        data-dashboard-period-desktop
      >
        <PeriodChoice {...choice} />
      </div>
      <div className="flex w-full lg:hidden" data-dashboard-period-mobile>
        <PortalPopover
          aria-label="dashboard period filters"
          className="portal-shell-surface w-[min(22rem,calc(100vw-2rem))] rounded-2xl"
          contentClassName="space-y-3 p-3"
          onOpenChange={setMobileOpen}
          open={mobileOpen}
          sideOffset={8}
          trigger={renderTrigger}
        >
          <PeriodChoice {...choice} inlineError />
        </PortalPopover>
      </div>
    </>
  );
}
