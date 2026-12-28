import { finalOrderOutcome } from "@convex/crm/contractingPipelinePolicy";

export type QueryPrimaryActionKind = "assign" | "status" | "submit" | null;

interface QueryPrimaryActionInput {
  canAssignTeams: boolean;
  canManageQueries: boolean;
  contractingStatus?: string | null;
  salesStatus?: string | null;
  submittedToContractingAt?: unknown;
}

interface QueryAttentionInput {
  contractingOwnerId?: string;
  destination?: string;
  leadStage?: string;
  lostReason?: string;
  lostReasonOther?: string;
  submittedToContractingAt?: unknown;
  ticketingOwnerId?: string;
  ticketingScope?: string;
  travelStartDate?: string;
}

export function getQueryPrimaryActionKind({
  canAssignTeams,
  canManageQueries,
  contractingStatus,
  salesStatus,
  submittedToContractingAt,
}: QueryPrimaryActionInput): QueryPrimaryActionKind {
  if (canManageQueries) {
    const decided = finalOrderOutcome({ contractingStatus, salesStatus });
    return submittedToContractingAt || decided ? "status" : "submit";
  }
  return canAssignTeams ? "assign" : null;
}

const DAY_MS = 86_400_000;

/**
 * How long a query has been in its stage, in whole calendar days of the viewer. `today` is their own
 * date as YYYY-MM-DD. Null for older queries, whose stage change was never recorded.
 */
export function timeInStage(changedAt: string | null | undefined, today: string): string | null {
  const changed = new Date(changedAt || Number.NaN);
  const [year = 0, month = 1, day = 1] = today.split("-").map(Number);
  const from = new Date(changed.getFullYear(), changed.getMonth(), changed.getDate());
  const days = Math.round((new Date(year, month - 1, day).getTime() - from.getTime()) / DAY_MS);
  if (Number.isNaN(days)) {
    return null;
  }
  if (days <= 0) {
    return "Today";
  }
  return days === 1 ? "1 day" : `${days} days`;
}

const DATES_OPEN = "Travel dates need confirmation";
const DESTINATION_OPEN = "Destination needs confirmation";
const SCOPE_PENDING = "Ticketing scope pending";
const COLUMN_OF_REASON = new Map([
  ["Contracting SPOC unassigned", "contracting-spoc"],
  [DATES_OPEN, "travel-dates"],
  [DESTINATION_OPEN, "destination"],
  [SCOPE_PENDING, "ticketing-scope"],
]);

/** The list columns that say the same as an attention reason, such as "TBD" under Destination. */
export function queryAttentionColumns(label: string): string[] {
  const column = COLUMN_OF_REASON.get(label);
  return column ? [column] : [];
}

export function getQueryAttentionLabel(query: QueryAttentionInput): string | null {
  if (query.leadStage === "Lost") {
    const reason = query.lostReasonOther?.trim() || query.lostReason?.trim();
    return reason ? `Lost: ${reason}` : "Order lost";
  }
  if (!query.submittedToContractingAt) {
    return "Contracting handoff pending";
  }
  if (!query.contractingOwnerId) {
    return "Contracting SPOC unassigned";
  }
  if (!query.ticketingScope?.trim()) {
    return SCOPE_PENDING;
  }
  const needsTicketing = Boolean(query.ticketingScope && query.ticketingScope !== "Not required");
  if (needsTicketing && !query.ticketingOwnerId) {
    return "Ticketing SPOC unassigned";
  }
  if (!query.destination?.trim()) {
    return DESTINATION_OPEN;
  }
  if (!query.travelStartDate) {
    return DATES_OPEN;
  }
  return null;
}
