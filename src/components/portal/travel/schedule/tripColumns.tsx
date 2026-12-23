import { Badge } from "@/components/portal/workspace/portalWorkspaceListUi";
import { formatDisplayDate } from "@/lib/formatDate";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import { TripJobCardLink } from "./TripJobCardLink";
import { hiddenJobCard, type ScheduledTrip } from "./trips";

export const TRIP_COLUMNS: PortalGridColumn<ScheduledTrip>[] = [
  {
    cellClassName: "font-medium",
    id: "person",
    kind: "identity",
    label: "Person",
    maxWidth: 140,
    render: (trip) => trip.personName,
    sortValue: (trip) => trip.personName,
  },
  {
    id: "destination",
    label: "Destination",
    render: (trip) => trip.destination,
    sortValue: (trip) => trip.destination,
    width: 128,
  },
  {
    id: "dates",
    label: "Dates",
    render: (trip) => (
      <span className="block whitespace-nowrap tabular-nums">
        <span className="block leading-5">{formatDisplayDate(trip.startDate)}</span>
        <span className="block text-[length:var(--portal-meta-size)] text-brand-muted leading-4">
          to {formatDisplayDate(trip.endDate)}
        </span>
      </span>
    ),
    sortValue: (trip) => trip.startDate,
  },
  {
    hideable: true,
    id: "when",
    kind: "status",
    label: "When",
    render: (trip) => <Badge label={trip.when.label} tone={trip.when.tone} />,
  },
  {
    hideable: true,
    id: "job-card",
    label: "Job Card",
    render: (trip) =>
      trip.jobCardId ? (
        <TripJobCardLink
          className="inline-flex min-h-9 items-center text-[length:var(--portal-meta-size)] max-md:-mt-2.5 max-md:min-h-11"
          trip={trip}
        />
      ) : (
        hiddenJobCard(trip)
      ),
    sortValue: (trip) => trip.jobCode,
  },
];
