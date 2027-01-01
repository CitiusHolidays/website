import type { Id } from "@convex/_generated/dataModel";
import type { Key } from "react";
import type { PassengerImportCheck } from "@/lib/portal/passengerImportClient";
import type { SheetChoices, SheetReading } from "@/lib/portal/sheetReading";
import type {
  FlightWorkbookParseResult,
  ImportedFlightGroup,
  SheetFileResult,
} from "@/lib/portal/spreadsheetImports";
import {
  loadSpreadsheetExportRuntime,
  loadSpreadsheetImportRuntime,
} from "@/lib/portal/spreadsheetLazyRuntime";
import type { PortalJobCardOption } from "../portalViewTypes";

/** What a reader of passenger sheets hands to the window. */
export interface PassengerSheetResult {
  errors?: SpreadsheetImportIssueRow[];
  reading?: SheetReading;
  /** Reads the same file again with what staff chose. */
  reread?: (choices: SheetChoices) => PassengerSheetResult;
  rows?: SpreadsheetImportPreviewRow[];
  skipped?: SpreadsheetImportIssueRow[];
}

/** Every row or none, but for the ones named. */
export interface ImportPicks {
  all: boolean;
  except: readonly string[];
}

export const NO_PICKS: ImportPicks = { all: false, except: [] };
export const isPicked = ({ all, except }: ImportPicks, id: string) => all !== except.includes(id);

/** A saved value and the sheet's other one; `seen` tells the server which saved value was shown. */
export interface ImportValueDifference {
  field: string;
  label: string;
  saved: string;
  seen: string;
  sheet: string;
}

interface PassengerImportState {
  /** The removed guests to add again. */
  addAgain: ImportPicks;
  choices: SheetChoices;
  error: string;
  fileName: string;
  /** The Job Card's group for each group of the sheet that has another name there. */
  groupChoices: Record<string, string>;
  importProgress: { current: number; label?: string; total: number } | null;
  isParsing: boolean;
  isPreviewing: boolean;
  isSaving: boolean;
  jobCardId: string;
  parsed: PassengerSheetResult | null;
  preview: {
    /** What this check showed of each guest, for the upload to bring back. */
    check?: PassengerImportCheck<Id<"travellers">>;
    groupsNotFound?: { guests: number; name: string }[];
    groupsOnJobCard?: { code: string; label: string }[];
    roomSummary?: Record<string, number>;
    rows?: SpreadsheetImportPreviewRow[];
  } | null;
  /** The guests to take the sheet's values for. */
  takeSheet: ImportPicks;
}

export const NO_SHEET_CHOICES: SheetChoices = {};

export const PASSENGER_IMPORT_INITIAL: PassengerImportState = {
  addAgain: NO_PICKS,
  choices: NO_SHEET_CHOICES,
  error: "",
  fileName: "",
  groupChoices: {},
  importProgress: null,
  isParsing: false,
  isPreviewing: false,
  isSaving: false,
  jobCardId: "",
  parsed: null,
  preview: null,
  takeSheet: NO_PICKS,
};

interface FlightImportState {
  /** The key of the changes the person said to make; empty until then. */
  acceptedChanges: string;
  choices: SheetChoices;
  error: string;
  fileName: string;
  isParsing: boolean;
  isSaving: boolean;
  jobCardId: string;
  parsed: SheetFileResult<FlightWorkbookParseResult> | null;
}

export const FLIGHT_IMPORT_INITIAL: FlightImportState = {
  acceptedChanges: "",
  choices: NO_SHEET_CHOICES,
  error: "",
  fileName: "",
  isParsing: false,
  isSaving: false,
  jobCardId: "",
  parsed: null,
};

interface PassengerExportState {
  error: string;
  exportData: unknown;
  isExporting: boolean;
  isLoading: boolean;
  jobCardId: string;
  verifiedPassportsOnly: boolean;
}

export const PASSENGER_EXPORT_INITIAL: PassengerExportState = {
  error: "",
  exportData: null,
  isExporting: false,
  isLoading: false,
  jobCardId: "",
  verifiedPassportsOnly: true,
};

export interface SpreadsheetImportIssueRow {
  id?: Key;
  message?: string;
  reason?: string;
  sourceRowNumber?: number;
  sourceSheet?: string;
}

export interface SpreadsheetImportPreviewRow {
  action?: string;
  /** What the last upload wrote and nobody touched since: the sheet's new values. */
  changes?: ImportValueDifference[];
  /** Saved values that stay unless the sheet's are chosen. */
  differences?: ImportValueDifference[];
  foodPreference?: string;
  fullName?: string;
  id: Key;
  /** Staff deleted the guest this row once added. */
  isRemoved?: boolean;
  /** The guest has all of the row already. */
  isUnchanged?: boolean;
  /** What the preview says about the row, for example about the guest's saved passport details. */
  message?: string;
  passport?: { expiryDate?: string; issueDate?: string; number?: string };
  roomType?: string;
  /** Room, group and hub after the upload, while the saved values stay. */
  saved?: { roomType: string; travelBatchCode: string; travelHub: string };
  sourceRowNumber?: number;
  sourceSheet?: string;
  travelBatchReference?: string;
  travelHub?: string;
  /** The guest the row means, as saved. */
  travellerName?: string;
  visaRequired?: boolean;
  visaStatus?: string;
  willingToGo?: string;
}

export type FlightImportGroup = ImportedFlightGroup;

export const parsePassengerWorkbookFile = async (file: File) =>
  (await loadSpreadsheetImportRuntime()).parsePassengerWorkbookFile(file);
export const parseTravellerMasterWorkbookFile = async (file: File) =>
  (await loadSpreadsheetImportRuntime()).parseTravellerMasterWorkbookFile(file);
export const parseRoomingWorkbookFile = async (file: File) =>
  (await loadSpreadsheetImportRuntime()).parseRoomingWorkbookFile(file);
export const parsePassportWorkbookFile = async (file: File) =>
  (await loadSpreadsheetImportRuntime()).parsePassportWorkbookFile(file);
export const parseVisaWorkbookFile = async (file: File) =>
  (await loadSpreadsheetImportRuntime()).parseVisaWorkbookFile(file);
export const parseFlightWorkbookFile = async (file: File) =>
  (await loadSpreadsheetImportRuntime()).parseFlightWorkbookFile(file);

type SpreadsheetExportRuntime = Awaited<ReturnType<typeof loadSpreadsheetExportRuntime>>;

export const buildFlightWorkbook = async (
  ...args: Parameters<SpreadsheetExportRuntime["buildFlightWorkbook"]>
) => (await loadSpreadsheetExportRuntime()).buildFlightWorkbook(...args);

export const downloadWorkbook = async (
  ...args: Parameters<SpreadsheetExportRuntime["downloadWorkbook"]>
) => (await loadSpreadsheetExportRuntime()).downloadWorkbook(...args);

export function jobCardSelectOptions(
  jobCards: PortalJobCardOption[] | null | undefined,
  {
    required = false,
    allowUnassigned = false,
  }: { allowUnassigned?: boolean; required?: boolean } = {}
) {
  const options = (jobCards ?? []).map((job) => ({
    label: `${job.jobCode} - ${job.clientName}`,
    value: String(job.id),
  }));
  if (allowUnassigned) {
    return [{ label: "Unassigned", value: "" }, ...options];
  }
  if (required) {
    return [{ label: "Select job card…", value: "" }, ...options];
  }
  return options;
}
