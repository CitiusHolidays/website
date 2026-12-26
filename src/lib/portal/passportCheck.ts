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
  passportStatus?: string;
}

/**
 * The check to show for a row, or null when there is none. The server says "pending" for every
 * traveller nobody has checked, those with no passport at all among them; only a passport that came in
 * has something to check.
 */
export function shownPassportCheck(row: PassportCheckRow): PassportCheckStatus | null {
  const status = row.passportCheckStatus ?? "";
  if (!hasOwnKey(PASSPORT_CHECKS, status)) {
    return null;
  }
  const hasSomething = Boolean(row.hasPassportScan) || row.passportStatus === "Received";
  return status === "pending" && !hasSomething ? null : status;
}

/** The rows that show this check, for the list's filter. */
export function filterByPassportCheck<Row extends PassportCheckRow>(
  rows: Row[] | undefined,
  status: string
): Row[] {
  return (rows ?? []).filter((row) => !status || shownPassportCheck(row) === status);
}
