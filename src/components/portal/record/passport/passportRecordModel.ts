import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { mayOpenPassportCheck, shownPassportCheck } from "@/lib/portal/passportCheck";
import { canViewPassportScansInWorkspace } from "@/lib/portal/permissions";
import { PASSPORT_CHECK_COLUMN } from "../../workspace/operations/passportColumns";
import { OPENS_IN_APP, passportScanUpload } from "../../workspace/operations/passportScan";
import { deleteTravellerMessage } from "../../workspace/portalOperationsHelpers";
import type { PortalPassportTravellerRow } from "../../workspace/portalViewTypes";
import { columnFacts } from "../columnFacts";
import type { RecordAction } from "../RecordDocument";
import type { RecordFact } from "../RecordSection";
import { deleteRecordAction } from "../recordDelete";
import type { RecordWorkspace } from "../recordTypes";
import { rowIds } from "../useRecordRow";

export function passportListOrder(workspace: RecordWorkspace) {
  return rowIds(workspace.filteredPassportTravellers);
}

/** Whether a scan is stored, which the list tells only through the action it offers. */
export function passportScanFact(
  row: PortalPassportTravellerRow,
  { access }: Pick<RecordWorkspace, "access">
): RecordFact {
  const stored = canViewPassportScansInWorkspace(access) ? "Uploaded" : OPENS_IN_APP;
  return { id: "scan", label: "Scan", value: row.hasPassportScan ? stored : "Not uploaded" };
}

/** Where the check of the details stands, for people who may open the passport. Nothing where there is none. */
export function passportCheckFacts(
  row: PortalPassportTravellerRow,
  { access }: Pick<RecordWorkspace, "access">
) {
  return canViewPassportScansInWorkspace(access) && shownPassportCheck(row)
    ? columnFacts([PASSPORT_CHECK_COLUMN], row, [PASSPORT_CHECK_COLUMN.id])
    : [];
}

/** The row's actions, by the row's own rules. */
export function passportActions(
  row: PortalPassportTravellerRow,
  { access, deleteItem, has, removeTraveller }: RecordWorkspace,
  scan: {
    check: () => Promise<void>;
    deleteScan: (travellerName: string, travellerId: string) => Promise<void>;
    openScan: (travellerId: string) => Promise<void>;
    upload: () => void;
  }
) {
  const travellerId = String(row.id);
  const canView = Boolean(row.hasPassportScan) && canViewPassportScansInWorkspace(access);
  let main: RecordAction | null = null;
  if (canView) {
    main = {
      id: "view",
      label: "Decrypt & View",
      onSelect: () => scan.openScan(travellerId),
      pendingLabel: "Decrypting…",
    };
  } else if (!row.hasPassportScan && has(P.MANAGE_VISA)) {
    main = { id: "upload", label: passportScanUpload(row), onSelect: scan.upload };
  }
  const menu: RecordAction[] = [];
  if (canViewPassportScansInWorkspace(access) && mayOpenPassportCheck(row)) {
    menu.push({ id: "check", label: "Check details", onSelect: scan.check });
  }
  if (canView && has(P.MANAGE_VISA)) {
    menu.push({
      danger: true,
      id: "delete-scan",
      label: "Delete Document",
      onSelect: () => scan.deleteScan(row.fullName, travellerId),
    });
  }
  if (has(P.MANAGE_TRAVELLERS)) {
    menu.push(
      deleteRecordAction({
        args: { travellerId },
        confirmMessage: deleteTravellerMessage(row.fullName, "passport"),
        deleteItem,
        label: "Delete traveller",
        name: row.fullName,
        remove: removeTraveller,
      })
    );
  }
  return { main, menu };
}
