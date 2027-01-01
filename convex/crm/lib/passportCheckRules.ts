import { v } from "convex/values";
import { literalUnion } from "../../lib/literalValidators";
import { normalizeIsoDate } from "../travellerGuardianPolicy";
import {
  canBePassportNumber,
  knownPassportFields,
  normalizePassportNumber,
  type PassportDetailField,
  type PassportFields,
  passportFieldNames,
  passportFieldWords,
} from "./passportFields";
import { assertDateExists } from "./validators";

/**
 * The staff check on a traveller's passport details. Whatever changes the details, the scan or the
 * traveller's name puts the check back to pending, so "verified" always means a person compared
 * this very name and these very fields with the document. A stored record without a status is
 * pending.
 */
const PASSPORT_CHECK_DECISIONS = ["verified", "correction_required"] as const;
export type PassportCheckDecision = (typeof PASSPORT_CHECK_DECISIONS)[number];
export type PassportCheckStatus = PassportCheckDecision | "pending";
/** What is stored: pending is the absence of a decision. */
export const passportCheckDecisionValidator = literalUnion(PASSPORT_CHECK_DECISIONS);
export const passportCheckStatusValidator = literalUnion(["pending", ...PASSPORT_CHECK_DECISIONS]);

/** The check of a traveller as a list shows it: `none` where the CRM has nothing to check. */
export type TravellerPassportCheck = PassportCheckStatus | "none";
export const travellerPassportCheckValidator = literalUnion([
  "none",
  "pending",
  ...PASSPORT_CHECK_DECISIONS,
]);

/**
 * Where a traveller's check stands. The traveller's copy says "pending" as soon as a scan or details
 * are stored. A copy left blank before it did is read by what the traveller row knows: a scan or an
 * expiry date is something to check, and `passportStatus` alone is not, because "Received" can be
 * set by hand. Details without a passport number or a picture are no passport (`passportDetailsOnly`).
 * This is the one answer to "is the passport there" for the counts, To do, the lists and their
 * filters. The list's own filter (`crm/travellers:listPage`) asks the same of the stored row.
 */
export function travellerPassportCheck(traveller: {
  hasPassportScan?: boolean;
  passportCheckStatus?: PassportCheckStatus;
  passportDetailsOnly?: boolean;
  passportExpiryDate?: string;
}): TravellerPassportCheck {
  if (traveller.passportDetailsOnly) {
    return "none";
  }
  const known = traveller.hasPassportScan || traveller.passportExpiryDate;
  return traveller.passportCheckStatus ?? (known ? "pending" : "none");
}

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
 * The revision a check must name. It grows with every change of the details, the scan, the name or
 * the check. A record from before revisions uses its last change; no record at all is 0.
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

/** The check fields after a change of the details, the scan or the name: pending, by nobody. */
export function pendingPassportCheck(record: RevisedRecord | null, now: number) {
  return {
    checkedAt: undefined,
    checkedBy: undefined,
    checkedByName: undefined,
    checkReason: undefined,
    checkRevision: nextPassportCheckRevision(record, now),
    checkStatus: undefined,
    checkWarnings: undefined,
  };
}

/** The note that the visa desk checked a passport, while it is about the passport as it is now. */
export function currentVisaDeskNote<Note extends { revision: number }>(
  record: (RevisedRecord & { visaDesk?: Note }) | null
) {
  return record?.visaDesk?.revision === passportCheckRevision(record) ? record.visaDesk : undefined;
}

/** Whether both are one passport for the visa desk: the same number, issue date and expiry date. */
export const isSamePassport = (left: PassportFields, right: PassportFields) =>
  normalizePassportNumber(left.number ?? "") === normalizePassportNumber(right.number ?? "") &&
  left.issueDate === right.issueDate &&
  left.expiryDate === right.expiryDate;

/** The whole set of fields as a check reads and decides them; one nobody knows is absent. */
export const passportFieldsValidator = v.object({
  dateOfBirth: v.optional(v.string()),
  expiryDate: v.optional(v.string()),
  issueDate: v.optional(v.string()),
  nationality: v.optional(v.string()),
  number: v.optional(v.string()),
  placeOfBirth: v.optional(v.string()),
  placeOfIssue: v.optional(v.string()),
  sex: v.optional(v.string()),
});

/** The traveller's name as an opened check shows it, and as the decision on it names it. */
export const shownTravellerNameValidator = v.object({
  fullName: v.string(),
  givenNames: v.string(),
  surname: v.string(),
});

/** Said where the saved details cannot be opened, so that nothing can be changed beside them. */
export const NOT_ONLY_DATES =
  "The saved details of this passport cannot be read. Open the whole passport check and type the details there.";

const MAX_FIELD_LENGTH = 80;
const PASSPORT_NUMBER = /^[A-Z0-9]{5,20}$/;
const SEX = /^[FMX]$/;
const WORDS = /\p{L}.*\p{L}/u;
const SPACES = /\s+/g;

/** What must be there before a passport is verified, in the order staff read them. */
const REQUIRED_FIELDS = [
  "number",
  "nationality",
  "dateOfBirth",
  "sex",
  "issueDate",
  "expiryDate",
  "placeOfIssue",
] as const satisfies readonly PassportDetailField[];

/**
 * The fields as stored: single-spaced, blanks and "unknown" absent, and codes in capitals as the
 * passport prints them. Nothing else about a value is changed.
 */
export function checkedPassportFields(input: PassportFields): PassportFields {
  const fields = knownPassportFields({ ...input });
  for (const field of passportFieldNames(fields)) {
    fields[field] = fields[field]?.replace(SPACES, " ");
  }
  return {
    ...fields,
    nationality: fields.nationality?.toUpperCase(),
    number: fields.number?.toUpperCase(),
    sex: fields.sex?.toUpperCase(),
  };
}

const DATE_LABELS = [
  ["dateOfBirth", "Date of Birth"],
  ["issueDate", "Issue Date"],
  ["expiryDate", "Expiry Date"],
] as const satisfies readonly (readonly [PassportDetailField, string])[];

/** Refuses a day that does not exist, such as 31 February, unless `stored` already holds it. */
export function assertPassportDatesExist(fields: PassportFields, stored: PassportFields = {}) {
  for (const [field, label] of DATE_LABELS) {
    assertDateExists(label, fields[field], stored[field]);
  }
}

export function hasUnrealDate(fields: PassportFields) {
  try {
    assertPassportDatesExist(fields);
    return false;
  } catch {
    return true;
  }
}

/** Nobody was born tomorrow, and no passport was issued then. */
const PAST_DATES = ["dateOfBirth", "issueDate"] as const satisfies readonly PassportDetailField[];

/**
 * Why these fields cannot be stored at all, or null. `today` is the day in India as YYYY-MM-DD. A
 * date saved as other text is no reason: a correction may keep it.
 */
export function passportFieldsProblem(fields: PassportFields, today: string) {
  if (Object.values(fields).some((value) => value && value.length > MAX_FIELD_LENGTH)) {
    return `Keep each passport field to ${MAX_FIELD_LENGTH} characters.`;
  }
  const future = PAST_DATES.filter((field) => (normalizeIsoDate(fields[field]) ?? "") > today);
  return future.length > 0
    ? `The ${passportFieldWords(future)} cannot be in the future. Check the year.`
    : null;
}

/**
 * Why these fields cannot be verified, or null. An expired passport can: verified means the
 * fields match the document, not that the document is still good to travel on.
 */
export function passportVerificationProblem(fields: PassportFields) {
  const missing = REQUIRED_FIELDS.filter((field) => !fields[field]);
  if (missing.length > 0) {
    return `Add the ${passportFieldWords(missing)} before marking this passport verified.`;
  }
  if (!PASSPORT_NUMBER.test(fields.number ?? "")) {
    return "The passport number must be 5 to 20 letters and digits, with no spaces.";
  }
  if (!canBePassportNumber(fields.number ?? "")) {
    return "Enter the number printed on the passport, not a note in its place.";
  }
  if (!SEX.test(fields.sex ?? "")) {
    return "The sex must be F, M or X, as the passport prints it.";
  }
  if (!(WORDS.test(fields.nationality ?? "") && WORDS.test(fields.placeOfIssue ?? ""))) {
    return "The nationality and the place of issue must be words, as the passport prints them.";
  }
  const [birth, issue, expiry] = [fields.dateOfBirth, fields.issueDate, fields.expiryDate].map(
    normalizeIsoDate
  );
  if (!(birth && issue && expiry)) {
    return "The date of birth, issue date and expiry date must all be real dates.";
  }
  if (birth >= issue) {
    return "The issue date must be after the date of birth.";
  }
  return issue >= expiry ? "The expiry date must be after the issue date." : null;
}
