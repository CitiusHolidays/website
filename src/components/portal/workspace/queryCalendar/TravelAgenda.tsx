"use client";

import type { AgendaGroup } from "@/lib/portal/travelCalendar";
import { TripStateChip } from "./TripStateChip";
import { type CalendarTrip, dayLabel, tripDates, tripTitle } from "./tripPresentation";

export function TripRow({
  onSelect,
  selected,
  trip,
}: {
  onSelect: (trip: CalendarTrip) => void;
  selected: boolean;
  trip: CalendarTrip;
}) {
  const select = () => onSelect(trip);
  return (
    <button
      aria-pressed={selected}
      className={`flex min-h-11 w-full flex-col gap-1 px-3 py-2.5 text-left hover:bg-portal-canvas ${
        selected ? "bg-portal-accent-soft" : ""
      }`}
      onClick={select}
      type="button"
    >
      <span className="flex items-start justify-between gap-2">
        <span className="min-w-0 break-words font-medium text-brand-dark text-sm">
          {tripTitle(trip)}
        </span>
        <TripStateChip trip={trip} />
      </span>
      <span className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
        {trip.destination || "Destination TBD"} · {trip.paxCount} pax
        <br />
        {tripDates(trip)}
      </span>
    </button>
  );
}

/** The month as a list, where a grid of seven days would be too narrow to read. */
export function TravelAgenda({
  groups,
  label,
  onSelectTrip,
  selectedId,
  today,
}: {
  groups: AgendaGroup<CalendarTrip>[];
  label: string;
  onSelectTrip: (trip: CalendarTrip) => void;
  selectedId: string | undefined;
  today: string;
}) {
  return (
    <ol aria-label={`Trips by travel date, ${label}`} className="divide-y divide-brand-border">
      {groups.map((group) => (
        <li key={group.day ?? "earlier"}>
          <h4 className="bg-portal-canvas px-3 py-2 font-medium text-[length:var(--portal-meta-size)] text-brand-dark">
            {group.day ? dayLabel(group.day) : `Already travelling when ${label} begins`}
            {group.day === today ? " (today)" : ""}
          </h4>
          <ul className="divide-y divide-brand-border">
            {group.trips.map((trip) => (
              <li key={trip.id}>
                <TripRow onSelect={onSelectTrip} selected={trip.id === selectedId} trip={trip} />
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}
