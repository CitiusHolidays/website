import type {
  PortalPnrListRow,
  PortalSeatListRow,
  PortalTicketListRow,
} from "../../portalViewTypes";

const nameOf = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" - ");

/** The Traveller by name, for a form whose loaded list does not hold them. */
const savedTraveller = (row: PortalSeatListRow | PortalTicketListRow) => ({
  id: row.travellerId || "",
  label: row.travellerName ? nameOf(row.travellerName, row.jobCode) : "",
});

/** What a row and its open record put into the edit form. */
export function ticketFormFields(row: PortalTicketListRow) {
  return {
    _linkedRecordId: row.jobCardId,
    _linkedRecordLabel: row.jobCode,
    _savedPnr: { id: row.pnrId || "", label: row.pnrCode ? nameOf(row.pnrCode, row.route) : "" },
    _savedTraveller: savedTraveller(row),
    cabinClass: row.cabinClass,
    entityId: String(row.id),
    foodPreference: row.mealPreference,
    jobCardId: row.jobCardId,
    paymentType: row.paymentType,
    pnrId: row.pnrId || "",
    seatNumber: row.seatNumber,
    seatPreference: row.seatPreference,
    ticketNumber: row.ticketNumber,
    ticketStatus: row.ticketStatus,
    ticketType: row.ticketType,
    travellerId: row.travellerId || "",
  };
}

export function seatFormFields(row: PortalSeatListRow) {
  return {
    _linkedRecordId: row.jobCardId,
    _linkedRecordLabel: row.jobCode,
    _savedTraveller: savedTraveller(row),
    entityId: String(row.id),
    jobCardId: row.jobCardId,
    notes: row.notes,
    pnrId: row.pnrId || "",
    seatNumber: row.seatNumber,
    seatStatus: row.status,
    travellerId: row.travellerId || "",
  };
}

export function pnrFormFields(row: PortalPnrListRow) {
  return {
    _linkedRecordId: row.jobCardId,
    _linkedRecordLabel: row.jobCode,
    airline: row.airline,
    entityId: String(row.id),
    fareType: row.fareType,
    flightGroupId: row.flightGroupId || "",
    jobCardId: row.jobCardId,
    pnrCode: row.pnrCode,
    route: row.route,
    totalSeats: String(row.totalSeats ?? ""),
  };
}
