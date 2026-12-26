import type { PassportCheckStatus, PassportCorrectionReason } from "./lib/passportCheckRules";
import type { PassportDetailField, PassportFields } from "./lib/passportFields";
import { classifyPassportExpiryUrgency } from "./passportExpiry";
import { isCalendarDate } from "./referenceTimePolicy";

/**
 * Whether a guest's passport is ready for the sheets Citius sends out: the one set of rules behind
 * the exceptions sheet, the counts in the export dialog and the validity column.
 */
type PassportTravelState = "expired" | "ok" | "tooClose" | "unknown";

/** An expired passport needs no travel date to be expired; anything else is unknown without one. */
export function passportTravelState(
  { expiryDate = "", travelDate = "" }: { expiryDate?: string; travelDate?: string },
  today: string
): PassportTravelState {
  if (!isCalendarDate(expiryDate)) {
    return "unknown";
  }
  const urgency = classifyPassportExpiryUrgency({ expiryDate, referenceDate: today, travelDate });
  if (urgency === "expired") {
    return "expired";
  }
  if (urgency === "unknown" || !isCalendarDate(travelDate)) {
    return "unknown";
  }
  return urgency === "critical" ? "tooClose" : "ok";
}

export interface PassportFacts {
  checkReason?: PassportCorrectionReason;
  checkStatus: PassportCheckStatus;
  fields: PassportFields;
  hasScan: boolean;
  travelDate: string;
  /** Details are stored but could not be decrypted. */
  unreadable: boolean;
}

/** What the exceptions sheet knows beyond the passport itself. */
export interface GuestPassportFacts extends PassportFacts {
  /** A surname or given names are stored; without either, only a full name nobody has split. */
  hasNameParts: boolean;
}

/** Every guest is in exactly one of these. */
export type PassportReadiness = "correctionRequired" | "noPassport" | "notChecked" | "verified";

export function passportReadiness(facts: PassportFacts): PassportReadiness {
  if (facts.checkStatus === "verified") {
    return "verified";
  }
  if (facts.checkStatus === "correction_required") {
    return "correctionRequired";
  }
  return facts.hasScan || facts.unreadable || Object.values(facts.fields).some(Boolean)
    ? "notChecked"
    : "noPassport";
}

export const PASSPORT_READINESS_LABELS = {
  correctionRequired: "Correction required",
  noPassport: "No passport",
  notChecked: "Not checked",
  verified: "Verified",
} satisfies Record<PassportReadiness, string>;

const CORRECTION_LABELS = {
  duplicate_number: "the passport number belongs to another guest",
  name_mismatch: "the name does not match the passport",
  other: "see the passport check",
  page_missing: "a passport page is missing",
  passport_expired: "the passport has expired",
  scan_unclear: "the scan is unclear",
  wrong_person: "the scan is of another person",
} satisfies Record<PassportCorrectionReason, string>;

/** The fields a passport needs before staff can verify it, in the words they read there. */
const NEEDED_FIELDS: readonly [PassportDetailField, string][] = [
  ["number", "passport number"],
  ["nationality", "nationality"],
  ["dateOfBirth", "date of birth"],
  ["sex", "sex"],
  ["issueDate", "issue date"],
  ["expiryDate", "expiry date"],
  ["placeOfIssue", "place of issue"],
];

function detailsProblem({ fields, unreadable }: PassportFacts) {
  if (unreadable) {
    return "Passport details can't be read";
  }
  const missing = NEEDED_FIELDS.filter(([field]) => !fields[field]).map(([, words]) => words);
  if (missing.length === NEEDED_FIELDS.length) {
    return "No passport details";
  }
  return missing.length > 0 ? `Passport is missing: ${missing.join(", ")}` : "";
}

function checkProblem(facts: PassportFacts) {
  const readiness = passportReadiness(facts);
  if (readiness === "correctionRequired") {
    const reason = facts.checkReason ? `: ${CORRECTION_LABELS[facts.checkReason]}` : "";
    return `Correction required${reason}`;
  }
  return readiness === "notChecked" ? "Details not checked" : "";
}

const TRAVEL_PROBLEMS = {
  expired: "Passport expired",
  ok: "",
  tooClose: "Passport expires less than six months after travel",
  unknown: "",
} satisfies Record<PassportTravelState, string>;

/**
 * What still needs doing for this guest, in plain words; empty when nothing does. No reason holds a
 * passport value. A number shared with another guest shows only across the whole Job Card.
 */
export function passportProblems(facts: GuestPassportFacts, today: string) {
  const { fields, hasNameParts, hasScan, travelDate } = facts;
  return [
    hasScan ? "" : "No passport scan",
    detailsProblem(facts),
    hasNameParts ? "" : "Surname and given names not recorded",
    checkProblem(facts),
    TRAVEL_PROBLEMS[passportTravelState({ expiryDate: fields.expiryDate, travelDate }, today)],
    isCalendarDate(travelDate) ? "" : "Travel date not known",
  ].filter(Boolean);
}
