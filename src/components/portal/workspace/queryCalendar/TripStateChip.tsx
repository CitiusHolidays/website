import { type CalendarTrip, tripState } from "./tripPresentation";

export function TripStateChip({ trip }: { trip: CalendarTrip }) {
  const { icon: Icon, iconClassName, label, surfaceClassName } = tripState(trip);
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-medium text-brand-dark text-xs ${surfaceClassName}`}
    >
      <Icon aria-hidden="true" className={iconClassName} size={13} />
      {label}
    </span>
  );
}
