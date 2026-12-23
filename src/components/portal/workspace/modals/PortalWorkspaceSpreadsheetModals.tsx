"use client";

import dynamic from "next/dynamic";
import { PortalDialogOpenings } from "@/components/portal/PortalDialogPresence";
import { SPREADSHEET_MODALS, type SpreadsheetModalId } from "@/lib/portal/workspaceContract";
import type { PortalSpreadsheetModalWorkspaceSlice } from "./portalSpreadsheetModalTypes";
import {
  PASSENGER_EXPORT_MODAL_CONFIGS,
  PASSENGER_IMPORT_MODAL_CONFIGS,
} from "./spreadsheetModalConfigs";

export type { PortalSpreadsheetModalWorkspaceSlice } from "./portalSpreadsheetModalTypes";

const CommercialFilesModal = dynamic(
  () => import("./CommercialFilesModal").then((module) => module.CommercialFilesModal),
  { ssr: false }
);
const TravelBatchEntityModalBridge = dynamic(
  () =>
    import("../TravelBatchEntityModalBridge").then((module) => module.TravelBatchEntityModalBridge),
  { ssr: false }
);
const PassengerImportModal = dynamic(
  () => import("./PassengerImportModal").then((module) => module.PassengerImportModal),
  { ssr: false }
);
const FlightImportModal = dynamic(
  () => import("./FlightImportModal").then((module) => module.FlightImportModal),
  { ssr: false }
);
const PassengerExportModal = dynamic(
  () => import("./PassengerExportModal").then((module) => module.PassengerExportModal),
  { ssr: false }
);
const FlightExportModal = dynamic(
  () => import("./FlightExportModal").then((module) => module.FlightExportModal),
  { ssr: false }
);

function isSpreadsheetModal(modal: string | null): modal is SpreadsheetModalId {
  return modal !== null && SPREADSHEET_MODALS.some((candidate) => candidate === modal);
}

function shouldLoadEntityModalBridge(modal: string | null) {
  return modal !== null && modal !== "commercialFiles" && !isSpreadsheetModal(modal);
}

/** Collections the entity modal bridge expects, defaulted while queries are still loading. */
function entityModalCollections(workspace: PortalSpreadsheetModalWorkspaceSlice) {
  return {
    access: workspace.access ?? {},
    jobCards: workspace.jobCards ?? [],
    leaveHeadApproverCandidates: workspace.leaveHeadApproverCandidates ?? [],
    pnrs: workspace.pnrs ?? [],
    proposals: workspace.proposals ?? [],
    queries: workspace.queries ?? [],
    team: workspace.dialogTeam ?? [],
    travellers: workspace.travellers ?? [],
    travellersWithoutVisa: workspace.travellersWithoutVisa,
    visas: workspace.visas ?? [],
  };
}

/** Every form, import and export of the workspace, one at a time. Each opening is a new one. */
export function PortalWorkspaceSpreadsheetModals({
  workspace,
}: {
  workspace: PortalSpreadsheetModalWorkspaceSlice;
}) {
  return (
    <PortalDialogOpenings openKey={workspace.modal}>
      <WorkspaceModal workspace={workspace} />
    </PortalDialogOpenings>
  );
}

function WorkspaceModal({ workspace }: { workspace: PortalSpreadsheetModalWorkspaceSlice }) {
  const { modal } = workspace;
  const collections = entityModalCollections(workspace);
  const { jobCards } = collections;
  const flightItinerary = workspace.flightItinerary ?? [];

  return (
    <>
      {modal === "commercialFiles" ? (
        <CommercialFilesModal close={workspace.closeModal} form={workspace.form} modal={modal} />
      ) : null}
      {shouldLoadEntityModalBridge(modal) ? (
        <TravelBatchEntityModalBridge workspace={{ ...workspace, ...collections }} />
      ) : null}
      {PASSENGER_IMPORT_MODAL_CONFIGS.map((config) =>
        modal === config.modal ? (
          <PassengerImportModal
            close={workspace.closeModal}
            commitPassengerImport={workspace.commitPassengerImport}
            jobCards={jobCards}
            key={config.modal}
            open
            operations={workspace.passengerImportOperations}
            previewPassengerImport={workspace.previewPassengerImport}
            {...config}
          />
        ) : null
      )}
      {modal === "flightImport" ? (
        <FlightImportModal
          close={workspace.closeModal}
          commitFlightImport={workspace.commitFlightImport}
          jobCards={jobCards}
          open
        />
      ) : null}
      {PASSENGER_EXPORT_MODAL_CONFIGS.map((config) =>
        modal === config.modal ? (
          <PassengerExportModal
            close={workspace.closeModal}
            getPassengerExportDownload={workspace.getPassengerExportDownload}
            jobCards={jobCards}
            key={config.modal}
            open
            operations={workspace.passengerExportOperations}
            startPassengerExport={workspace.startPassengerExport}
            {...config}
          />
        ) : null
      )}
      {modal === "flightExport" ? (
        <FlightExportModal
          close={workspace.closeModal}
          itinerary={flightItinerary}
          jobCards={jobCards}
          open
        />
      ) : null}
    </>
  );
}
