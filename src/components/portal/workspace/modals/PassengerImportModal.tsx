"use client";

import type { Id } from "@convex/_generated/dataModel";
import { looksWrong } from "@convex/crm/lib/passportDates";
import type { ChangeEvent } from "react";
import { use, useEffect, useEffectEvent, useId, useState } from "react";
import { EntityModalFieldSection } from "@/components/portal/entityModal/EntityModalFieldSection";
import { FormNote, Select } from "@/components/portal/PortalModalForm";
import { usePortalToast } from "@/components/portal/PortalToast";
import {
  useReportUnsavedChanges,
  useUnsavedChangesGuard,
} from "@/components/portal/PortalUnsavedChanges";
import { SavingFields } from "@/components/portal/SavingFields";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { Button } from "@/components/ui/application-button";
import { formatCount } from "@/lib/countMessage";
import { buildPassengerImportReportRows } from "@/lib/portal/importReconciliation";
import type { PassengerImportMutationResult } from "@/lib/portal/importResultMessages";
import { buildPassengerImportResultMessage } from "@/lib/portal/importResultMessages";
import type {
  PassengerImportBatchProgress,
  PassengerImportCheck,
  PassengerImportChoice,
  PassengerImportChoices,
} from "@/lib/portal/passengerImportClient";
import { toPassengerImportInput } from "@/lib/portal/passengerImportRows";
import { usePatchReducer } from "@/lib/portal/patchReducer";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import { formatRoomSummaryText, summarizeRoomTypes } from "@/lib/portal/roomSummary";
import type { SheetChoices } from "@/lib/portal/sheetReading";
import { fullDay } from "@/lib/portal/tripNeeds";
import { unreadCellRows } from "@/lib/portal/unreadCells";
import type { PortalJobCardOption } from "../portalViewTypes";
import { formatConvexError, strong } from "../portalWorkspaceListHelpers";
import { Badge } from "../portalWorkspaceListUi";
import { useActiveIndiaReferenceDate } from "../usePortalReferenceClock";
import { ImportChoiceList } from "./ImportChoiceList";
import { ImportReconciliationModal } from "./ImportReconciliationModal";
import { RoomSummaryPanel } from "./RoomSummaryPanel";
import { type JobCardGroup, type SheetGroup, SheetGroups } from "./SheetGroups";
import { SheetReadingPanel } from "./SheetReadingPanel";
import { SheetInPanelContext } from "./sheetInPanel";
import {
  type ImportPicks,
  type ImportValueDifference,
  isPicked,
  jobCardSelectOptions,
  NO_PICKS,
  NO_SHEET_CHOICES,
  PASSENGER_IMPORT_INITIAL,
  type PassengerSheetResult,
  parsePassengerWorkbookFile,
  type SpreadsheetImportPreviewRow,
} from "./spreadsheetModalRuntime";
import {
  ImportFileInput,
  ImportIssueList,
  ImportModalShell,
  ImportSummary,
} from "./spreadsheetModalShell";

const EMPTY_PASSENGER_IMPORT_ROWS: SpreadsheetImportPreviewRow[] = [];
const VISIBLE_ROWS = 50;

export interface PassengerImportModalProps {
  close: () => void;
  commitPassengerImport: (
    args: {
      check?: PassengerImportCheck<Id<"travellers">>;
      choices: PassengerImportChoices;
      jobCardId: Id<"jobCards">;
      rows: ReturnType<typeof toPassengerImportInput>[];
    },
    onBatchCompleted?: (progress: PassengerImportBatchProgress) => Promise<void> | void
  ) => Promise<
    PassengerImportMutationResult & {
      roomSummary?: Record<string, number>;
      operationId: string;
      rowResults?: Array<{
        disposition: "created" | "failed" | "leftOut" | "updated";
        fullName: string;
        id: string;
        message?: string;
        sourceRowNumber?: number;
        sourceSheet?: string;
      }>;
    }
  >;
  emptyLabel?: string;
  fileLabel?: string;
  importKind?: string;
  /** In a panel: the file that was dropped there, read as soon as this shows. */
  initialFile?: File;
  jobCards: PortalJobCardOption[];
  /** In a panel: the report goes back to where another sheet is chosen, and this one goes away. */
  onAnotherSheet?: () => void;
  /** Says how many people the sheet holds, each time it is read another way. */
  onRead?: (people: number) => void;
  open: boolean;
  operations?: Array<{
    batchTotal: number;
    completedBatches: number;
    failed: number;
    importKinds: string[];
    jobCardId: Id<"jobCards">;
    processed: number;
    stalled: boolean;
    status: "completed" | "partial" | "running";
    total: number;
  }>;
  parseWorkbookFile?: (file: File) => Promise<PassengerSheetResult>;
  /** Where a person of the result can be corrected. */
  personHref?: (fullName: string) => string | undefined;
  previewPassengerImport: (args: {
    jobCardId: Id<"jobCards">;
    rows: ReturnType<typeof toPassengerImportInput>[];
  }) => Promise<{
    check?: PassengerImportCheck<Id<"travellers">>;
    groupsNotFound?: SheetGroup[];
    groupsOnJobCard?: JobCardGroup[];
    roomSummary?: Record<string, number>;
    rows?: SpreadsheetImportPreviewRow[];
  }>;
  successLabel?: string;
  title?: string;
  uploadLabel?: string;
}

const IMPORT_ACTION = {
  checking: { label: "Checking…", tone: "gray" },
  create: { label: "Add", tone: "green" },
  refuse: { label: "Not uploaded", tone: "red" },
  update: { label: "Update", tone: "blue" },
  upsert: { label: "Add or update", tone: "gray" },
} as const;

type ImportAction = keyof typeof IMPORT_ACTION;

/** The rows with the Job Card's own group where the person uploading said which it is. */
function rowsInGroups(rows: SpreadsheetImportPreviewRow[], groupChoices: Record<string, string>) {
  return rows.map((row) => {
    const code = groupChoices[row.travelBatchReference ?? ""];
    return code ? { ...row, travelBatchReference: code } : row;
  });
}

/** The groups to decide about: those not found, and those already decided, which are found now. */
function sheetGroupsOf(
  rows: SpreadsheetImportPreviewRow[],
  groupChoices: Record<string, string>,
  notFound: SheetGroup[] = []
): SheetGroup[] {
  const names = new Set([...Object.keys(groupChoices), ...notFound.map(({ name }) => name)]);
  const guests = new Map<string, number>();
  for (const { travelBatchReference: name } of rows) {
    if (name && names.has(name)) {
      guests.set(name, (guests.get(name) ?? 0) + 1);
    }
  }
  return [...guests].map(([name, count]) => ({ guests: count, name }));
}

/** The group's own number at the end of its reference. */
const groupCode = (reference: string) =>
  reference.slice(reference.lastIndexOf(" / ") + 1).replace("/ ", "");

/**
 * The row with the room, group and hub its guest has after the upload: the saved ones, or the sheet's
 * where they are taken. Before the check has answered it is the sheet's row.
 */
function rowAsSaved<Row extends SpreadsheetImportPreviewRow>(
  row: Row,
  shown: SpreadsheetImportPreviewRow | undefined,
  takeSheet: ImportPicks
): Row {
  if (!shown?.saved) {
    return row;
  }
  const { roomType, travelBatchCode, travelHub } = shown.saved;
  const taken = new Map(
    isPicked(takeSheet, String(row.id))
      ? shown.differences?.map(({ field, sheet }) => [field, sheet] as const)
      : []
  );
  return {
    ...row,
    roomType: taken.get("roomType") ?? roomType,
    travelBatchReference: groupCode(taken.get("travelBatch") ?? travelBatchCode),
    travelHub: taken.get("travelHub") ?? travelHub,
  };
}

/** What the picks in the window tell the server, by row; saved values stay for every other row. */
function choicesOf(
  rows: SpreadsheetImportPreviewRow[],
  addAgain: ImportPicks,
  takeSheet: ImportPicks
): PassengerImportChoices {
  return Object.fromEntries(
    rows.flatMap(({ differences = [], id, isRemoved }): [string, PassengerImportChoice][] => {
      const key = String(id);
      if (isRemoved && isPicked(addAgain, key)) {
        return [[key, { addRemoved: true }]];
      }
      return differences.length > 0 && isPicked(takeSheet, key)
        ? [
            [
              key,
              {
                takeSheet: Object.fromEntries(differences.map(({ field, seen }) => [field, seen])),
              },
            ],
          ]
        : [];
    })
  );
}

function previewAction(action: string | undefined, isPreviewing: boolean): ImportAction {
  if (isPreviewing) {
    return "checking";
  }
  return action === "create" || action === "update" || action === "refuse" ? action : "upsert";
}

function usePassengerImportModal({
  open,
  close,
  jobCards = [],
  previewPassengerImport,
  commitPassengerImport,
  title = "Import Passengers",
  fileLabel = "Passenger spreadsheet",
  parseWorkbookFile = parsePassengerWorkbookFile,
  emptyLabel = "No confirmed passengers found.",
  successLabel = "Passenger import complete",
  uploadLabel = "Upload Passengers",
  importKind = "passenger",
  initialFile,
  onAnotherSheet,
  onRead,
  operations: importOperations = [],
}: PassengerImportModalProps) {
  const toast = usePortalToast();
  const [reconciliation, setReconciliation] = useState<{
    jobCode?: string;
    roomSummaryText: string;
    rows: ReturnType<typeof buildPassengerImportReportRows>;
    summary: PassengerImportMutationResult;
  } | null>(null);
  // The panel of a trip gives only its own Job Card, so there is nothing to choose.
  const isInPanel = use(SheetInPanelContext);
  const [onlyJob] = jobCards;
  const [importState, patchImportState, , dispatchImport] = usePatchReducer({
    ...PASSENGER_IMPORT_INITIAL,
    fileName: initialFile?.name ?? "",
    isParsing: Boolean(initialFile),
    jobCardId: isInPanel && onlyJob ? String(onlyJob.id) : "",
  });
  const {
    addAgain,
    choices,
    jobCardId,
    fileName,
    groupChoices,
    parsed,
    preview,
    isParsing,
    isPreviewing,
    isSaving,
    importProgress,
    error,
    takeSheet,
  } = importState;
  // What was picked was picked for the guests of the other Job Card.
  const setJobCardId = (value: string) =>
    patchImportState({
      addAgain: NO_PICKS,
      groupChoices: {},
      jobCardId: value,
      takeSheet: NO_PICKS,
    });
  const chooseGroup = (name: string, code: string) =>
    patchImportState({ groupChoices: { ...groupChoices, [name]: code }, takeSheet: NO_PICKS });
  const setAddAgain = (picks: ImportPicks) => patchImportState({ addAgain: picks });
  const setTakeSheet = (picks: ImportPicks) => patchImportState({ takeSheet: picks });

  const sheetRows = parsed?.rows || EMPTY_PASSENGER_IMPORT_ROWS;
  const rows = rowsInGroups(sheetRows, groupChoices);
  const skipped = parsed?.skipped || [];
  const errors = parsed?.errors || [];
  const previewRows = preview?.rows || EMPTY_PASSENGER_IMPORT_ROWS;
  const previewById = new Map<string, SpreadsheetImportPreviewRow & { action?: string }>(
    previewRows.map((row: SpreadsheetImportPreviewRow & { action?: string }) => [
      String(row.id),
      row,
    ])
  );
  const removedRows = previewRows.filter(({ isRemoved }) => isRemoved);
  const addedAgainCount = removedRows.filter(({ id }) => isPicked(addAgain, String(id))).length;
  const createCount =
    addedAgainCount + previewRows.filter(({ action }) => action === "create").length;
  const updateCount = previewRows.filter(
    (row: SpreadsheetImportPreviewRow) => row.action === "update"
  ).length;
  const refusedCount =
    previewRows.filter(({ action }) => action === "refuse").length - removedRows.length;
  const leftOutCount = removedRows.length - addedAgainCount;
  const selectedJob = jobCards.find((job) => job.id === jobCardId);
  const recentOperation = importOperations?.find((operation) =>
    operation.importKinds.includes(importKind)
  );
  const recentOperationJob = jobCards.find(
    (job) => String(job.id) === String(recentOperation?.jobCardId)
  );
  const showRoomSummary = importKind === "traveller" || importKind === "rooming";
  const savedRows = rows.map((row) => rowAsSaved(row, previewById.get(String(row.id)), takeSheet));
  const uploadedRows = savedRows.filter(({ id }) => {
    const shown = previewById.get(String(id));
    return shown?.isRemoved ? isPicked(addAgain, String(id)) : shown?.action !== "refuse";
  });
  const previewRoomSummary = showRoomSummary ? summarizeRoomTypes(uploadedRows) : {};

  const reset = () => patchImportState(PASSENGER_IMPORT_INITIAL);

  const closeAndReset = () => {
    reset();
    close();
  };
  const holdsSheet = Boolean(fileName) && !(isSaving || reconciliation);
  const { requestClose } = useUnsavedChangesGuard({
    busy: () => isSaving,
    close: closeAndReset,
    unsaved: holdsSheet,
  });
  // Inside an Operations panel it is that panel which closes, and it has to know.
  useReportUnsavedChanges(holdsSheet);

  useEffect(() => {
    let cancelled = false;
    async function runPreview() {
      const importRows = rowsInGroups(parsed?.rows || [], groupChoices).map(toPassengerImportInput);
      if (!(open && jobCardId) || importRows.length === 0) {
        dispatchImport({ patch: { isPreviewing: false, preview: null }, type: "patch" });
        return;
      }
      dispatchImport({ patch: { error: "", isPreviewing: true }, type: "patch" });
      try {
        const result = await previewPassengerImport({
          // SAFETY: jobCardId is selected from the validated Job Card options supplied to this modal.
          jobCardId: jobCardId as Id<"jobCards">,
          rows: importRows,
        });
        if (!cancelled) {
          dispatchImport({ patch: { preview: result }, type: "patch" });
        }
      } catch (err) {
        if (!cancelled) {
          dispatchImport({
            patch: {
              error: formatConvexError(err, "Unable to preview passenger import."),
              preview: null,
            },
            type: "patch",
          });
        }
      }
      if (!cancelled) {
        dispatchImport({ patch: { isPreviewing: false }, type: "patch" });
      }
    }
    runPreview();
    return () => {
      cancelled = true;
    };
  }, [open, jobCardId, parsed, groupChoices, previewPassengerImport, dispatchImport]);

  const readInitial = useEffectEvent((file: File) => parseWorkbookFile(file));
  useEffect(() => {
    if (!initialFile) {
      return;
    }
    let isShown = true;
    readInitial(initialFile).then(
      (result) =>
        isShown && dispatchImport({ patch: { isParsing: false, parsed: result }, type: "patch" }),
      (failure) =>
        isShown &&
        dispatchImport({
          patch: {
            error: formatConvexError(failure, "Unable to read spreadsheet."),
            isParsing: false,
          },
          type: "patch",
        })
    );
    return () => {
      isShown = false;
    };
  }, [dispatchImport, initialFile]);

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    patchImportState({
      addAgain: NO_PICKS,
      choices: NO_SHEET_CHOICES,
      error: "",
      fileName: file.name,
      groupChoices: {},
      isParsing: true,
      parsed: null,
      preview: null,
      takeSheet: NO_PICKS,
    });
    try {
      patchImportState({ parsed: await parseWorkbookFile(file) });
    } catch (err) {
      patchImportState({ error: formatConvexError(err, "Unable to read spreadsheet.") });
    }
    patchImportState({ isParsing: false });
    event.target.value = "";
  };

  const chooseReading = (next: SheetChoices) => {
    if (parsed?.reread) {
      const { reread } = parsed;
      const again = reread(next);
      patchImportState({ choices: next, parsed: { ...again, reread }, preview: null });
      onRead?.((again.rows?.length ?? 0) + (again.skipped?.length ?? 0));
    }
  };

  const handleCommit = async () => {
    if (!jobCardId || rows.length === 0) {
      return;
    }
    patchImportState({ error: "", importProgress: { current: 0, total: 1 }, isSaving: true });
    try {
      patchImportState({ importProgress: { current: 0, label: "Uploading…", total: 1 } });
      const importRows = rows.map(toPassengerImportInput);
      const result = await commitPassengerImport(
        {
          check: preview?.check,
          choices: choicesOf(previewRows, addAgain, takeSheet),
          // SAFETY: jobCardId is selected from the validated Job Card options supplied to this modal.
          jobCardId: jobCardId as Id<"jobCards">,
          rows: importRows,
        },
        async ({ batchTotal, completedBatches }) => {
          patchImportState({
            importProgress: {
              current: completedBatches,
              label: `${completedBatches} of ${formatCount(batchTotal, "batch", "batches")} complete`,
              total: batchTotal,
            },
          });
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
      );
      let roomSummaryText = "";
      if (showRoomSummary && result.roomSummary) {
        roomSummaryText = formatRoomSummaryText(result.roomSummary, selectedJob?.jobCode) || "";
      }
      const chosen = choicesOf(previewRows, addAgain, takeSheet);
      const unchangedIds = new Set(
        previewRows.flatMap(({ id, isUnchanged }) =>
          isUnchanged && !chosen[String(id)] ? [id] : []
        )
      );
      const summary = { ...result, unchanged: unchangedIds.size };
      const { isPartialFailure, message } = buildPassengerImportResultMessage(
        summary,
        successLabel,
        roomSummaryText
      );
      const placeOf = new Map(rows.map(({ id, sourceRowNumber }) => [String(id), sourceRowNumber]));
      const reportRows = buildPassengerImportReportRows(
        previewRows.map((row) => ({ ...row, sourceRowNumber: placeOf.get(String(row.id)) })),
        result.batches,
        result.rowResults,
        result.guardianLinks?.warnings,
        unchangedIds
      );
      const notTaken = unreadCellRows(parsed?.reading, rows);
      setReconciliation({
        jobCode: selectedJob?.jobCode,
        roomSummaryText,
        rows: [...notTaken, ...reportRows],
        summary,
      });
      if (isPartialFailure) {
        toast.error(message);
        patchImportState({ error: message });
      } else {
        toast.success(message);
      }
    } catch (err) {
      patchImportState({ error: formatConvexError(err, "Import failed.") });
    }
    patchImportState({ importProgress: null, isSaving: false });
  };
  const closeReconciliation = () => {
    setReconciliation(null);
    closeAndReset();
  };

  const backToImport = () => {
    setReconciliation(null);
    reset();
    onAnotherSheet?.();
  };

  return {
    addAgain,
    backToImport,
    choices,
    chooseGroup,
    chooseReading,
    closeReconciliation,
    createCount,
    emptyLabel,
    error,
    errors,
    fileLabel,
    fileName,
    groupChoices,
    handleCommit,
    handleFile,
    importProgress,
    isInPanel,
    isParsing,
    isPreviewing,
    isSaving,
    jobCardId,
    jobCards,
    leftOutCount,
    open,
    parsed,
    preview,
    previewById,
    previewRoomSummary,
    recentOperation,
    recentOperationJob,
    reconciliation,
    refusedCount,
    requestClose,
    rows,
    savedRows,
    selectedJob,
    setAddAgain,
    setJobCardId,
    setTakeSheet,
    sheetGroups: sheetGroupsOf(sheetRows, groupChoices, preview?.groupsNotFound),
    showRoomSummary,
    skipped,
    takeSheet,
    title,
    updateCount,
    uploadLabel,
  };
}

type PassengerImportPreviewTableRow = Omit<SpreadsheetImportPreviewRow, "action"> & {
  action: ImportAction;
};
type PassengerImportView = ReturnType<typeof usePassengerImportModal>;
type PassengerImportOperation = NonNullable<PassengerImportModalProps["operations"]>[number];

/** What the sheet says of the visa; a dash when it says nothing. */
function visaLabel({ visaRequired, visaStatus }: PassengerImportPreviewTableRow) {
  if (visaStatus || visaRequired === undefined) {
    return visaStatus || "-";
  }
  return visaRequired ? "Required" : "Not Required";
}

const PASSENGER_IMPORT_COLUMNS: PortalGridColumn<PassengerImportPreviewTableRow>[] = [
  {
    id: "action",
    label: "Action",
    render: (row) => <Badge {...IMPORT_ACTION[row.action]} />,
  },
  {
    id: "passenger",
    kind: "identity",
    label: "Passenger",
    render: (row) => strong(row.fullName),
  },
  {
    id: "travel-batch",
    label: "Travel in Series",
    render: (row) => row.travelBatchReference || "-",
  },
  { id: "hub", label: "Hub", render: (row) => row.travelHub || "-" },
  { id: "room", label: "Room", render: (row) => row.roomType || "-" },
  {
    id: "visa",
    label: "Visa",
    render: visaLabel,
  },
  {
    id: "passport",
    label: "Passport",
    render: (row) => (row.passport?.number ? `****${row.passport.number.slice(-4)}` : "Pending"),
  },
  {
    id: "source",
    label: "Source",
    render: (row) => `${row.sourceSheet} row ${row.sourceRowNumber}`,
  },
];

function readyStatus({
  createCount,
  errors,
  leftOutCount,
  refusedCount,
  skipped,
  updateCount,
}: Pick<
  PassengerImportView,
  "createCount" | "errors" | "leftOutCount" | "refusedCount" | "skipped" | "updateCount"
>) {
  const notUploaded = skipped.length + errors.length + refusedCount + leftOutCount;
  return [
    `${createCount} to add, ${updateCount} to update`,
    notUploaded > 0 ? `${notUploaded} not uploaded` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/** What is still needed before the upload, or what the upload will do. */
function passengerImportStatus(view: PassengerImportView) {
  const { emptyLabel, fileName, isParsing, isPreviewing, jobCardId, parsed, preview, rows } = view;
  if (isParsing) {
    return "Reading the file…";
  }
  if (!fileName) {
    return jobCardId ? "Choose a spreadsheet." : "Choose a Job Card and a spreadsheet.";
  }
  if (rows.length === 0) {
    return parsed
      ? parsed.reading?.problem || emptyLabel
      : "This file cannot be read. The reason is at the top.";
  }
  if (!jobCardId) {
    return "Choose a Job Card to see what will change.";
  }
  if (isPreviewing) {
    return "Checking the travellers on this Job Card…";
  }
  return preview
    ? readyStatus(view)
    : "The check against the Job Card failed. Choose the file again to repeat it.";
}

function RecentImportOperation({
  jobCode,
  operation,
}: {
  jobCode?: string;
  operation?: PassengerImportOperation;
}) {
  if (!operation) {
    return null;
  }
  return (
    <div
      aria-live="polite"
      className="col-span-full text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums"
    >
      <div className="font-medium text-brand-dark text-sm">
        {jobCode || "Recent import"}: {operation.status}
      </div>
      <div className="mt-0.5">
        {operation.completedBatches} of {formatCount(operation.batchTotal, "batch", "batches")}{" "}
        complete · {formatCount(operation.processed, "row")} processed ·{" "}
        {formatCount(operation.failed, "row")} failed
      </div>
      {operation.stalled ? (
        <div className="mt-0.5 text-portal-attention">
          The upload stopped. Choose the same file again to go on. Nobody is added twice.
        </div>
      ) : null}
    </div>
  );
}

function PassengerImportPreviewTable({
  emptyLabel,
  isPreviewing,
  previewById,
  refusedCount,
  rows,
}: Pick<
  PassengerImportView,
  "emptyLabel" | "isPreviewing" | "previewById" | "refusedCount" | "rows"
>) {
  if (rows.length === 0) {
    return null;
  }
  return (
    <div className="col-span-full min-w-0 space-y-2">
      {rows.length > VISIBLE_ROWS ? (
        <FormNote>
          Showing the first {VISIBLE_ROWS} of {rows.length} rows.{" "}
          {refusedCount > 0
            ? "The rows listed above are not uploaded."
            : "All of them are uploaded."}
        </FormNote>
      ) : null}
      <SelectableDataTable<PassengerImportPreviewTableRow>
        columns={PASSENGER_IMPORT_COLUMNS}
        compact
        empty={emptyLabel}
        rows={rows.slice(0, VISIBLE_ROWS).map((row) => ({
          ...row,
          action: previewAction(previewById.get(String(row.id))?.action, isPreviewing),
        }))}
      />
    </div>
  );
}

/**
 * The rows of the file that the preview has something to say about, with their place in it: the ones
 * it refuses, and the ones it uploads.
 */
function rowsWithMessage({ previewById, rows }: PassengerImportView) {
  const listed = rows.flatMap(({ id, sourceRowNumber, sourceSheet }) => {
    const { action, isRemoved, message } = previewById.get(String(id)) ?? {};
    return message && !isRemoved
      ? [{ action, id: String(id), message, sourceRowNumber, sourceSheet }]
      : [];
  });
  return {
    refused: listed.filter(({ action }) => action === "refuse"),
    uploaded: listed.filter(({ action }) => action !== "refuse"),
  };
}

/** Passport details other than the number are named without their values. */
const valueLine = ({ label, saved, sheet }: ImportValueDifference) =>
  saved || sheet ? `${label}: saved ${saved}, in the sheet ${sheet}` : `${label}: differs`;

/** What of the saved guests the person uploading decides, and what follows the sheet by itself. */
function SavedGuests({ view }: { view: PassengerImportView }) {
  const placed = view.rows.flatMap(({ fullName = "", id, sourceRowNumber, sourceSheet }) => {
    const shown = view.previewById.get(String(id));
    const place = `${sourceSheet} row ${sourceRowNumber}`;
    return shown ? [{ fullName, id: String(id), place, shown, sourceRowNumber, sourceSheet }] : [];
  });
  const differing = placed.flatMap(({ fullName, id, place, shown }) =>
    shown.differences?.length
      ? [
          {
            id,
            lines: shown.differences.map(valueLine),
            name: shown.travellerName || fullName,
            place,
          },
        ]
      : []
  );
  const removed = placed.flatMap(({ fullName, id, place, shown }) =>
    shown.isRemoved ? [{ id, lines: [shown.message ?? ""], name: fullName, place }] : []
  );
  const following = placed.flatMap(({ id, shown, sourceRowNumber, sourceSheet }) =>
    shown.changes?.length
      ? [
          {
            id,
            message: shown.changes
              .map(({ label, saved, sheet }) => `${label} ${saved} becomes ${sheet}`)
              .join(", "),
            sourceRowNumber,
            sourceSheet,
          },
        ]
      : []
  );
  return (
    <>
      <ImportChoiceList
        labels={{
          all: "For all of these guests",
          leave: "Keep what is saved",
          pick: "Take the sheet's",
          pickOne: "Take the sheet's",
        }}
        note="The sheet has other values than these guests. What is saved stays unless you take the sheet's."
        onChange={view.setTakeSheet}
        picks={view.takeSheet}
        rows={differing}
        title="Different from what is saved"
      />
      <ImportChoiceList
        labels={{
          all: "For all of these guests",
          leave: "Leave them out",
          pick: "Add them again",
          pickOne: "Add again",
        }}
        note="Staff removed these guests from the Job Card, so the sheet does not bring them back by itself."
        onChange={view.setAddAgain}
        picks={view.addAgain}
        rows={removed}
        title="Removed from this Job Card"
      />
      <ImportIssueList rows={following} title="New values from the sheet" uploaded />
    </>
  );
}

/** Passports of the sheet whose end cannot be right. They are only pointed out: the rows are saved. */
function wrongPassportDates(rows: PassengerImportView["savedRows"], today: string) {
  return rows.flatMap(({ fullName, id, passport, sourceRowNumber, sourceSheet }) =>
    passport && looksWrong(passport, today)
      ? [
          {
            id: String(id),
            message: `The passport of ${fullName || "this person"} ends on ${fullDay(passport.expiryDate ?? "")}, which ${looksWrong({ expiryDate: passport.expiryDate }, today) ? "is more than twenty years ago" : "is before it was issued"}.`,
            sourceRowNumber,
            sourceSheet,
          },
        ]
      : []
  );
}

function PassengerImportPreview({ view }: { view: PassengerImportView }) {
  const { createCount, errors, isPreviewing, preview, refusedCount, rows, skipped, updateCount } =
    view;
  const isKnown = Boolean(preview) && !isPreviewing;
  const today = useActiveIndiaReferenceDate(true);
  const { refused, uploaded } = rowsWithMessage(view);
  return (
    <EntityModalFieldSection
      columns={1}
      description="Rows are matched to the travellers already on the Job Card."
      title="What will change"
    >
      <ImportSummary
        isBusy={isPreviewing}
        totals={[
          ["Ready", rows.length - refusedCount - view.leftOutCount],
          ["Will be added", isKnown ? createCount : null],
          ["Will be updated", isKnown ? updateCount : null],
          ["Skipped", skipped.length],
          ["Need correction", errors.length + refusedCount],
        ]}
      />
      <ImportIssueList rows={errors} title="Rows needing correction" />
      <ImportIssueList
        rows={wrongPassportDates(view.savedRows, today)}
        title="These passport dates look wrong. You can save, but look at the passports first."
        uploaded
      />
      <ImportIssueList
        rows={isKnown ? refused : []}
        title="Rows that could change the wrong guest"
      />
      {isKnown ? (
        <>
          <SheetGroups
            chosen={view.groupChoices}
            groups={view.sheetGroups}
            onChoose={view.chooseGroup}
            onJobCard={preview?.groupsOnJobCard ?? []}
          />
          <SavedGuests view={view} />
        </>
      ) : null}
      <ImportIssueList rows={skipped} title="Skipped rows" />
      <ImportIssueList rows={isKnown ? uploaded : []} title="Saved passport details" uploaded />
      {view.showRoomSummary ? (
        <RoomSummaryPanel jobCode={view.selectedJob?.jobCode} summary={view.previewRoomSummary} />
      ) : null}
      <PassengerImportPreviewTable
        emptyLabel={view.emptyLabel}
        isPreviewing={isPreviewing}
        previewById={view.previewById}
        refusedCount={refusedCount + view.leftOutCount}
        rows={view.savedRows}
      />
    </EntityModalFieldSection>
  );
}

function PassengerImportProgress({
  progress,
}: {
  progress: NonNullable<PassengerImportView["importProgress"]>;
}) {
  return (
    <div data-testid="passenger-import-batch-progress">
      {progress.label || `Importing batch ${progress.current} of ${progress.total}…`}
    </div>
  );
}

/** Which Job Card and which file. A panel of a trip knows both already. */
function ImportSource({ hasFile, view }: { hasFile: boolean; view: PassengerImportView }) {
  return (
    <SavingFields className="min-w-0" saving={view.isSaving}>
      <div className="grid gap-4 md:grid-cols-2">
        {view.isInPanel ? null : (
          <Select
            label="Job Card"
            onChange={view.setJobCardId}
            options={jobCardSelectOptions(view.jobCards, { required: true })}
            required
            value={view.jobCardId}
          />
        )}
        {hasFile ? null : (
          <ImportFileInput
            fileName={view.fileName}
            isReading={view.isParsing}
            label={view.fileLabel}
            onChange={view.handleFile}
          />
        )}
        <RecentImportOperation
          jobCode={view.recentOperationJob?.jobCode}
          // A finished upload says nothing about the file that is chosen now.
          operation={
            view.fileName && view.recentOperation?.status !== "running"
              ? undefined
              : view.recentOperation
          }
        />
      </div>
    </SavingFields>
  );
}

export function PassengerImportModal(props: PassengerImportModalProps) {
  const view = usePassengerImportModal(props);
  const { importProgress, isPreviewing, isSaving, jobCardId, reconciliation, requestClose, rows } =
    view;
  const statusId = useId();
  const reading = view.parsed?.reading;
  const hasRows = rows.length + view.errors.length + view.skipped.length > 0;
  // Without a check, nobody has seen what the upload would change.
  const commitBlocked =
    !(jobCardId && view.preview) || rows.length === 0 || isPreviewing || isSaving;
  const saveWord = view.isInPanel ? "Save" : view.uploadLabel;
  const busyWord = view.isInPanel ? "Saving…" : "Uploading…";
  const buttonWord = isSaving ? busyWord : saveWord;

  return (
    <ImportModalShell
      actions={
        <Button
          aria-describedby={statusId}
          className="portal-primary-btn disabled:opacity-60"
          disabled={commitBlocked}
          onClick={view.handleCommit}
          type="button"
        >
          {buttonWord}
        </Button>
      }
      busy={isSaving}
      close={requestClose}
      error={view.error}
      inFront={
        <ImportReconciliationModal
          jobCode={reconciliation?.jobCode}
          onBack={view.backToImport}
          onClose={view.closeReconciliation}
          open={Boolean(reconciliation)}
          personHref={props.personHref}
          roomSummaryText={reconciliation?.roomSummaryText}
          rows={reconciliation?.rows ?? []}
          summary={reconciliation?.summary}
        />
      }
      open={view.open}
      status={
        importProgress ? (
          <PassengerImportProgress progress={importProgress} />
        ) : (
          passengerImportStatus(view)
        )
      }
      statusId={statusId}
      title={view.title}
    >
      <ImportSource hasFile={Boolean(props.initialFile)} view={view} />
      {reading ? (
        <SavingFields className="min-w-0" saving={isSaving}>
          <SheetReadingPanel
            choices={view.choices}
            key={view.fileName}
            onChoose={view.chooseReading}
            reading={reading}
          />
        </SavingFields>
      ) : null}
      {view.parsed && (hasRows || !reading) ? (
        <SavingFields className="min-w-0" saving={isSaving}>
          <PassengerImportPreview view={view} />
        </SavingFields>
      ) : null}
    </ImportModalShell>
  );
}
