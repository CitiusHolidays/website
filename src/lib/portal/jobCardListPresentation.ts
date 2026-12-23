import type { PortalGridAttention } from "./portalDataGrid";

export interface JobCardOwnerInput {
  contractingOwnerId?: string | null;
  contractingOwnerName?: string | null;
  operationsOwnerId?: string | null;
  operationsOwnerName?: string | null;
  ticketingOwnerId?: string | null;
  ticketingOwnerName?: string | null;
  ticketingRequired?: boolean | null;
}

export type JobCardOwnerKind = "Contracting" | "Operations" | "Ticketing";

/** The owners a Job Card still needs, in the order the work needs them. */
export function missingJobCardOwners(row: JobCardOwnerInput): JobCardOwnerKind[] {
  const missing: JobCardOwnerKind[] = [];
  if (!(row.contractingOwnerId || row.contractingOwnerName)) {
    missing.push("Contracting");
  }
  if (!(row.operationsOwnerId || row.operationsOwnerName)) {
    missing.push("Operations");
  }
  if (row.ticketingRequired !== false && !(row.ticketingOwnerId || row.ticketingOwnerName)) {
    missing.push("Ticketing");
  }
  return missing;
}

export function getJobCardAttention(row: JobCardOwnerInput): PortalGridAttention | undefined {
  const missing = missingJobCardOwners(row);
  return missing.length > 0
    ? { label: `Missing owners: ${missing.join(", ")}`, tone: "warning" }
    : undefined;
}

const DAY_MS = 86_400_000;

function daysFrom(today: string, date: string): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
}

/**
 * Where a trip stands against `today`, both YYYY-MM-DD: the days to go, "Travelling" between its
 * dates and "Ended" after them. Null when the dates do not say.
 */
export function daysToGo(
  travelStartDate: string | null | undefined,
  travelEndDate: string | null | undefined,
  today: string
): string | null {
  const days = daysFrom(today, travelStartDate || "");
  if (Number.isNaN(days)) {
    return null;
  }
  if (days > 0) {
    return days === 1 ? "Tomorrow" : `In ${days} days`;
  }
  if (days === 0) {
    return "Today";
  }
  const daysToEnd = daysFrom(today, travelEndDate || "");
  if (Number.isNaN(daysToEnd)) {
    return null;
  }
  return daysToEnd < 0 ? "Ended" : "Travelling";
}

/** Further away than this, a list lets the dates speak for themselves. */
const NEAR_DAYS = 30;

/** `daysToGo` for a list: left out for a trip that starts more than 30 days from now. */
export function nearDaysToGo(
  travelStartDate: string | null | undefined,
  travelEndDate: string | null | undefined,
  today: string
): string | null {
  return daysFrom(today, travelStartDate || "") > NEAR_DAYS
    ? null
    : daysToGo(travelStartDate, travelEndDate, today);
}

/** How a due date stands against `today`, in words. Null when the date does not say. */
export function dueInWords(
  dueDate: string | null | undefined,
  today: string
): { overdue: boolean; words: string } | null {
  const days = daysFrom(today, dueDate || "");
  if (Number.isNaN(days)) {
    return null;
  }
  if (days < 0) {
    return { overdue: true, words: days === -1 ? "Overdue by 1 day" : `Overdue by ${-days} days` };
  }
  if (days === 0) {
    return { overdue: false, words: "Due today" };
  }
  return { overdue: false, words: days === 1 ? "Due tomorrow" : `Due in ${days} days` };
}
