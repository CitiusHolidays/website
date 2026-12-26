"use client";

import { type SyntheticEvent, useId, useState } from "react";
import { Skeleton } from "@/components/motion-ui/skeleton";
import { PortalDateRangeFilter } from "@/components/portal/PortalDateRangeFilter";
import { PortalListFilters } from "@/components/portal/PortalListFilters";
import { PortalPageSearchField } from "@/components/portal/PortalPageSearchField";
import { usePortalFilterActions } from "@/components/portal/portalFilterActionsState";
import { ListEmptyState } from "@/components/portal/SelectableDataTable";
import { Button } from "@/components/ui/application-button";
import { groupByDay, timeOfDay } from "@/lib/portal/dayGroups";
import { getViewFilterSearchKeys } from "@/lib/portal/listFilterConfig";
import { filterEmptyMessage } from "@/lib/portal/listFilters";
import type { ActivityLogControls, PortalActivityRow } from "../portalViewTypes";

const ACTIVITY_SEARCH_KEYS = getViewFilterSearchKeys("activity");
const LOADING_ROWS = ["first", "second", "third", "fourth"];

function ActivityLogEntry({ row }: { row: PortalActivityRow }) {
  const time = timeOfDay(row.createdAt);
  return (
    <li className="flex items-baseline gap-4 py-2.5 text-sm">
      <span className="min-w-0 flex-1 break-words text-brand-dark">
        {row.message}
        {row.actorName ? (
          <span className="block text-[length:var(--portal-meta-size)] text-brand-muted md:hidden">
            {row.actorName}
          </span>
        ) : null}
      </span>
      {row.actorName ? (
        <span
          className="hidden w-48 shrink-0 truncate text-brand-muted md:block"
          title={row.actorName}
        >
          {row.actorName}
        </span>
      ) : null}
      {time ? (
        <time
          className="w-10 shrink-0 text-right text-brand-muted text-xs tabular-nums"
          dateTime={row.createdAt}
        >
          {time}
        </time>
      ) : null}
    </li>
  );
}

/** The log as the server sends it, newest first, under one heading a day. */
function ActivityLogRows({ log }: { log: ActivityLogControls }) {
  const idPrefix = useId();
  const [openedAt] = useState(() => Date.now());
  if (log.rows.length === 0 && log.pagination?.awaitingRows) {
    return (
      <div aria-busy="true" className="space-y-4 py-4">
        {LOADING_ROWS.map((row) => (
          <Skeleton className="h-5" key={row} />
        ))}
      </div>
    );
  }
  if (log.rows.length === 0) {
    return (
      <div className="mt-4">
        <ListEmptyState
          label={filterEmptyMessage({
            defaultMessage: "No activity recorded yet.",
            filtersActive: log.filtersActive,
          })}
        />
      </div>
    );
  }
  return groupByDay(log.rows, new Date(openedAt)).map((day) => {
    const headingId = `${idPrefix}-${day.key}`;
    return (
      <section aria-labelledby={headingId} key={day.key}>
        <h3 className="pt-4 pb-1 font-semibold text-brand-muted text-xs" id={headingId}>
          {day.label}
        </h3>
        <ul className="divide-y divide-brand-border border-brand-border border-b">
          {day.items.map((row) => (
            <ActivityLogEntry key={row.id} row={row} />
          ))}
        </ul>
      </section>
    );
  });
}

function activityLogCountLine({
  canLoadMore,
  filtersActive,
  loadedCount,
  matchCount,
}: {
  canLoadMore: boolean;
  filtersActive: boolean;
  loadedCount: number;
  matchCount: number;
}) {
  if (filtersActive) {
    return `${matchCount} of ${loadedCount} ${canLoadMore ? "loaded " : ""}entries match`;
  }
  if (loadedCount === 1) {
    return "1 entry loaded";
  }
  return canLoadMore ? `${loadedCount} entries loaded` : `All ${loadedCount} entries loaded`;
}

function ShownActivityLogRows({ log }: { log: ActivityLogControls }) {
  const { rowsUpdating } = usePortalFilterActions();
  return (
    <div className={rowsUpdating ? "portal-waiting" : undefined}>
      <ActivityLogRows log={log} />
    </div>
  );
}

export function ActivityLogSection({ log }: { log: ActivityLogControls }) {
  // Active filters keep the log visible until the reader opens or closes it themselves.
  const [toggledOpen, setToggledOpen] = useState<boolean | null>(null);
  const open = toggledOpen ?? log.filtersActive;
  const handleToggle = (event: SyntheticEvent<HTMLDetailsElement>) => {
    setToggledOpen(event.currentTarget.open);
  };
  const loadedCount = log.pagination?.loadedCount ?? log.rows.length;
  const awaiting = log.pagination?.awaitingRows;
  const canLoadMore = Boolean(log.pagination?.canLoadMore || log.pagination?.isLoadingMore);
  return (
    <details
      className="min-w-0 border-brand-border border-t pt-3"
      onToggle={handleToggle}
      open={open}
    >
      <summary className="cursor-pointer py-2 text-sm max-md:py-3">
        <span className="font-heading font-semibold text-base text-brand-dark">Activity log</span>
        <span className="ms-2 text-[length:var(--portal-meta-size)] text-brand-muted">
          Everyone's changes across the workspace
        </span>
      </summary>
      {open ? (
        <div className="mt-2">
          <div className="flex min-w-0 flex-wrap items-start gap-2 border-brand-border border-b pb-3">
            <PortalPageSearchField
              label="Search activity log"
              placeholder="Search"
              searchInput={log.searchInput}
              wrapperClassName="min-w-0 flex-1 sm:max-w-72"
            />
            <PortalDateRangeFilter
              dateRange={log.dateRange}
              inlineError
              setDateRange={log.setDateRange}
            />
            <PortalListFilters
              config={log.filterConfig}
              onChange={log.setFilter}
              rows={log.filterRows}
              search={log.search}
              searchKeys={ACTIVITY_SEARCH_KEYS}
              values={log.filters}
              view="activity"
            />
            {log.filtersActive ? (
              <Button
                className="portal-small-btn h-11 shrink-0 whitespace-nowrap bg-white"
                onClick={log.clearFilters}
                type="button"
              >
                Clear filters
              </Button>
            ) : null}
          </div>
          <ShownActivityLogRows log={log} />
          <div className="flex flex-wrap items-center justify-center gap-3 pt-4">
            <span
              aria-live="polite"
              className="text-brand-muted text-xs tabular-nums"
              role="status"
            >
              {awaiting
                ? null
                : activityLogCountLine({
                    canLoadMore,
                    filtersActive: log.filtersActive,
                    loadedCount,
                    matchCount: log.rows.length,
                  })}
            </span>
            {canLoadMore ? (
              <Button
                aria-busy={log.pagination?.isLoadingMore || undefined}
                className="portal-small-btn bg-white"
                disabled={log.pagination?.isLoadingMore}
                onClick={log.pagination?.loadMore}
                type="button"
              >
                {log.pagination?.isLoadingMore ? "Loading more…" : "Load more entries"}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </details>
  );
}
