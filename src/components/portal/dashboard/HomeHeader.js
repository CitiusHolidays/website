"use client";

import { DashboardPeriodControls } from "./DashboardPeriodControls";
import { DashboardQuickActions } from "./DashboardQuickActions";
import { getDashboardGreeting } from "./dashboardGreeting";
import { formatDataAsOf, formatPeriodLabel, isSummaryStale } from "./utils";

/**
 * How old the figures are, and their period, only while that matters: the data is stale or a total
 * is cut or does not follow the period. The line keeps its place when it is empty, so nothing below it moves.
 */
function DataAge({ dateRange, generatedAt, limited, showPeriod }) {
  const asOf = formatDataAsOf(generatedAt);
  const stale = isSummaryStale(generatedAt);
  return (
    <p
      className={`min-h-5 text-[length:var(--portal-meta-size)] ${stale ? "text-portal-attention" : "text-brand-muted"}`}
    >
      {asOf && (stale || limited) ? (
        <>
          Data as of {asOf}
          {/* On a narrower window the period control just below says it, and this stays one line. */}
          {showPeriod ? (
            <span className="max-xl:hidden"> · Period: {formatPeriodLabel(dateRange)}</span>
          ) : null}
          {stale ? " · refresh for latest" : null}
        </>
      ) : null}
    </p>
  );
}

export function HomeHeader({
  dateRange,
  displayName,
  generatedAt,
  has,
  openModal,
  limited,
  personaId,
  setDateRange,
  showPeriod,
}) {
  return (
    <header className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-heading font-semibold text-[length:var(--portal-page-title-size)] text-brand-dark">
            {getDashboardGreeting({ displayName })}
          </h2>
          <DataAge
            dateRange={dateRange}
            generatedAt={generatedAt}
            limited={limited}
            showPeriod={showPeriod}
          />
        </div>
        <DashboardQuickActions has={has} openModal={openModal} personaId={personaId} />
      </div>
      {showPeriod ? (
        <DashboardPeriodControls dateRange={dateRange} setDateRange={setDateRange} />
      ) : null}
    </header>
  );
}
