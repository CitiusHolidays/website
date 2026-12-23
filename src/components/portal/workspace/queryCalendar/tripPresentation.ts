import type { api } from "@convex/_generated/api";
import {
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleEllipsis,
  CircleX,
  type LucideIcon,
  TriangleAlert,
} from "lucide-react";
import { formatDisplayDate } from "@/lib/formatDate";

export type CalendarTrip = (typeof api.crm.queries.travelCalendar)["_returnType"]["rows"][number];

interface TripState {
  icon: LucideIcon;
  iconClassName: string;
  /** The words shown for the state. */
  label: string;
  surfaceClassName: string;
}

const NEUTRAL_SURFACE = "border-brand-border bg-portal-canvas";
const CHANGE_NEEDED: TripState = {
  icon: TriangleAlert,
  iconClassName: "text-portal-attention",
  label: "Change needed",
  surfaceClassName: "border-portal-attention-line bg-portal-attention-soft",
};
const STAGE_STATES = new Map<string, TripState>(
  [
    {
      icon: CircleDashed,
      iconClassName: "text-brand-muted",
      label: "Inquiry",
      surfaceClassName: NEUTRAL_SURFACE,
    },
    {
      icon: CircleDot,
      iconClassName: "text-brand-muted",
      label: "Proposal",
      surfaceClassName: NEUTRAL_SURFACE,
    },
    {
      icon: CircleEllipsis,
      iconClassName: "text-brand-muted",
      label: "Negotiation",
      surfaceClassName: NEUTRAL_SURFACE,
    },
    {
      icon: CircleCheck,
      iconClassName: "text-portal-success",
      label: "Confirmation",
      surfaceClassName: "border-portal-success-line bg-portal-success-soft",
    },
    {
      icon: CircleX,
      iconClassName: "text-portal-danger",
      label: "Lost",
      surfaceClassName: "border-portal-danger-line bg-portal-danger-soft",
    },
  ].map((state) => [state.label, state])
);
const CHANGE_STATUSES = new Set(["Change in destination", "Date/Destination Change Required"]);

/** The Lead stage, unless Sales or Contracting asked for a new date or destination. */
export function tripState(trip: CalendarTrip): TripState {
  const stage = trip.leadStage || "Inquiry";
  if (
    stage !== "Lost" &&
    [trip.salesStatus, trip.contractingStatus].some((status) => CHANGE_STATUSES.has(status ?? ""))
  ) {
    return CHANGE_NEEDED;
  }
  return (
    STAGE_STATES.get(stage) ?? {
      icon: CircleDashed,
      iconClassName: "text-brand-muted",
      label: stage,
      surfaceClassName: NEUTRAL_SURFACE,
    }
  );
}

/** The states in these trips, once each, for the key under the calendar. */
export function tripStatesIn(trips: readonly CalendarTrip[]) {
  return [...new Map(trips.map(tripState).map((state) => [state.label, state])).values()];
}

export function tripTitle(trip: CalendarTrip) {
  return trip.clientName || trip.destination || trip.queryCode;
}

export function tripDates({ firstDay, lastDay }: CalendarTrip) {
  return firstDay === lastDay
    ? formatDisplayDate(firstDay)
    : `${formatDisplayDate(firstDay)} to ${formatDisplayDate(lastDay)}`;
}

export function tripName(trip: CalendarTrip) {
  return [
    tripTitle(trip),
    trip.destination || "Destination TBD",
    `${trip.paxCount} pax`,
    tripState(trip).label,
    tripDates(trip),
  ].join(", ");
}

/** A count of an incomplete answer says "shown", so that 0 never reads as "there are none". */
export const tripCount = (count: number, incomplete: boolean) =>
  `${count} ${count === 1 ? "trip" : "trips"}${incomplete ? " shown" : ""}`;

const calendarText = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
  return (day: string) => format.format(new Date(day));
};
/** "December 2026" from any day of the month or from the month itself. */
export const monthLabel = calendarText({ month: "long", year: "numeric" });
/** "Thursday 3 December" */
export const dayLabel = calendarText({ day: "numeric", month: "long", weekday: "long" });
/** "Thursday 3 December 2026" */
export const fullDayLabel = calendarText({
  day: "numeric",
  month: "long",
  weekday: "long",
  year: "numeric",
});
