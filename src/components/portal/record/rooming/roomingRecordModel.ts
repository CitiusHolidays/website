import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { deleteTravellerMessage } from "../../workspace/portalOperationsHelpers";
import type { PortalTravellerListRow } from "../../workspace/portalViewTypes";
import { deleteRecordAction } from "../recordDelete";
import type { RecordWorkspace } from "../recordTypes";
import { rowIds } from "../useRecordRow";

export function roomingListOrder(workspace: RecordWorkspace) {
  return rowIds(workspace.filteredRoomingTravellers);
}

/** Delete takes the whole traveller, as it does in the row, and says so. */
export function roomingActions(row: PortalTravellerListRow, workspace: RecordWorkspace) {
  const { deleteItem, has, removeTraveller } = workspace;
  return has(P.MANAGE_TRAVELLERS)
    ? [
        deleteRecordAction({
          args: { travellerId: String(row.id) },
          confirmMessage: deleteTravellerMessage(row.fullName, "rooming entry"),
          deleteItem,
          label: "Delete traveller",
          name: row.fullName,
          remove: removeTraveller,
        }),
      ]
    : [];
}
