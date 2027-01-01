"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { SkeletonMobileCards, SkeletonTable } from "@/components/motion-ui/skeleton";
import { usePortalFilterActions } from "@/components/portal/portalFilterActionsState";
import { ListEmptyState } from "@/components/portal/SelectableDataTable";
import { Button } from "@/components/ui/application-button";
import { flightDayText } from "@/lib/portal/bookingFlights";
import { filterEmptyMessage } from "@/lib/portal/listFilters";
import { usePortalColumnChoices } from "@/lib/portal/portalColumnChoices";
import type { PortalFlightItineraryGroup, PortalPnrListRow } from "../../portalViewTypes";
import { useActiveLocalReferenceDate } from "../../usePortalReferenceClock";
import { FLIGHT_GRID, FlightLineItem } from "./FlightLineItem";
import { type FlightDay, flightDays, flightLines, matchFlightLines } from "./flightLines";

const LOADING_ROWS = 12;
const COLUMN_LABELS = ["Time", "Flight", "Route", "Group", "Pax", "PNR status"];

function counted(count: number, one: string) {
  return `${count.toLocaleString("en-IN")} ${count === 1 ? one : `${one}s`}`;
}

function FlightDaySection({
  codesShown,
  entry,
  moreToLoad,
}: {
  codesShown: boolean;
  entry: FlightDay;
  moreToLoad: boolean;
}) {
  const heading = flightDayText(entry.day, entry.label);
  return (
    <section aria-label={heading} className="last:-mb-px">
      <div className="flex items-baseline gap-3 border-brand-border border-b bg-brand-light px-2.5 py-1.5">
        <h3 className="font-medium text-brand-dark text-sm tabular-nums">{heading}</h3>
        <span className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
          {counted(entry.lines.length, "flight")}
        </span>
      </div>
      <ul className="divide-y divide-brand-border border-brand-border border-b">
        {entry.lines.map((line) => (
          <FlightLineItem
            codesShown={codesShown}
            key={line.id}
            line={line}
            moreToLoad={moreToLoad}
          />
        ))}
      </ul>
    </section>
  );
}

/** Opens more of the schedule, and closes it again. */
function MoreButton({ onPress, open, what }: { onPress: () => void; open: boolean; what: string }) {
  return (
    <Button
      aria-expanded={open}
      className="portal-quiet-btn max-md:-ml-2.5"
      onClick={onPress}
      type="button"
    >
      {`${open ? "Hide" : "Show"} ${what}`}
      <ChevronDown aria-hidden className={open ? "rotate-180" : ""} size={15} />
    </Button>
  );
}

const CODES = "codes";

/** Flights before today wait behind a button; a search or filter shows its matches at once. */
function ScheduleDays({
  days,
  moreToLoad,
  showPast,
  summary,
}: {
  days: FlightDay[];
  moreToLoad: boolean;
  showPast: boolean;
  summary: string;
}) {
  const today = useActiveLocalReferenceDate(true);
  const [pastOpen, setPastOpen] = useState(false);
  const { choices, choose } = usePortalColumnChoices("flight-schedule");
  const codesShown = choices[CODES] === true;
  const isPast = (entry: FlightDay) => Boolean(entry.day) && entry.day < today;
  const past = days.filter(isPast);
  const pastVisible = showPast || pastOpen;
  const shown = pastVisible ? days : days.filter((entry) => !isPast(entry));
  const pastFlights = past.reduce((sum, entry) => sum + entry.lines.length, 0);
  const togglePast = () => setPastOpen((open) => !open);
  const toggleCodes = () => choose(CODES, !codesShown);
  return (
    <div>
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-6 gap-y-1 pb-3">
        <p
          className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums"
          role="status"
        >
          {summary}
        </p>
        <div className="flex flex-wrap items-center gap-x-4">
          {shown.length > 0 ? (
            <MoreButton onPress={toggleCodes} open={codesShown} what="codes and routes" />
          ) : null}
          {pastFlights > 0 && !showPast ? (
            <MoreButton
              onPress={togglePast}
              open={pastOpen}
              what={counted(pastFlights, "earlier flight")}
            />
          ) : null}
        </div>
      </div>
      {shown.length > 0 ? (
        <div className="overflow-hidden border-brand-border border-y md:rounded-xl md:border">
          <div
            aria-hidden
            className={`${FLIGHT_GRID} hidden border-brand-border border-b px-2.5 py-2.5 font-medium text-[length:var(--portal-meta-size)] text-brand-muted md:grid`}
          >
            {COLUMN_LABELS.map((label) => (
              <span className={label === "Pax" ? "text-right" : ""} key={label}>
                {label}
              </span>
            ))}
          </div>
          {shown.map((entry) => (
            <FlightDaySection
              codesShown={codesShown}
              entry={entry}
              key={entry.label}
              moreToLoad={moreToLoad}
            />
          ))}
        </div>
      ) : (
        <ListEmptyState label="No flights from today on." />
      )}
    </div>
  );
}

/** Every imported flight by day, one line each. */
export function FlightSchedule({
  filtersActive,
  groups,
  pnrs,
  search,
  status,
}: {
  filtersActive: boolean;
  groups: PortalFlightItineraryGroup[] | undefined;
  /** Every loaded PNR, not the filtered ones: they give the lines their passengers and state. */
  pnrs: readonly PortalPnrListRow[];
  search: string;
  status: string;
}) {
  const { clearAllFilters, moreToLoad = false, rowsUpdating = false } = usePortalFilterActions();
  if (!groups) {
    return (
      <>
        <div className="md:hidden">
          <SkeletonMobileCards />
        </div>
        <div className="hidden md:block">
          <SkeletonTable columnCount={COLUMN_LABELS.length} rowCount={LOADING_ROWS} />
        </div>
      </>
    );
  }
  const lines = matchFlightLines(flightLines(groups, pnrs), { search, status });
  if (lines.length === 0) {
    return (
      <ListEmptyState
        label={
          filtersActive && moreToLoad
            ? "Nothing in the flights loaded so far matches. Load more records to keep looking, or clear the filters."
            : filterEmptyMessage({
                defaultMessage: "No flight itinerary imported yet.",
                filtersActive,
              })
        }
        onClear={filtersActive ? clearAllFilters : undefined}
      />
    );
  }
  // Paging already belongs to the filter on its way, so kept flights are never called the whole list.
  const partial = moreToLoad || rowsUpdating;
  const amount = counted(lines.length, "flight");
  const coverage = counted(groups.length, "group");
  return (
    <div className={rowsUpdating ? "portal-waiting" : undefined}>
      <ScheduleDays
        days={flightDays(lines)}
        moreToLoad={partial}
        showPast={filtersActive}
        summary={
          partial
            ? `${amount} in the ${coverage} loaded so far.${moreToLoad ? " Load more records to see the rest." : ""}`
            : `${amount} in ${coverage}`
        }
      />
    </div>
  );
}
