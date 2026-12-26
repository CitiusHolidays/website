import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { formatDisplayDate } from "@/lib/formatDate";

export type Trip = FunctionReturnType<typeof api.crm.staffTravel.list>["page"][number];

export const NO_JOB_CARD = "No Job Card";
export const HIDDEN_JOB_CARD = "Not shown to you";

/** The words for a Job Card this person may not open; nothing when the trip has none. */
export const hiddenJobCard = (trip: Pick<Trip, "jobCardHidden">) =>
  trip.jobCardHidden ? HIDDEN_JOB_CARD : null;

type TripGroupKey = "later" | "now" | "past" | "soon";
export type TravelView = "mine" | "team";

/** In reading order: who is away now comes first. */
const TRIP_GROUPS: readonly { key: TripGroupKey; label: string; tone: string }[] = [
  { key: "now", label: "Travelling now", tone: "blue" },
  { key: "soon", label: "Next 7 days", tone: "gray" },
  { key: "later", label: "Later", tone: "gray" },
  { key: "past", label: "Past and cancelled", tone: "gray" },
];
const DAYS_AHEAD = 7;

/** A trip with where it falls against today. */
export type ScheduledTrip = Trip & { group: TripGroupKey; when: { label: string; tone: string } };

function addDays(isoDate: string, days: number) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function tripGroup(trip: Trip, referenceDate: string, weekEnd: string): TripGroupKey {
  if (trip.status === "cancelled" || trip.endDate < referenceDate) {
    return "past";
  }
  if (trip.isCurrent || trip.startDate <= referenceDate) {
    return "now";
  }
  return trip.startDate <= weekEnd ? "soon" : "later";
}

function tripWhen(trip: Trip, group: TripGroupKey) {
  if (group === "past") {
    return { label: trip.status === "cancelled" ? "Cancelled" : "Past trip", tone: "gray" };
  }
  const { label, tone } = TRIP_GROUPS.find(({ key }) => key === group) ?? TRIP_GROUPS[0];
  return { label, tone };
}

/** Away now, then the coming trips by the day they start, then past trips with the latest first. */
export function scheduleTrips(trips: readonly Trip[], referenceDate: string): ScheduledTrip[] {
  const weekEnd = addDays(referenceDate, DAYS_AHEAD);
  const scheduled = trips.map((trip) => {
    const group = tripGroup(trip, referenceDate, weekEnd);
    return { ...trip, group, when: tripWhen(trip, group) };
  });
  return TRIP_GROUPS.flatMap(({ key }) =>
    scheduled
      .filter((trip) => trip.group === key)
      .sort((left, right) =>
        key === "past"
          ? right.startDate.localeCompare(left.startDate)
          : left.startDate.localeCompare(right.startDate)
      )
  );
}

/** Team travel never holds past or cancelled trips, so only "My trips" offers them. */
export function tripFilters(view: TravelView) {
  return [
    {
      field: "when",
      label: "When",
      options: [
        { label: "Any time", value: "" },
        ...TRIP_GROUPS.filter(({ key }) => view === "mine" || key !== "past").map(
          ({ key, label }) => ({ label, value: key })
        ),
      ],
    },
  ];
}

export const tripLabel = (trip: Trip) =>
  `${trip.personName}, ${trip.destination}, from ${formatDisplayDate(trip.startDate)}`;
