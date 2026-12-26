import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { visaFormFields } from "../../workspace/operations/operationsColumns";
import type { PortalVisaListRow } from "../../workspace/portalViewTypes";
import { editAndDelete } from "../recordDelete";
import type { RecordWorkspace } from "../recordTypes";
import { rowIds } from "../useRecordRow";

export function visaListOrder(workspace: RecordWorkspace) {
  return rowIds(workspace.filteredVisas);
}

export function visaActions(row: PortalVisaListRow, workspace: RecordWorkspace) {
  const { deleteItem, has, openModal, removeVisa } = workspace;
  return editAndDelete(has(P.MANAGE_VISA), {
    args: { visaRecordId: String(row.id) },
    deleteItem,
    edit: () => openModal("visa", visaFormFields(row)),
    name: `${row.travellerName} visa`,
    noun: "visa record",
    remove: removeVisa,
  });
}
