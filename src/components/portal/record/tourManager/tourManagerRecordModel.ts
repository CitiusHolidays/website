import { tourManagerFormFields } from "../../workspace/operations/tourManagerColumns";
import type { PortalTourManagerListRow } from "../../workspace/portalViewTypes";
import type { RecordFact } from "../RecordSection";
import { editAndDelete } from "../recordDelete";
import type { RecordWorkspace } from "../recordTypes";
import { rowIds } from "../useRecordRow";

export function tourManagerListOrder(workspace: RecordWorkspace) {
  return rowIds(workspace.filteredTourManagers);
}

/** Facts the row holds but only its edit form shows, so only for those who may open that form. */
export function tourManagerContact(
  row: PortalTourManagerListRow,
  canAssign: boolean
): RecordFact[] {
  return canAssign
    ? [
        { id: "phone", label: "Phone", value: row.phone },
        { id: "email", label: "Email", value: row.email, wide: true },
      ]
    : [];
}

/** As with the contact facts: only for those who may open the edit form. */
export function tourManagerInstructions(
  row: PortalTourManagerListRow,
  canAssign: boolean
): RecordFact[] {
  return canAssign
    ? [
        {
          id: "reporting",
          label: "Reporting instructions",
          value: row.reportingInstructions,
          wide: true,
        },
        { id: "notes", label: "Notes", value: row.notes, wide: true },
      ]
    : [];
}

export function tourManagerActions(
  row: PortalTourManagerListRow,
  canAssign: boolean,
  { deleteItem, openModal, removeTourManager }: RecordWorkspace
) {
  return editAndDelete(canAssign, {
    args: { tourManagerId: String(row.id) },
    deleteItem,
    edit: () => openModal("tourManager", tourManagerFormFields(row)),
    name: row.name,
    noun: "tour manager",
    remove: removeTourManager,
  });
}
