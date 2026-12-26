import { formatDisplayDate } from "@/lib/formatDate";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import type { PortalTourManagerListRow } from "../portalViewTypes";
import { StatusBadge } from "../portalWorkspaceListUi";
import { Missing } from "../queryList/QueryCells";

/** The list of Tour Managers. A fact that is not there is null: a dash, or no line on a card. */
export const TOUR_MANAGER_COLUMNS: PortalGridColumn<PortalTourManagerListRow>[] = [
  {
    cellClassName: "font-medium",
    id: "name",
    kind: "identity",
    label: "Name",
    maxWidth: 220,
    render: (row) => row.name,
    sortValue: (row) => row.name,
  },
  {
    hideable: true,
    id: "current-tour",
    label: "Current Tour",
    maxWidth: 320,
    render: (row) => row.currentTour || <Missing>Available</Missing>,
    sortValue: (row) => row.currentTour || "",
  },
  {
    hideable: true,
    id: "job",
    label: "Job Card",
    render: (row) => row.jobCode || null,
    sortValue: (row) => row.jobCode || "",
  },
  {
    hideable: true,
    id: "calling",
    label: "Calling",
    render: (row) =>
      row.callingStatus ? <StatusBadge domain="calling" status={row.callingStatus} /> : null,
    sortValue: (row) => row.callingStatus || "",
  },
  {
    cellClassName: "tabular-nums",
    hideable: true,
    id: "available",
    label: "Available",
    render: (row) => (row.availabilityDate ? formatDisplayDate(row.availabilityDate) : null),
    sortValue: (row) => row.availabilityDate || "",
  },
  {
    id: "status",
    kind: "status",
    label: "Status",
    render: (row) => <StatusBadge domain="tourManager" status={row.status} />,
    sortValue: (row) => row.status || "",
  },
];

/** What a row and its open record put into the edit form. */
export function tourManagerFormFields(row: PortalTourManagerListRow) {
  return {
    entityId: String(row.id),
    jobCardId: row.jobCardId || "",
    notes: row.notes,
    paidBy: row.phone,
    reportingInstructions: row.reportingInstructions || "",
    staffEmail: row.email,
    staffId: row.staffId || "",
    tourManagerName: row.name,
    travelBatchId: row.travelBatchId || "",
    travelStartDate: row.availabilityDate,
  };
}
