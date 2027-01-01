import type { Id } from "@convex/_generated/dataModel";
import { formatCount } from "@/lib/countMessage";
import type { PassengerExportPassportCounts } from "@/lib/portal/passengerExportContract";

export interface PassengerExportOperation {
  commandId: string;
  errorCode?: string;
  exportKind: string;
  fileName?: string;
  id: Id<"passengerExportOperations">;
  jobCardId: Id<"jobCards">;
  rowsProcessed: number;
  stalled: boolean;
  status: "completed" | "expired" | "failed" | "running";
  /** False too for exports from before the choice. */
  verifiedPassportsOnly: boolean;
}

/** A line under a control. `attention` is for a file that may not be what the person expects. */
export interface ExportLine {
  attention: boolean;
  text: string;
}

const plain = (text: string): ExportLine => ({ attention: false, text });
const attention = (text: string): ExportLine => ({ attention: true, text });

function verifiedOnlyLine(counts: PassengerExportPassportCounts | null): ExportLine {
  if (!counts) {
    return plain("A guest whose passport is not verified stays in, with blank passport cells.");
  }
  if (counts.total === 0) {
    return plain(counts.complete ? "There are no guests to list." : "No guests counted so far.");
  }
  if (counts.verified === 0) {
    return attention(
      counts.complete
        ? "No passport on this Job Card is verified yet, so every passport cell will be blank. The rest of each row is filled in."
        : "No passport counted so far is verified. Those guests stay in, with blank passport cells."
    );
  }
  const others = counts.total - counts.verified;
  if (others > 0) {
    if (!counts.complete) {
      return plain(
        `At least ${formatCount(others, "guest")} counted so far ${others === 1 ? "is" : "are"} not verified and ${others === 1 ? "stays" : "stay"} in, with blank passport cells.`
      );
    }
    return plain(
      others === 1
        ? "1 guest is not verified and stays in, with blank passport cells."
        : `${others} guests are not verified and stay in, with blank passport cells.`
    );
  }
  return plain(
    counts.complete
      ? "Every passport on this Job Card is verified."
      : "Every passport counted so far is verified."
  );
}

function everyDetailLine(counts: PassengerExportPassportCounts | null): ExportLine {
  const unverified = counts ? counts.notChecked + counts.correctionRequired : 0;
  if (counts?.complete && unverified === 0) {
    return plain(
      counts.verified > 0
        ? "Every passport on this Job Card is verified."
        : "There are no passport details on this Job Card yet."
    );
  }
  return attention(
    unverified > 0
      ? `Unverified passport details will be included, for ${formatCount(unverified, "guest")}${counts?.complete ? "" : " or more"}.`
      : "Unverified passport details will be included."
  );
}

/** What the sheet will hold, from the choice and, once they are known, the counts. */
export function sheetContentLine({
  counts,
  verifiedPassportsOnly,
}: {
  counts: PassengerExportPassportCounts | null;
  verifiedPassportsOnly: boolean;
}): ExportLine {
  return verifiedPassportsOnly ? verifiedOnlyLine(counts) : everyDetailLine(counts);
}

/** What the last run is doing. A run is retried only with the choice it was started with. */
export function exportStatusMessage(operation: PassengerExportOperation, sameChoice: boolean) {
  if (operation.stalled) {
    return sameChoice
      ? "The last run stopped reporting progress. Retry to create a fresh export."
      : "The last run stopped reporting progress.";
  }
  if (operation.status === "running") {
    return `Processed ${formatCount(operation.rowsProcessed, "row")}. You can close this dialog; processing will continue.`;
  }
  if (operation.status === "completed") {
    const { rowsProcessed } = operation;
    return `${formatCount(rowsProcessed, "row")} ${rowsProcessed === 1 ? "is" : "are"} ready to download.`;
  }
  if (operation.status === "expired") {
    return "The previous download expired. Generate a fresh private export.";
  }
  return sameChoice
    ? "The export did not complete. Retry when ready."
    : "The export did not complete.";
}

/** Which choice the last run was made with, and how to get the other one; empty with no file to speak of. */
export function exportChoiceMessage(operation: PassengerExportOperation, sameChoice: boolean) {
  const { stalled, status, verifiedPassportsOnly } = operation;
  if (status === "expired") {
    return "";
  }
  if (status === "running" && !stalled) {
    return verifiedPassportsOnly
      ? "The file will have verified passport details only."
      : "The file will have every guest's passport details, verified or not.";
  }
  if (status === "completed") {
    const made = verifiedPassportsOnly
      ? "This file has verified passport details only."
      : "This file has every guest's passport details, verified or not.";
    return sameChoice ? made : `${made} Generate New makes one with the choice above.`;
  }
  const stopped = verifiedPassportsOnly
    ? "It was for verified passport details only."
    : "It was for every guest's passport details, verified or not.";
  return sameChoice
    ? stopped
    : `${stopped} Generate Spreadsheet starts a new one with the choice above.`;
}
