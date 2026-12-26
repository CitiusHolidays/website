import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { hotelFormFields } from "../../workspace/operations/operationsColumns";
import type { PortalHotelListRow } from "../../workspace/portalViewTypes";
import { editAndDelete } from "../recordDelete";
import type { RecordWorkspace } from "../recordTypes";
import { rowIds } from "../useRecordRow";

export function hotelListOrder(workspace: RecordWorkspace) {
  return rowIds(workspace.filteredHotels);
}

export function hotelActions(row: PortalHotelListRow, workspace: RecordWorkspace) {
  const { deleteItem, has, openModal, removeHotel } = workspace;
  return editAndDelete(has(P.MANAGE_OPERATIONS), {
    args: { hotelId: String(row.id) },
    deleteItem,
    edit: () => openModal("hotel", hotelFormFields(row)),
    name: row.name,
    noun: "hotel",
    remove: removeHotel,
  });
}
