import { formatDisplayDate } from "@/lib/formatDate";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { getTicketAttention } from "@/lib/portal/ticketListPresentation";
import type { PortalTicketListRow } from "../../workspace/portalViewTypes";
import { ticketFormFields } from "../../workspace/ticketing/ticketList/rowForms";
import {
  flightOf,
  jobCardsById,
  ticketTravelDate,
} from "../../workspace/ticketing/ticketList/ticketFacts";
import type { MissingFact } from "../missingFact";
import type { RecordAction, RecordChip } from "../RecordDocument";
import type { RecordFact } from "../RecordSection";
import { deleteRecordAction } from "../recordDelete";
import type { RecordWorkspace } from "../recordTypes";
import { rowIds } from "../useRecordRow";

/** The dashboard lists its own newest tickets; every other page the ones of All Tickets. */
export function ticketListOrder(workspace: RecordWorkspace) {
  return rowIds(
    workspace.view === "ticketing"
      ? workspace.ticketDashboard?.preview
      : workspace.filteredAllTickets
  );
}

export function ticketChips(row: PortalTicketListRow): RecordChip[] {
  return [
    { id: "flight", label: flightOf(row) },
    { id: "job", label: row.jobCode },
    { id: "type", label: row.ticketType },
  ].filter((chip) => chip.label);
}

export function ticketFacts(row: PortalTicketListRow): RecordFact[] {
  return [
    { id: "number", label: "Ticket number", value: row.ticketNumber },
    { id: "type", label: "Type", value: row.ticketType },
    { id: "class", label: "Class", value: row.cabinClass || "Economy" },
    { id: "payment", label: "Payment type", value: row.paymentType },
    { id: "seat", label: "Seat", value: row.seatNumber },
    { id: "preference", label: "Seat preference", value: row.seatPreference },
    { id: "meal", label: "Food preference", value: row.mealPreference },
    { id: "progress", label: "Progress", value: getTicketAttention(row.ticketStatus).label },
  ];
}

/** Left out for staff who may not read Job Cards, and on a page that did not load them. */
export function travelDateFacts(
  row: PortalTicketListRow,
  { has, jobCards }: Pick<RecordWorkspace, "has" | "jobCards">
): RecordFact[] {
  if (!(has(P.VIEW_JOB_CARDS) && jobCards)) {
    return [];
  }
  const { date, instead } = ticketTravelDate(row, jobCardsById(jobCards));
  return [
    { id: "date", label: "Travel date", value: date ? formatDisplayDate(date) : (instead ?? "") },
  ];
}

/** Edit and Delete, for those who have them in the row. */
export function ticketActions(row: PortalTicketListRow, workspace: RecordWorkspace) {
  const { deleteItem, has, openModal, removeTicket } = workspace;
  if (!has(P.MANAGE_TICKETING)) {
    return { main: null, menu: [] };
  }
  const main: RecordAction = {
    id: "edit",
    label: "Edit ticket",
    onSelect: () => openModal("ticket", ticketFormFields(row)),
  };
  const remove = deleteRecordAction({
    args: { ticketId: String(row.id) },
    deleteItem,
    label: "Delete ticket",
    name: row.ticketNumber || "ticket",
    remove: removeTicket,
  });
  return { main, menu: [remove] };
}

/** What staff ask for next, the first one first. */
export function missingFacts(row: PortalTicketListRow): MissingFact[] {
  return [
    {
      actionLabel: "Add ticket number",
      id: "number",
      message: "The ticket is issued and has no number.",
      missing: row.ticketStatus === "Issued" && !row.ticketNumber,
    },
    {
      actionLabel: "Choose traveller",
      id: "traveller",
      message: "No traveller is on this ticket yet.",
      missing: !row.travellerId,
    },
  ];
}
