import { PASSPORT_FIELDS, type PassportFieldName } from "./passportCheckPresentation";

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
  /** Which details other than the name were read. Their values never come to the browser here. */
  detailsRead: readonly PassportFieldName[];
  /** What the scan could not settle about them: a field's name and the kind of doubt. */
  detailsWarnings: readonly string[];
  /** Staff with Drive access open the file from its id; its name is never stored. */
  driveFileId: string;
  failureCode?: string;
  givenNames?: string;
  id: string;
  mrzChecksumValid?: boolean;
  ocrStatus: "done" | "failed" | "queued";
  /** The file's place in the folder, ordered by Drive name: "Passport 12 of 42". */
  ordinal: number;
  possiblyTruncated?: boolean;
  /** The traveller an earlier review applied, before the file was read again. */
  previouslyAppliedTravellerId?: string;
  /** Bumps whenever the row is read again; an apply names the revision it reviewed. */
  reviewRevision: number;
  reviewStatus: "applied" | "dismissed" | "pending";
  source?: "mrz" | "mrz+visual" | "visual";
  suggestedTravellerId?: string;
  surname?: string;
  warnings: string[];
}

/** Confirmations staff gave, valid only for the exact values (and revision) they saw. */
export interface ReviewConfirmation {
  /** Staff confirmed clearing a name part the traveller already has. */
  confirmClear?: boolean;
  /** Staff confirmed naming a traveller another applied row already named. */
  reconfirm?: boolean;
  values: string;
}

export interface ScanReviewDraft {
  confirmation?: ReviewConfirmation;
  givenNames?: string;
  /** The review revision these edits were made against; a re-read row drops them. */
  reviewRevision: number;
  selected?: boolean;
  surname?: string;
  travellerId?: string;
}

export type ScanReviewDraftPatch = Omit<ScanReviewDraft, "confirmation" | "reviewRevision">;

/**
 * How long a running scan may go without progress before it counts as stalled. Matches the
 * server's PASSPORT_NAME_SCAN_STALL_MS; the server re-checks before any restart.
 */
export const SCAN_STALL_MS = 5 * 60 * 1000;

/** The row's display label: its place in the folder, never the Drive file name. */
export function passportLabel(row: Pick<ScanResultRow, "ordinal">, total: number) {
  return `Passport ${row.ordinal} of ${Math.max(total, row.ordinal)}`;
}

/** Opens the file in Drive for staff the folder is shared with. */
export function driveFileUrl(driveFileId: string) {
  return `https://drive.google.com/file/d/${encodeURIComponent(driveFileId)}/view`;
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
  [
    "access_changed",
    "Access to this Job Card changed before the folder was read, or the Job Card was deleted. Start the scan again.",
  ],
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
    "listing_incomplete",
    "Google sent the folder listing only in part, so nothing was read. Scan again.",
  ],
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
  [
    "read_interrupted",
    "Reading this file stopped the scan, so it was skipped. Replace it in Drive to read it again.",
  ],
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

/** Why a detail has to be compared with the scan, by the kind of doubt. */
const DETAIL_DOUBTS = new Map([
  ["century", "the 1900s or the 2000s"],
  ["mismatch", "shown twice and different"],
  ["unconfirmed", "read in one place only"],
]);

const SOURCE_LABELS = new Map([
  ["mrz", "Machine-readable"],
  ["mrz+visual", "Machine-readable + printed"],
  ["visual", "Printed name"],
]);

const DETAILS_OUTCOMES = {
  kept_existing:
    "This traveller already had passport details. They were kept, and the ones read here were not saved.",
  none_read: "Only the name was applied: no other details were read.",
  saved: "Details saved as Pending. Compare them with the scan in Check details.",
} satisfies Record<NonNullable<ApplyOutcome["details"]>, string>;

/** A batch the server never answered; its rows were not applied and can be sent again. */
const NOT_APPLIED = "not_applied";

const APPLY_REFUSALS = new Map([
  ["duplicate_traveller", "Another ticked row names the same traveller. Keep one."],
  ["invalid_name", "Use letters, spaces, hyphens and apostrophes only."],
  ["name_required", "Enter a surname or given names."],
  ["name_too_long", "That name is too long."],
  [NOT_APPLIED, "Not applied. Try again."],
  ["not_in_scan", "This row is no longer part of the scan."],
  ["not_pending", "This row was already applied or dismissed, or was not read."],
  ["review_changed", "This passport was re-read; review again."],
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

const lower = (label: string) => label.toLowerCase();

/** What was read besides the name, in plain words: how much, what is missing and what is in doubt. */
export function detailsReadLines({
  detailsRead,
  detailsWarnings,
}: Pick<ScanResultRow, "detailsRead" | "detailsWarnings">) {
  if (detailsWarnings.includes("several_passports")) {
    return ["None read: there is more than one passport on this scan."];
  }
  const read = new Set(detailsRead);
  const missing = PASSPORT_FIELDS.filter(({ name }) => !read.has(name));
  const doubts = PASSPORT_FIELDS.flatMap(({ label, name }) => {
    const prefix = `${name}_`;
    const reasons = detailsWarnings.flatMap((warning) =>
      warning.startsWith(prefix) ? (DETAIL_DOUBTS.get(warning.slice(prefix.length)) ?? []) : []
    );
    return reasons.length > 0 ? [`${lower(label)} (${reasons.join(", ")})`] : [];
  });
  const count = PASSPORT_FIELDS.length - missing.length;
  return [
    count === 0 ? "None read." : `${count} of ${PASSPORT_FIELDS.length} read.`,
    count > 0 && missing.length > 0
      ? `Not read: ${missing.map(({ label }) => lower(label)).join(", ")}.`
      : "",
    doubts.length > 0 ? `In doubt: ${doubts.join(", ")}.` : "",
  ].filter(Boolean);
}

/** What became of the details when the row's name was applied. */
export function detailsOutcomeMessage(
  { details }: ApplyOutcome,
  { detailsRead }: Pick<ScanResultRow, "detailsRead">
) {
  // The list knows of details by their expiry date (`shownPassportCheck`).
  if (details === "saved" && !detailsRead.includes("expiryDate")) {
    return "Details saved without an expiry date, so the list does not show them as Pending. Open Check details on this traveller to add it.";
  }
  return details ? DETAILS_OUTCOMES[details] : "";
}

/** What an Apply did, for the message at the foot of the page. "" where nothing was applied. */
export function appliedSummary(outcomes: readonly ApplyOutcome[]) {
  const applied = outcomes.filter(({ outcome }) => outcome !== "refused");
  const saved = applied.filter(({ details }) => details === "saved").length;
  const kept = applied.filter(({ details }) => details === "kept_existing").length;
  if (applied.length === 0) {
    return "";
  }
  return [
    `${applied.length} ${applied.length === 1 ? "name" : "names"} applied to travellers.`,
    saved > 0
      ? `The details of ${saved} ${saved === 1 ? "passport are" : "passports are"} saved as Pending.`
      : "",
    kept > 0
      ? `${kept} ${kept === 1 ? "traveller" : "travellers"} already had details, which were kept.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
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

/** The draft for the row's current review revision; edits against an earlier one are dropped. */
function currentDraft(row: ScanResultRow, draft: ScanReviewDraft | undefined) {
  return draft?.reviewRevision === row.reviewRevision ? draft : undefined;
}

/** A staff edit to a row, made against the revision the staff member is looking at. */
export function updateDraft(
  row: ScanResultRow,
  draft: ScanReviewDraft | undefined,
  patch: ScanReviewDraftPatch
): ScanReviewDraft {
  return { ...currentDraft(row, draft), ...patch, reviewRevision: row.reviewRevision };
}

/**
 * The row as the review table shows it: the server's reading, overlaid with what the staff
 * member changed against its current revision. Only a complete read with a suggested match
 * starts ticked; nothing is applied until staff press Apply.
 */
export function effectiveReviewRow(
  row: ScanResultRow,
  rawDraft: ScanReviewDraft | undefined
): EffectiveReviewRow {
  const draft = currentDraft(row, rawDraft);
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
  reviewRevision: number;
  surname: string;
  travellerId: string;
}

/** The exact values a confirmation covers: the revision, traveller and both name parts. */
function confirmationValues(row: ScanResultRow, effective: EffectiveReviewRow) {
  return JSON.stringify([
    row.reviewRevision,
    effective.travellerId,
    effective.givenNames,
    effective.surname,
  ]);
}

/**
 * Records a confirmation staff gave for the row's values as they are now. A later edit to the
 * traveller or either name, or a re-read of the file, voids it; confirmations given for the same
 * values add up.
 */
export function withConfirmation(
  row: ScanResultRow,
  rawDraft: ScanReviewDraft | undefined,
  patch: Pick<ReviewConfirmation, "confirmClear" | "reconfirm">
): ScanReviewDraft {
  const draft = currentDraft(row, rawDraft);
  const values = confirmationValues(row, effectiveReviewRow(row, draft));
  const kept = draft?.confirmation?.values === values ? draft.confirmation : undefined;
  return {
    ...draft,
    confirmation: { ...kept, ...patch, values },
    reviewRevision: row.reviewRevision,
  };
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
    const item: ApplyItem = {
      givenNames: effective.givenNames,
      resultId: row.id,
      reviewRevision: row.reviewRevision,
      surname: effective.surname,
      travellerId: effective.travellerId,
    };
    // Confirmations travel only when staff gave them for exactly these values.
    const confirmation = currentDraft(row, drafts[row.id])?.confirmation;
    if (confirmation?.values !== confirmationValues(row, effective)) {
      return [item];
    }
    if (confirmation.confirmClear) {
      item.confirmClear = true;
    }
    if (confirmation.reconfirm) {
      item.reconfirm = true;
    }
    return [item];
  });
}

export interface ApplyOutcome {
  /** What became of the details of an applied row. */
  details?: "kept_existing" | "none_read" | "saved";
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
  patch: Pick<ReviewConfirmation, "confirmClear" | "reconfirm">;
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
