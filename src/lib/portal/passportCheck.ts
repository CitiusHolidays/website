import { hasOwnKey } from "../runtimeValues";
import type { BadgeTone } from "./statusTones";

/**
 * The staff check of a passport's details, as the list shows it. It is apart from whether a scan was
 * received: a scan can be on file for weeks before someone compares the details with it.
 */
export type PassportCheckStatus = "correction_required" | "pending" | "verified";

/** Amber means that a person has to act now: only a passport that needs a correction does. */
export const PASSPORT_CHECKS = {
  correction_required: { label: "Correction required", tone: "amber" },
  // "Pending" is the word for a passport that has not come in.
  pending: { label: "Not checked", tone: "gray" },
  verified: { label: "Verified", tone: "green" },
} as const satisfies Record<PassportCheckStatus, { label: string; tone: BadgeTone }>;

export interface PassportCheckRow {
  /**
   * The server's answer for the row: a status, "none" where the CRM has no scan and no details to
   * check, or blank for someone who may not open this traveller's passport.
   */
  passportCheckStatus?: string;
  passportStatus?: string;
}

/** The check to show for a row, or null when there is none. */
export function shownPassportCheck(row: PassportCheckRow): PassportCheckStatus | null {
  const status = row.passportCheckStatus ?? "";
  return hasOwnKey(PASSPORT_CHECKS, status) ? status : null;
}
