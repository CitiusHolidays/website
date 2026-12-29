"use client";

import type { Id } from "@convex/_generated/dataModel";

import { Select } from "@/components/portal/PortalModalForm";
import { usePortalToast } from "@/components/portal/PortalToast";
import { useFormStillOpen } from "@/components/portal/useFormStillOpen";
import { Button } from "@/components/ui/application-button";
import type { PassengerExportKind } from "@/lib/portal/passengerExportContract";
import { usePatchReducer } from "@/lib/portal/patchReducer";
import type { PortalJobCardOption } from "../portalViewTypes";
import { formatConvexError } from "../portalWorkspaceListHelpers";
import { Badge } from "../portalWorkspaceListUi";
import { PassengerExportContent, PassengerExportCounts } from "./PassengerExportPassports";
import {
  exportChoiceMessage,
  exportStatusMessage,
  hasPassportChoice,
  type PassengerExportOperation,
  sheetContentLine,
} from "./passengerExportWords";
import { jobCardSelectOptions, PASSENGER_EXPORT_INITIAL } from "./spreadsheetModalRuntime";
import { ImportModalShell } from "./spreadsheetModalShell";
import { usePassengerExportCounts } from "./usePassengerExportCounts";

export interface PassengerExportModalProps {
  close: () => void;
  exportKind?: PassengerExportKind;
  getPassengerExportDownload: (args: {
    operationId: Id<"passengerExportOperations">;
  }) => Promise<{ fileName: string; url: string }>;
  jobCards: PortalJobCardOption[];
  open: boolean;
  operations?: PassengerExportOperation[];
  startPassengerExport: (args: {
    commandId?: string;
    exportKind: PassengerExportKind;
    jobCardId: Id<"jobCards">;
    verifiedPassportsOnly?: boolean;
  }) => Promise<{ operationId: string }>;
  subtitle?: string;
  title?: string;
}

async function downloadExport(url: string, fileName: string) {
  const response = await fetch(url, { credentials: "same-origin" });
  if (!response.ok) {
    throw new Error(`Export download returned HTTP ${response.status}.`);
  }
  const objectUrl = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = fileName;
  link.rel = "noopener noreferrer";
  document.body.append(link);
  link.click();
  window.setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(objectUrl);
  }, 0);
}

async function generatePassengerExport(
  startPassengerExport: PassengerExportModalProps["startPassengerExport"],
  args: Parameters<PassengerExportModalProps["startPassengerExport"]>[0]
) {
  try {
    await startPassengerExport(args);
    return "";
  } catch (error) {
    return formatConvexError(error, "Passenger export failed.");
  }
}

async function downloadPassengerExport(
  getPassengerExportDownload: PassengerExportModalProps["getPassengerExportDownload"],
  operationId: Id<"passengerExportOperations">
) {
  try {
    const download = await getPassengerExportDownload({ operationId });
    await downloadExport(download.url, download.fileName);
    return "";
  } catch (error) {
    return formatConvexError(error, "Unable to download the export.");
  }
}

function exportStatusLabel(operation?: PassengerExportOperation) {
  if (operation?.stalled) {
    return "Needs retry";
  }
  if (operation?.status === "running") {
    return "In progress";
  }
  if (operation?.status === "completed") {
    return "Ready";
  }
  if (operation?.status === "failed") {
    return "Failed";
  }
  if (operation?.status === "expired") {
    return "Expired";
  }
  return "Not started";
}

function ExportState({
  operation,
  sameChoice,
  statusLabel,
}: {
  operation?: PassengerExportOperation;
  sameChoice: boolean;
  statusLabel: string;
}) {
  const choice = operation ? exportChoiceMessage(operation, sameChoice) : "";
  return (
    <div aria-live="polite" className="border-brand-border border-t pt-4">
      <Badge label={statusLabel} tone={exportStatusTone(operation)} />
      <p className="mt-2 text-brand-dark text-sm tabular-nums">
        {operation
          ? exportStatusMessage(operation, sameChoice)
          : "No spreadsheet has been generated for this Job Card yet."}
      </p>
      {choice ? <p className="mt-1 font-medium text-brand-dark text-sm">{choice}</p> : null}
    </div>
  );
}

function exportStatusTone(operation?: PassengerExportOperation) {
  if (operation?.status === "failed" || operation?.stalled) {
    return "red";
  }
  return operation?.status === "completed" ? "green" : "gray";
}

function canRetry(sameChoice: boolean, operation?: PassengerExportOperation) {
  return sameChoice && (operation?.status === "failed" || operation?.stalled === true);
}

function generateButtonLabel(
  isBusy: boolean,
  sameChoice: boolean,
  operation?: PassengerExportOperation
) {
  if (isBusy) {
    return "Exporting…";
  }
  if (operation?.status === "completed") {
    return "Generate New";
  }
  if (canRetry(sameChoice, operation)) {
    return "Retry Export";
  }
  if (operation?.status === "expired") {
    return "Generate Again";
  }
  return "Generate Spreadsheet";
}

export function PassengerExportModal({
  open,
  close,
  jobCards = [],
  getPassengerExportDownload,
  startPassengerExport,
  title = "Export Passengers",
  subtitle = "Generate a passenger spreadsheet in the background, then download it when ready.",
  exportKind = "passenger",
  operations: exportOperations = [],
}: PassengerExportModalProps) {
  const [exportState, patchExportState] = usePatchReducer(PASSENGER_EXPORT_INITIAL);
  const { jobCardId, isExporting, error, verifiedPassportsOnly } = exportState;
  const passports = usePassengerExportCounts(exportKind);
  const toast = usePortalToast();
  const isWindowOpen = useFormStillOpen(open ? exportKind : null);
  /** The server makes the file, so this window may be left or closed. Then only a notice can say what failed. */
  const finish = (failure: string) => {
    patchExportState({ error: failure, isExporting: false });
    if (failure && !isWindowOpen(exportKind)) {
      toast.error(failure);
    }
  };
  const hasChoice = hasPassportChoice(exportKind);
  const recentOperation = exportOperations?.find(
    (operation) =>
      operation.exportKind === exportKind && String(operation.jobCardId) === String(jobCardId)
  );
  const isRunning = recentOperation?.status === "running" && !recentOperation.stalled;

  // The server retries a run only with the choice it began with; the other choice is a new run.
  const sameChoice = !hasChoice || recentOperation?.verifiedPassportsOnly === verifiedPassportsOnly;

  const closeAndReset = () => {
    patchExportState(PASSENGER_EXPORT_INITIAL);
    passports.forget();
    close();
  };

  const countPassports = (value: string) =>
    // SAFETY: the value is selected from the validated Job Card options supplied to this modal.
    passports.countFor(value as Id<"jobCards">);
  const handleCountRetry = () => countPassports(jobCardId);
  const handleJobCardChange = async (value: string) => {
    patchExportState({ error: "", jobCardId: value });
    if (value) {
      await countPassports(value);
    } else {
      passports.forget();
    }
  };
  const handleChoose = (value: boolean) =>
    patchExportState({ error: "", verifiedPassportsOnly: value });

  const handleGenerate = async () => {
    if (!jobCardId || isRunning) {
      return;
    }
    patchExportState({ error: "", isExporting: true });
    const nextError = await generatePassengerExport(startPassengerExport, {
      commandId: canRetry(sameChoice, recentOperation) ? recentOperation?.commandId : undefined,
      exportKind,
      // SAFETY: jobCardId is selected from the validated Job Card options supplied to this modal.
      jobCardId: jobCardId as Id<"jobCards">,
      verifiedPassportsOnly: hasChoice ? verifiedPassportsOnly : undefined,
    });
    finish(nextError);
  };

  const handleDownload = async () => {
    if (recentOperation?.status !== "completed") {
      return;
    }
    patchExportState({ error: "", isExporting: true });
    const nextError = await downloadPassengerExport(getPassengerExportDownload, recentOperation.id);
    finish(nextError);
  };

  const statusLabel = exportStatusLabel(recentOperation);
  const isBusy = Boolean(isRunning || isExporting);
  const actionLabel = generateButtonLabel(isBusy, sameChoice, recentOperation);

  const isReady = recentOperation?.status === "completed";

  return (
    <ImportModalShell
      actions={
        <>
          <Button
            className={isReady ? "portal-outline-btn" : "portal-primary-btn disabled:opacity-60"}
            disabled={!jobCardId || isRunning || isExporting}
            onClick={handleGenerate}
            type="button"
          >
            {actionLabel}
          </Button>
          {isReady ? (
            <Button
              className="portal-primary-btn disabled:opacity-60"
              disabled={isExporting}
              onClick={handleDownload}
              type="button"
            >
              Download Spreadsheet
            </Button>
          ) : null}
        </>
      }
      close={closeAndReset}
      error={error}
      open={open}
      size="compact"
      subtitle={subtitle}
      title={title}
    >
      <Select
        help={jobCardId ? "" : "Choose the Job Card to export."}
        label="Job Card"
        onChange={handleJobCardChange}
        options={jobCardSelectOptions(jobCards, { required: true })}
        required
        value={jobCardId}
      />
      <PassengerExportCounts onRetry={handleCountRetry} state={passports.state} />
      <PassengerExportContent
        hasChoice={hasChoice}
        line={sheetContentLine({
          counts: passports.state.status === "ready" ? passports.state.counts : null,
          exportKind,
          verifiedPassportsOnly,
        })}
        onChoose={handleChoose}
        verifiedPassportsOnly={verifiedPassportsOnly}
      />
      {jobCardId ? (
        <ExportState
          operation={recentOperation}
          sameChoice={sameChoice}
          statusLabel={statusLabel}
        />
      ) : null}
    </ImportModalShell>
  );
}
