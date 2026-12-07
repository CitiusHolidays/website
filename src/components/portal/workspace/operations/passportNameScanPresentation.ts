/**
 * Plain-words copy and review-row logic for the Passport Name Scan modal (ADR 0021). Kept apart
 * from the component so the wording and the selection rules are tested without rendering.
 */

export type ScanConnectionState =
  | "connected"
  | "needs_reconnect"
  | "not_configured"
  | "not_connected";

export interface ScanResultRow {
  appliedTravellerId?: string;
  driveFileName: string;
  failureCode?: string;
  givenNames?: string;
  id: string;
  mrzChecksumValid?: boolean;
  ocrStatus: "done" | "failed" | "queued";
  possiblyTruncated?: boolean;
  reviewStatus: "applied" | "dismissed" | "pending";
  source?: "mrz" | "mrz+visual" | "visual";
  suggestedTravellerId?: string;
  surname?: string;
  tempDocNotDeleted?: boolean;
  warnings: string[];
}

export interface ScanReviewDraft {
  givenNames?: string;
  selected?: boolean;
  surname?: string;
  travellerId?: string;
}

export interface EffectiveReviewRow {
  givenNames: string;
  selectable: boolean;
  selected: boolean;
  surname: string;
  travellerId: string;
}

export const CONNECTION_MESSAGES = {
  needs_reconnect:
    "Google stopped accepting the CRM account's sign-in. An Admin must reconnect it in Settings, Integrations.",
  not_configured: "Google Drive is not set up for this CRM yet. Ask an Admin.",
  not_connected:
    "No CRM Google account is connected. An Admin connects one in Settings, Integrations.",
} satisfies Record<Exclude<ScanConnectionState, "connected">, string>;

const UNEXPECTED_RUN_FAILURE = "The scan stopped unexpectedly. Scan again.";
const UNREADABLE_FILE = "Drive could not read this file.";

// Server failure codes arrive as strings; an unknown code falls back to a general message.
const RUN_FAILURE_MESSAGES = new Map([
  ["drive_rate_limited", "Google asked the CRM to slow down. Wait a minute and scan again."],
  [
    "folder_not_found",
    "The CRM Google account cannot see that folder. Share the folder with the CRM account and scan again.",
  ],
  ["google_unavailable", "Google Drive did not respond. Scan again in a minute."],
  [
    "insufficient_scope",
    "The CRM Google account does not have Drive access. Ask an Admin to reconnect it.",
  ],
  ["needs_reconnect", CONNECTION_MESSAGES.needs_reconnect],
  ["not_a_folder", "That link opens a file, not a folder. Paste the folder's link."],
  ["not_configured", CONNECTION_MESSAGES.not_configured],
  ["not_connected", CONNECTION_MESSAGES.not_connected],
  ["unexpected_error", UNEXPECTED_RUN_FAILURE],
]);

const FILE_FAILURE_MESSAGES = new Map([
  ["drive_rate_limited", "Google asked the CRM to slow down. Scan again shortly."],
  ["file_not_accessible", "The CRM Google account cannot open this file."],
  ["google_unavailable", "Google Drive did not respond for this file. Scan again."],
  ["no_name_found", "No passport name found. Check the scan shows the photo page."],
  ["ocr_failed", UNREADABLE_FILE],
  [
    "too_large_for_drive_ocr",
    "Too large for Drive to read. Upload a smaller scan (2 MB or less works best).",
  ],
  ["unsupported_type", "Not a JPEG, PNG, GIF or PDF, so it was not read."],
]);

const WARNING_MESSAGES = new Map([
  ["checksum_failed", "Check digits did not match. Compare with the passport."],
  ["completed_from_visual_zone", "Completed from the printed name."],
  ["mrz_second_line_unreadable", "Second machine-readable line was unreadable."],
  ["mrz_visual_mismatch", "Printed name and machine-readable name differ."],
  ["no_machine_readable_zone", "No machine-readable lines; read from the printed name."],
  ["possibly_truncated", "The name may be cut short on the passport."],
]);

const SOURCE_LABELS = new Map([
  ["mrz", "Machine-readable"],
  ["mrz+visual", "Machine-readable + printed"],
  ["visual", "Printed name"],
]);

const APPLY_REFUSALS = new Map([
  ["name_required", "Enter a surname or given names."],
  ["name_too_long", "That name is too long."],
  ["not_in_scan", "This row is no longer part of the scan."],
  ["traveller_not_on_job_card", "That traveller is not on this Job Card."],
]);

export function runFailureMessage(code: string | undefined) {
  return RUN_FAILURE_MESSAGES.get(code ?? "") ?? UNEXPECTED_RUN_FAILURE;
}

export function fileFailureMessage(code: string | undefined) {
  return FILE_FAILURE_MESSAGES.get(code ?? "") ?? UNREADABLE_FILE;
}

export function warningMessage(code: string) {
  return WARNING_MESSAGES.get(code) ?? code;
}

export function sourceLabel(source: string | undefined) {
  return source ? (SOURCE_LABELS.get(source) ?? source) : "";
}

export function applyRefusalMessage(reason: string | undefined) {
  return APPLY_REFUSALS.get(reason ?? "") ?? "This name was not applied.";
}

/** A row staff can apply: read successfully and still awaiting review. */
function isReviewable(row: ScanResultRow) {
  return row.ocrStatus === "done" && row.reviewStatus === "pending";
}

/**
 * The row as the review table shows it: the server's reading, overlaid with what the staff
 * member changed. A suggested match starts ticked; nothing is applied until staff press Apply.
 */
export function effectiveReviewRow(
  row: ScanResultRow,
  draft: ScanReviewDraft | undefined
): EffectiveReviewRow {
  const selectable = isReviewable(row);
  const travellerId = draft?.travellerId ?? row.suggestedTravellerId ?? "";
  return {
    givenNames: draft?.givenNames ?? row.givenNames ?? "",
    selectable,
    selected:
      selectable && Boolean(travellerId) && (draft?.selected ?? Boolean(row.suggestedTravellerId)),
    surname: draft?.surname ?? row.surname ?? "",
    travellerId,
  };
}

/** The apply request for every ticked row that has a traveller chosen. */
export function applyItems(
  rows: ScanResultRow[],
  drafts: Record<string, ScanReviewDraft | undefined>
) {
  return rows.flatMap((row) => {
    const effective = effectiveReviewRow(row, drafts[row.id]);
    return effective.selected
      ? [
          {
            givenNames: effective.givenNames,
            resultId: row.id,
            surname: effective.surname,
            travellerId: effective.travellerId,
          },
        ]
      : [];
  });
}
