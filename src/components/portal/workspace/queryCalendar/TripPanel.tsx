"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { formatDisplayDate } from "@/lib/formatDate";
import type { CalendarDay } from "@/lib/portal/travelCalendar";
import { TripRow } from "./TravelAgenda";
import { TripStateChip } from "./TripStateChip";
import {
  type CalendarTrip,
  fullDayLabel,
  tripCount,
  tripDates,
  tripState,
  tripTitle,
} from "./tripPresentation";

export type PanelContent =
  | { day: CalendarDay<CalendarTrip>; incomplete: boolean; kind: "day" }
  | { fromDay?: string; heading: string; kind: "trip"; trip: CalendarTrip }
  | { kind: "text"; text: string };

function queryRecordHref(id: string) {
  const params = new URLSearchParams(window.location.search);
  params.set("open", "query");
  params.set("id", id);
  return `${window.location.pathname}?${params}`;
}

function BackButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      className="mb-2 -ml-2 inline-flex min-h-9 pointer-coarse:min-h-11 items-center gap-1.5 rounded-lg px-2 font-medium text-[length:var(--portal-meta-size)] text-citius-blue hover:bg-portal-accent-soft"
      onClick={onClick}
      type="button"
    >
      <ArrowLeft aria-hidden="true" size={14} />
      {children}
    </button>
  );
}

function TripDetails({ heading, trip }: { heading: string; trip: CalendarTrip }) {
  const stage = trip.leadStage || "Inquiry";
  const facts = [
    ["Query", trip.queryCode],
    ["Destination", trip.destination || "Destination TBD"],
    ["Travel dates", tripDates(trip)],
    ["Travellers", `${trip.paxCount} pax`],
    ["Type", trip.queryType || "Not recorded"],
    ["Sales owner", trip.salesOwnerName || "Unassigned"],
  ];
  const openInPlace = (event: { preventDefault: () => void }) => {
    // The dialog reads the address. Replacing it keeps Back leading out of the calendar.
    event.preventDefault();
    window.history.replaceState(null, "", queryRecordHref(trip.id));
  };
  return (
    <>
      <h3 className="font-heading font-semibold text-base text-brand-dark">{heading}</h3>
      <p className="mt-3 break-words font-semibold text-brand-dark text-sm">{tripTitle(trip)}</p>
      <dl className="mt-3 grid @sm:grid-cols-2 @xl:grid-cols-4 gap-x-4 gap-y-3">
        <div className="min-w-0">
          <dt className="text-brand-muted text-xs">Stage</dt>
          <dd className="mt-1 flex flex-wrap items-center gap-2 text-brand-dark text-sm">
            {tripState(trip).label === stage ? null : <span>{stage}</span>}
            <TripStateChip trip={trip} />
          </dd>
        </div>
        {facts.map(([term, value]) => (
          <div className="min-w-0" key={term}>
            <dt className="text-brand-muted text-xs">{term}</dt>
            <dd className="mt-0.5 break-words text-brand-dark text-sm tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <Link
        className="portal-outline-btn mt-5 @sm:w-auto w-full"
        href={queryRecordHref(trip.id)}
        onNavigate={openInPlace}
        prefetch={false}
      >
        Open query {trip.queryCode}
      </Link>
    </>
  );
}

function DayTrips({
  day,
  incomplete,
  onSelectTrip,
}: {
  day: CalendarDay<CalendarTrip>;
  incomplete: boolean;
  onSelectTrip: (trip: CalendarTrip) => void;
}) {
  return (
    <>
      <h3 className="font-heading font-semibold text-base text-brand-dark">
        {fullDayLabel(day.day)}
      </h3>
      <p className="mt-1 text-[length:var(--portal-meta-size)] text-brand-muted">
        {day.trips.length > 0
          ? tripCount(day.trips.length, incomplete)
          : "No trips shown on this day."}
      </p>
      {day.trips.length > 0 ? (
        <ul className="-mx-4 mt-3 -mb-4 divide-y divide-brand-border border-brand-border border-t">
          {day.trips.map((trip) => (
            <li key={trip.id}>
              <TripRow onSelect={onSelectTrip} selected={false} trip={trip} />
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

function PanelBody({
  content,
  onBackToDay,
  onSelectTrip,
}: {
  content: PanelContent;
  onBackToDay: (day: string) => void;
  onSelectTrip: (trip: CalendarTrip, fromDay: string) => void;
}) {
  if (content.kind === "text") {
    return <p className="text-brand-muted text-sm">{content.text}</p>;
  }
  if (content.kind === "day") {
    const selectFromDay = (trip: CalendarTrip) => onSelectTrip(trip, content.day.day);
    return (
      <DayTrips day={content.day} incomplete={content.incomplete} onSelectTrip={selectFromDay} />
    );
  }
  const { fromDay } = content;
  return (
    <>
      {fromDay ? (
        <BackButton onClick={() => onBackToDay(fromDay)}>
          All trips on {formatDisplayDate(fromDay)}
        </BackButton>
      ) : null}
      <TripDetails heading={content.heading} trip={content.trip} />
    </>
  );
}

export function TripPanel({
  content,
  onBackToCalendar,
  onBackToDay,
  onSelectTrip,
  panelRef,
  showBack,
}: {
  content: PanelContent;
  onBackToCalendar: () => void;
  onBackToDay: (day: string) => void;
  onSelectTrip: (trip: CalendarTrip, fromDay: string) => void;
  panelRef: RefObject<HTMLElement | null>;
  showBack: boolean;
}) {
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onBackToCalendar();
    }
  };
  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Escape anywhere in the panel returns to the calendar, beside its own controls.
    <aside
      aria-label="Trip details"
      className="min-w-0 scroll-mt-20 rounded-xl border border-brand-border bg-portal-panel focus:outline-none focus-visible:outline-2 focus-visible:outline-citius-blue"
      onKeyDown={handleKeyDown}
      ref={panelRef}
      tabIndex={-1}
    >
      {showBack ? (
        <div className="@4xl:hidden px-4 pt-3">
          <BackButton onClick={onBackToCalendar}>Back to calendar</BackButton>
        </div>
      ) : null}
      <div className="@container p-4">
        <PanelBody content={content} onBackToDay={onBackToDay} onSelectTrip={onSelectTrip} />
      </div>
    </aside>
  );
}
