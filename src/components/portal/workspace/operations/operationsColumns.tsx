import { formatDisplayDate } from "@/lib/formatDate";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import type {
  PortalHotelListRow,
  PortalTravellerListRow,
  PortalVisaListRow,
} from "../portalViewTypes";
import { StatusBadge } from "../portalWorkspaceListUi";

/**
 * The columns of the visa, hotel and rooming lists, one fact to each; the open record shows the same
 * ones. A missing fact is null: a dash in the table, no line on a phone card.
 */

export const VISA_COLUMNS: PortalGridColumn<PortalVisaListRow>[] = [
  {
    id: "traveller",
    kind: "identity",
    label: "Traveller",
    maxWidth: 200,
    render: (row) => (
      <span className="block font-medium md:truncate" title={row.travellerName}>
        {row.travellerName}
      </span>
    ),
    sortValue: (row) => row.travellerName,
  },
  {
    id: "job",
    label: "Job Card",
    render: (row) => row.jobCode,
    sortValue: (row) => row.jobCode,
  },
  {
    id: "status",
    kind: "status",
    label: "Status",
    render: (row) => <StatusBadge domain="visa" status={row.status} />,
    sortValue: (row) => row.status || "",
  },
  {
    hideable: true,
    id: "appointment",
    label: "Appointment",
    render: (row) => (row.appointmentDate ? formatDisplayDate(row.appointmentDate) : null),
    sortValue: (row) => row.appointmentDate || "",
  },
  {
    hideable: true,
    id: "hub",
    label: "Hub",
    render: (row) => row.travelHub || null,
    sortValue: (row) => row.travelHub || "",
  },
  {
    defaultHidden: true,
    id: "travel-batch",
    label: "Travel in Series",
    maxWidth: 200,
    render: (row) => row.travelBatchReference || row.travelBatchCode || null,
    sortValue: (row) => row.travelBatchReference || row.travelBatchCode || "",
  },
  {
    hideable: true,
    id: "notes",
    label: "Notes",
    maxWidth: 200,
    render: (row) => row.notes || null,
  },
];

export const HOTEL_COLUMNS: PortalGridColumn<PortalHotelListRow>[] = [
  {
    id: "hotel",
    kind: "identity",
    label: "Hotel",
    maxWidth: 188,
    render: (row) => (
      <span className="block font-medium md:truncate" title={row.name}>
        {row.name}
      </span>
    ),
    sortValue: (row) => row.name,
  },
  {
    id: "job",
    label: "Job Card",
    render: (row) => row.jobCode,
    sortValue: (row) => row.jobCode,
  },
  {
    hideable: true,
    id: "client",
    label: "Client",
    maxWidth: 146,
    render: (row) => row.clientName || null,
    sortValue: (row) => row.clientName || "",
  },
  {
    hideable: true,
    id: "city",
    label: "City",
    maxWidth: 120,
    render: (row) => row.city || null,
    sortValue: (row) => row.city || "",
  },
  {
    id: "check-in",
    label: "Check-in",
    render: (row) => (row.checkInDate ? formatDisplayDate(row.checkInDate) : null),
    sortValue: (row) => row.checkInDate || "",
  },
  {
    id: "check-out",
    label: "Check-out",
    render: (row) => (row.checkOutDate ? formatDisplayDate(row.checkOutDate) : null),
    sortValue: (row) => row.checkOutDate || "",
  },
  {
    hideable: true,
    id: "instructions",
    label: "Instructions",
    maxWidth: 130,
    render: (row) => row.specialInstructions || null,
  },
];

export const ROOMING_COLUMNS: PortalGridColumn<PortalTravellerListRow>[] = [
  {
    id: "name",
    kind: "identity",
    label: "Traveller",
    maxWidth: 200,
    render: (row) => (
      <span className="block font-medium md:truncate" title={row.fullName}>
        {row.fullName}
      </span>
    ),
    sortValue: (row) => row.fullName,
  },
  {
    id: "job",
    label: "Job Card",
    render: (row) => row.jobCode,
    sortValue: (row) => row.jobCode,
  },
  {
    id: "room-type",
    label: "Room Type",
    render: (row) => row.roomType || null,
    sortValue: (row) => row.roomType || "",
  },
  {
    hideable: true,
    id: "hotel-allocation",
    label: "Hotel Allocation",
    maxWidth: 200,
    render: (row) => row.hotelAllocation || null,
    sortValue: (row) => row.hotelAllocation || "",
  },
  {
    hideable: true,
    id: "food",
    label: "Food",
    render: (row) => row.foodPreference || null,
    sortValue: (row) => row.foodPreference || "",
  },
  {
    hideable: true,
    id: "special-requests",
    label: "Special Requests",
    maxWidth: 148,
    render: (row) => row.specialRequests || null,
  },
  {
    hideable: true,
    id: "hub",
    label: "Hub",
    render: (row) => row.travelHub || null,
    sortValue: (row) => row.travelHub || "",
  },
  {
    defaultHidden: true,
    id: "travel-batch",
    label: "Travel in Series",
    maxWidth: 200,
    render: (row) => row.travelBatchReference || row.travelBatchCode || null,
    sortValue: (row) => row.travelBatchReference || row.travelBatchCode || "",
  },
];

/** What a row and its open record put into the edit form. */
export function visaFormFields(row: PortalVisaListRow) {
  return {
    appointmentDate: row.appointmentDate,
    entityId: String(row.id),
    notes: row.notes,
    visaRecordId: String(row.id),
    visaStatus: row.status,
  };
}

export function hotelFormFields(row: PortalHotelListRow) {
  return {
    _linkedRecordId: row.jobCardId,
    _linkedRecordLabel: row.jobCode,
    checkInDate: row.checkInDate,
    checkOutDate: row.checkOutDate,
    city: row.city,
    entityId: String(row.id),
    hotelName: row.name,
    jobCardId: row.jobCardId,
    notes: row.specialInstructions,
  };
}
