import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import type { PortalSeatListRow } from "../../workspace/portalViewTypes";
import { seatFormFields } from "../../workspace/ticketing/ticketList/rowForms";
import type { MissingFact } from "../missingFact";
import type { RecordAction } from "../RecordDocument";
import { deleteRecordAction } from "../recordDelete";
import type { RecordWorkspace } from "../recordTypes";
import { rowIds } from "../useRecordRow";

export function seatListOrder(workspace: RecordWorkspace) {
  return rowIds(workspace.filteredSeats);
}

/** Edit and Delete, for those who have them in the row. */
export function seatActions(row: PortalSeatListRow, workspace: RecordWorkspace) {
  const { deleteItem, has, openModal, removeSeatAllocation } = workspace;
  if (!has(P.MANAGE_TICKETING)) {
    return { main: null, menu: [] };
  }
  const main: RecordAction = {
    id: "edit",
    label: "Edit seat",
    onSelect: () => openModal("seat", seatFormFields(row)),
  };
  const remove = deleteRecordAction({
    args: { seatAllocationId: String(row.id) },
    deleteItem,
    label: "Delete seat",
    name: `seat ${row.seatNumber}`,
    remove: removeSeatAllocation,
  });
  return { main, menu: [remove] };
}

/** What staff ask for next, the first one first. */
export function missingFacts(row: PortalSeatListRow): MissingFact[] {
  return [
    {
      actionLabel: "Choose traveller",
      id: "traveller",
      message: "The seat is assigned and has no traveller.",
      missing: row.status === "Assigned" && !row.travellerId,
    },
  ];
}
