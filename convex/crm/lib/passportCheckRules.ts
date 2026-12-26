import { literalUnion } from "../../lib/literalValidators";

/**
 * The staff check on a traveller's passport details. Whatever changes the details or the scan puts
 * the check back to pending, so "verified" always means a person compared these very fields with
 * the document. A stored record without a status is pending.
 */
const PASSPORT_CHECK_DECISIONS = ["verified", "correction_required"] as const;
export type PassportCheckDecision = (typeof PASSPORT_CHECK_DECISIONS)[number];
/** What is stored: pending is the absence of a decision. */
export const passportCheckDecisionValidator = literalUnion(PASSPORT_CHECK_DECISIONS);
export const passportCheckStatusValidator = literalUnion(["pending", ...PASSPORT_CHECK_DECISIONS]);

/** Why a passport needs a correction. A fixed list: people paste passport numbers into notes. */
const PASSPORT_CORRECTION_REASONS = [
  "duplicate_number",
  "name_mismatch",
  "other",
  "page_missing",
  "passport_expired",
  "scan_unclear",
  "wrong_person",
] as const;
export type PassportCorrectionReason = (typeof PASSPORT_CORRECTION_REASONS)[number];
export const passportCorrectionReasonValidator = literalUnion(PASSPORT_CORRECTION_REASONS);

interface RevisedRecord {
  checkRevision?: number;
  updatedAt: number;
}

/**
 * The revision a check must name. It grows with every change of the details, the scan or the
 * check. A record from before revisions uses its last change; no record at all is 0.
 */
export function passportCheckRevision(record: RevisedRecord | null) {
  return record ? (record.checkRevision ?? record.updatedAt) : 0;
}

/**
 * The next revision. It is never below the clock, so a record deleted and made again cannot reach
 * a revision someone reviewed before.
 */
export function nextPassportCheckRevision(record: RevisedRecord | null, now: number) {
  return Math.max(now, passportCheckRevision(record) + 1);
}

/** The check fields of a record whose details or scan just changed: pending, checked by nobody. */
export function pendingPassportCheck(record: RevisedRecord | null, now: number) {
  return {
    checkedAt: undefined,
    checkedBy: undefined,
    checkReason: undefined,
    checkRevision: nextPassportCheckRevision(record, now),
    checkStatus: undefined,
    checkWarnings: undefined,
  };
}
