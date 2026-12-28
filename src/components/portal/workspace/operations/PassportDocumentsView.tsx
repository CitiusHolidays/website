"use client";

import { Loader2 } from "lucide-react";
import { useState } from "react";
import { type OptionalAction, QueryRowActions } from "@/components/portal/QueryRowActions";
import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { Button } from "@/components/ui/application-button";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { mayOpenPassportCheck } from "@/lib/portal/passportCheck";
import { deleteTravellerMessage } from "../portalOperationsHelpers";
import type { PassportDocumentsViewProps } from "../portalViewTypes";
import { DeleteTravellerButton } from "./DeleteTravellerButton";
import { PassportCheckDialog } from "./PassportCheckDialog";
import { type PassportNameScanJobCard, PassportNameScanModal } from "./PassportNameScanModal";
import { PassportUpload } from "./PassportUpload";
import { PASSPORT_CHECK_COLUMN, PASSPORT_COLUMNS } from "./passportColumns";
import { OPENS_IN_APP, passportScanUpload } from "./passportScan";
import { usePassportCheck } from "./usePassportCheck";
import { usePassportScans } from "./usePassportScans";

type PassportRow = NonNullable<PassportDocumentsViewProps["travellers"]>[number];
/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;
const NO_TRAVELLERS: PassportRow[] = [];
/** The check stands beside the scan's own status, for people who may open the passport. */
const CHECKER_COLUMNS = PASSPORT_COLUMNS.flatMap((column) =>
  column.id === "passport-scan-status" ? [column, PASSPORT_CHECK_COLUMN] : [column]
);

/** The Job Cards on screen, for the Passport Name Scan picker. The server re-checks each one. */
function scanJobCards(rows: PassportRow[]): PassportNameScanJobCard[] {
  const seen = new Map<string, PassportNameScanJobCard>();
  for (const row of rows) {
    if (row.jobCardId && !seen.has(row.jobCardId)) {
      seen.set(row.jobCardId, {
        id: row.jobCardId,
        label: [row.jobCode, row.clientName].filter(Boolean).join(" · ") || "Job Card",
      });
    }
  }
  return [...seen.values()].sort((left, right) => left.label.localeCompare(right.label));
}

function passportRowLabel(row: PassportRow) {
  return String(row.fullName);
}

function PassportRowActions({
  canManageTravellers,
  canManageVisa,
  canViewPassportScans,
  deleteItem,
  onCheck,
  onDeletePassport,
  onSelectUpload,
  onView,
  removeTraveller,
  row,
  viewingTravellerId,
}: {
  canManageTravellers: boolean;
  canManageVisa: boolean;
  canViewPassportScans: boolean;
  deleteItem: PassportDocumentsViewProps["deleteItem"];
  onCheck: (row: PassportRow) => Promise<void>;
  onDeletePassport: (travellerName: string, travellerId: string) => Promise<void>;
  onSelectUpload: (row: PassportRow) => void;
  onView: (travellerId: string) => Promise<void>;
  removeTraveller: PassportDocumentsViewProps["removeTraveller"];
  row: PassportRow;
  viewingTravellerId: string | null;
}) {
  const travellerId = String(row.id);
  const view = () => onView(travellerId);
  const deletePassport = () => onDeletePassport(String(row.fullName), travellerId);
  const selectUpload = () => onSelectUpload(row);
  const check = () => onCheck(row);
  const remove = () => {
    deleteItem(
      String(row.fullName),
      removeTraveller,
      { travellerId },
      { confirmMessage: deleteTravellerMessage(String(row.fullName), "passport") }
    );
  };
  const opensInApp = row.hasPassportScan && !canViewPassportScans;
  let passportAction: OptionalAction = null;
  if (row.hasPassportScan && canViewPassportScans) {
    passportAction = (
      <Button
        className="portal-small-btn inline-flex items-center gap-1"
        disabled={viewingTravellerId !== null}
        onClick={view}
        type="button"
      >
        {viewingTravellerId === travellerId ? (
          <>
            <Loader2 className="size-3 motion-safe:animate-spin" />
            Decrypting…
          </>
        ) : (
          "Decrypt & View"
        )}
      </Button>
    );
  } else if (!row.hasPassportScan && canManageVisa) {
    passportAction = (
      <Button className="portal-small-btn" onClick={selectUpload} type="button">
        {passportScanUpload(row)}
      </Button>
    );
  }

  return (
    <div className="flex items-center gap-2">
      {opensInApp ? (
        <span className="max-w-44 text-[length:var(--portal-meta-size)] text-brand-muted leading-[1.125rem]">
          {OPENS_IN_APP}
        </span>
      ) : null}
      <QueryRowActions
        label={String(row.fullName)}
        overflowActions={[
          canViewPassportScans && mayOpenPassportCheck(row) ? (
            <Button key="check" onClick={check} type="button">
              Check details
            </Button>
          ) : null,
          row.hasPassportScan && canViewPassportScans && canManageVisa ? (
            <Button
              className="portal-danger-btn"
              key="document"
              onClick={deletePassport}
              type="button"
            >
              Delete Document
            </Button>
          ) : null,
          canManageTravellers ? (
            <DeleteTravellerButton
              className="portal-danger-btn"
              fullName={String(row.fullName)}
              key="traveller"
              onClick={remove}
              type="button"
            />
          ) : null,
        ]}
        primaryAction={passportAction}
      />
    </div>
  );
}

export function PassportDocumentsView({
  canScanPassportNames,
  canViewPassportScans,
  travellers,
  has,
  generateUploadUrl,
  encryptAndStorePassport,
  getPassportDocument: _getPassportDocument,
  removePassport,
  deleteItem,
  deleteSelected,
  removeTraveller,
  removeManyTravellers,
  filtersActive = false,
}: PassportDocumentsViewProps) {
  const { current, openRecord } = useRecordDrawer();
  const [uploadTraveller, setUploadTraveller] = useState<PassportRow | null>(null);
  const [nameScanOpen, setNameScanOpen] = useState(false);
  const openNameScan = () => setNameScanOpen(true);
  const closeNameScan = () => setNameScanOpen(false);
  const { deleteScan, openScan, viewingTravellerId } = usePassportScans(removePassport);
  const passportCheck = usePassportCheck(travellers ?? NO_TRAVELLERS);
  const selectUploadTraveller = (row: PassportRow) => setUploadTraveller(row);
  const closeUpload = () => setUploadTraveller(null);
  const handleBulkDelete = async (ids: string[]) => {
    await deleteSelected(ids.length, "traveller", removeManyTravellers, () => ({
      travellerIds: ids,
    }));
    return true;
  };
  const canManageVisa = has(P.MANAGE_VISA);
  const canManageTravellers = has(P.MANAGE_TRAVELLERS);

  return (
    <div className="space-y-6">
      {canScanPassportNames ? (
        <div className="flex justify-end">
          <Button
            className="portal-small-btn border-brand-border bg-brand-light text-brand-dark hover:bg-brand-light/70"
            onClick={openNameScan}
            type="button"
          >
            Read passports from Google Drive
          </Button>
        </div>
      ) : null}
      <SelectableDataTable
        columns={[
          ...(canViewPassportScans ? CHECKER_COLUMNS : PASSPORT_COLUMNS),
          {
            id: "action",
            kind: "action",
            label: "Action",
            render: (row: PassportRow) => (
              <PassportRowActions
                canManageTravellers={canManageTravellers}
                canManageVisa={canManageVisa}
                canViewPassportScans={canViewPassportScans}
                deleteItem={deleteItem}
                onCheck={passportCheck.start}
                onDeletePassport={deleteScan}
                onSelectUpload={selectUploadTraveller}
                onView={openScan}
                removeTraveller={removeTraveller}
                row={row}
                viewingTravellerId={viewingTravellerId}
              />
            ),
          },
        ]}
        columnsId="passport"
        compact
        empty="No travellers on record."
        entityLabel="traveller"
        filtersActive={filtersActive}
        loadingRows={LOADING_ROWS}
        onBulkDelete={canManageTravellers ? handleBulkDelete : undefined}
        onOpenRow={(row, options) => openRecord({ id: String(row.id), kind: "passport" }, options)}
        openRowId={current?.kind === "passport" ? current.id : null}
        rowLabel={passportRowLabel}
        rows={travellers}
        selectable={canManageTravellers}
      />

      <PassportUpload
        encryptAndStorePassport={encryptAndStorePassport}
        generateUploadUrl={generateUploadUrl}
        onClose={closeUpload}
        traveller={uploadTraveller}
      />
      <PassportCheckDialog run={passportCheck} />
      {canScanPassportNames ? (
        <PassportNameScanModal
          jobCards={scanJobCards(travellers ?? [])}
          onClose={closeNameScan}
          open={nameScanOpen}
        />
      ) : null}
    </div>
  );
}
