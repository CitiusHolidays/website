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
  pending: { label: "Pending", tone: "gray" },
  verified: { label: "Verified", tone: "green" },
} as const satisfies Record<PassportCheckStatus, { label: string; tone: BadgeTone }>;

export const PASSPORT_CHECK_STATUSES = ["pending", "verified", "correction_required"] as const;

export interface PassportCheckRow {
  hasPassportScan?: boolean;
  /** Blank for someone who may not open this traveller's passport. */
  passportCheckStatus?: string;
  passportExpiryDate?: string;
  passportStatus?: string;
}

function givenStatus(row: PassportCheckRow) {
  const status = row.passportCheckStatus ?? "";
  return hasOwnKey(PASSPORT_CHECKS, status) ? status : null;
}

/**
 * The check to show for a row, or null when there is none. The server says "pending" for every
 * traveller nobody has checked, those with no passport at all among them. There is something to check
 * where a scan or an expiry date is on record: "Received" alone can be set by hand or by a sheet, for a
 * passport nobody has read. Details without an expiry date look the same in a row, so they show nothing
 * here either; `mayOpenPassportCheck` still leads to them.
 */
export function shownPassportCheck(row: PassportCheckRow): PassportCheckStatus | null {
  const status = givenStatus(row);
  const hasSomething = Boolean(row.hasPassportScan || row.passportExpiryDate);
  return status === "pending" && !hasSomething ? null : status;
}

/** Whether a row offers the check: also for a passport that came in with nothing known to check. */
export function mayOpenPassportCheck(row: PassportCheckRow) {
  return Boolean(
    shownPassportCheck(row) || (givenStatus(row) && row.passportStatus === "Received")
  );
}

/** The rows that show this check, for the list's filter. */
export function filterByPassportCheck<Row extends PassportCheckRow>(
  rows: Row[] | undefined,
  status: string
): Row[] {
  return (rows ?? []).filter((row) => !status || shownPassportCheck(row) === status);
}
