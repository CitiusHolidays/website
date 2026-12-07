/**
 * Plain-words copy and review-row logic for the Passport Name Scan modal (ADR 0021). Kept apart
 * from the component so the wording and the selection rules are tested without rendering.
 */

export type ScanConnectionState =
  | "connected"
  | "needs_reconnect"
  | "not_configured"
  | "not_connected"
  | "revoke_pending";

export interface ScanResultRow {
  appliedTravellerId?: string;
  failureCode?: string;
  /** A display label with digits, dates and machine-readable runs already masked by the server. */
  fileLabel: string;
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
  /** Staff confirmed clearing a name part the traveller already has. */
  confirmClear?: boolean;
  givenNames?: string;
  /** Staff confirmed naming a traveller another applied row already named. */
  reconfirm?: boolean;
  selected?: boolean;
  surname?: string;
  travellerId?: string;
}

export interface EffectiveReviewRow {
  givenNames: string;
  /** The read is missing a part, may be cut short, or its check digits are not proven. */
  incomplete: boolean;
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
  revoke_pending:
    "The CRM Google account is being disconnected. Scans wait until an Admin finishes or connects again in Settings, Integrations.",
} satisfies Record<Exclude<ScanConnectionState, "connected">, string>;

const UNEXPECTED_RUN_FAILURE = "The scan stopped unexpectedly. Scan again.";
const UNREADABLE_FILE = "Drive could not read this file.";

// Server failure codes arrive as strings; an unknown code falls back to a general message.
const RUN_FAILURE_MESSAGES = new Map([
  ["drive_rate_limited", "Google asked the CRM to slow down. Wait a minute and scan again."],
  [
    "folder_bound_elsewhere",
    "That folder is already linked to another Job Card. Use this Job Card's own passport folder.",
  ],
  [
    "folder_binding_changed",
    "This Job Card was linked to a different folder while the scan ran. Scan again.",
  ],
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
  ["revoke_pending", CONNECTION_MESSAGES.revoke_pending],
  ["unexpected_error", UNEXPECTED_RUN_FAILURE],
]);

const FILE_FAILURE_MESSAGES = new Map([
  ["drive_rate_limited", "Google asked the CRM to slow down. Scan again shortly."],
  ["file_not_accessible", "The CRM Google account cannot open this file."],
  ["google_unavailable", "Google Drive did not respond for this file. Scan again."],
  ["no_name_found", "No passport name found. Check the scan shows the photo page."],
  ["ocr_failed", UNREADABLE_FILE],
  ["too_large_for_drive_ocr", "Too large for Drive to read (over 10 MB). Upload a smaller scan."],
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

/** A batch the server never answered; its rows were not applied and can be sent again. */
const NOT_APPLIED = "not_applied";

const APPLY_REFUSALS = new Map([
  ["duplicate_traveller", "Another ticked row names the same traveller. Keep one."],
  ["name_required", "Enter a surname or given names."],
  ["name_too_long", "That name is too long."],
  [NOT_APPLIED, "Not applied. Try again."],
  ["not_in_scan", "This row is no longer part of the scan."],
  ["not_pending", "This row was already applied or dismissed, or was not read."],
  ["traveller_already_named", "Another row already named this traveller."],
  ["traveller_not_on_job_card", "That traveller is not on this Job Card."],
  ["would_clear_name", "This would clear a name the traveller already has."],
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
 * A read staff should check before ticking: a name part is missing, the name may be cut short, or
 * the machine-readable check digits did not prove it (failed, or there were none).
 */
function isIncompleteRead(row: ScanResultRow) {
  return (
    !(row.surname && row.givenNames) ||
    row.possiblyTruncated === true ||
    row.mrzChecksumValid !== true
  );
}

/**
 * The row as the review table shows it: the server's reading, overlaid with what the staff
 * member changed. Only a complete read with a suggested match starts ticked; nothing is applied
 * until staff press Apply.
 */
export function effectiveReviewRow(
  row: ScanResultRow,
  draft: ScanReviewDraft | undefined
): EffectiveReviewRow {
  const selectable = isReviewable(row);
  const incomplete = isIncompleteRead(row);
  const travellerId = draft?.travellerId ?? row.suggestedTravellerId ?? "";
  const preselected = Boolean(row.suggestedTravellerId) && !incomplete;
  return {
    givenNames: draft?.givenNames ?? row.givenNames ?? "",
    incomplete,
    selectable,
    selected: selectable && Boolean(travellerId) && (draft?.selected ?? preselected),
    surname: draft?.surname ?? row.surname ?? "",
    travellerId,
  };
}

export interface ApplyItem {
  confirmClear?: boolean;
  givenNames: string;
  reconfirm?: boolean;
  resultId: string;
  surname: string;
  travellerId: string;
}

/** The apply request for every ticked row that has a traveller chosen. */
export function applyItems(
  rows: ScanResultRow[],
  drafts: Record<string, ScanReviewDraft | undefined>
) {
  return rows.flatMap((row): ApplyItem[] => {
    const effective = effectiveReviewRow(row, drafts[row.id]);
    if (!effective.selected) {
      return [];
    }
    const draft = drafts[row.id];
    const item: ApplyItem = {
      givenNames: effective.givenNames,
      resultId: row.id,
      surname: effective.surname,
      travellerId: effective.travellerId,
    };
    // Confirmations travel only when staff gave them.
    if (draft?.confirmClear) {
      item.confirmClear = true;
    }
    if (draft?.reconfirm) {
      item.reconfirm = true;
    }
    return [item];
  });
}

export interface ApplyOutcome {
  outcome: "already_applied" | "applied" | "refused";
  reason?: string;
  resultId: string;
}

/** Rows per apply request; the server accepts up to 100. */
export const APPLY_BATCH_SIZE = 25;

/**
 * Splits an apply into requests the server accepts. Rows that name the same traveller are refused
 * here, before any request, because different batches cannot see each other.
 */
export function planApplyBatches(items: ApplyItem[], size = APPLY_BATCH_SIZE) {
  const counts = new Map<string, number>();
  for (const item of items) {
    counts.set(item.travellerId, (counts.get(item.travellerId) ?? 0) + 1);
  }
  const localRefusals: ApplyOutcome[] = [];
  const sendable: ApplyItem[] = [];
  for (const item of items) {
    if ((counts.get(item.travellerId) ?? 0) > 1) {
      localRefusals.push({
        outcome: "refused",
        reason: "duplicate_traveller",
        resultId: item.resultId,
      });
    } else {
      sendable.push(item);
    }
  }
  const batches: ApplyItem[][] = [];
  for (let start = 0; start < sendable.length; start += size) {
    batches.push(sendable.slice(start, start + size));
  }
  return { batches, localRefusals };
}

/**
 * One outcome per row across every batch: a batch that failed as a whole marks each of its rows
 * not applied, so one failure never hides the rows other batches applied.
 */
export function mergeApplyResults(
  batches: ApplyItem[][],
  settled: PromiseSettledResult<{ outcomes: ApplyOutcome[] }>[]
): ApplyOutcome[] {
  return batches.flatMap((batch, index) => {
    const result = settled[index];
    if (result?.status === "fulfilled") {
      return result.value.outcomes;
    }
    return batch.map((item) => ({
      outcome: "refused" as const,
      reason: NOT_APPLIED,
      resultId: item.resultId,
    }));
  });
}

export interface ConfirmableRefusal {
  patch: Pick<ScanReviewDraft, "confirmClear" | "reconfirm">;
  resultId: string;
}

/** Refused rows staff may confirm and send again, with the confirmation each one needs. */
export function confirmableRefusals(outcomes: ApplyOutcome[]): ConfirmableRefusal[] {
  return outcomes.flatMap((outcome): ConfirmableRefusal[] => {
    if (outcome.outcome !== "refused") {
      return [];
    }
    if (outcome.reason === "traveller_already_named") {
      return [{ patch: { reconfirm: true }, resultId: outcome.resultId }];
    }
    if (outcome.reason === "would_clear_name") {
      return [{ patch: { confirmClear: true }, resultId: outcome.resultId }];
    }
    return [];
  });
}

/** The question staff answer before refused rows are sent again with their confirmations. */
export function confirmationMessage(confirmable: ConfirmableRefusal[]) {
  const renamed = confirmable.filter((entry) => entry.patch.reconfirm === true).length;
  const cleared = confirmable.length - renamed;
  const parts = [
    renamed > 0
      ? `${renamed} ${renamed === 1 ? "row names a traveller" : "rows name travellers"} another row already named`
      : "",
    cleared > 0
      ? `${cleared} ${cleared === 1 ? "row would clear a name" : "rows would clear names"} a traveller already has`
      : "",
  ].filter(Boolean);
  return `${parts.join(", and ")}. Apply ${confirmable.length === 1 ? "it" : "them"} anyway?`;
}
