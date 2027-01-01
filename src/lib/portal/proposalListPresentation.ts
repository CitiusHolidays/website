import { isRuntimeString } from "../runtimeValues";
export type ProposalAttentionTone = "danger" | "info" | "warning" | undefined;

interface ProposalAttentionInput {
  createdAt?: string;
  /** Of the linked queries: how many orders are confirmed, how many lost. */
  decisions?: { confirmed: number; lost: number; total: number };
  pricingEnteredAt?: string | null;
  queries?: Array<{ contractingOwnerId?: string | null }>;
  /** Left out by a caller that does not know which queries can still be sent. */
  queriesToSend?: readonly { id: string }[];
  query?: { contractingOwnerId?: string | null } | null;
  queryPreview?: Array<{ contractingOwnerId?: string | null }>;
  sentToClientAt?: string | null;
  status?: string;
  updatedAt?: string;
}

export interface ProposalAttention {
  label: string;
  tone: ProposalAttentionTone;
}

/** The word for a proposal whose queries are all decided, with what it means. Otherwise null. */
function decidedPresentation({ decisions, status }: ProposalAttentionInput) {
  if (!decisions?.total || status === "Rejected") {
    return null;
  }
  const { confirmed, lost, total } = decisions;
  if (confirmed === total) {
    return { meaning: "Confirmed: the order is confirmed", status: "Confirmed" };
  }
  if (lost === total) {
    return { meaning: "Lost: the order is lost", status: "Lost" };
  }
  return confirmed + lost === total
    ? {
        meaning: "Decided: nothing left to do",
        status: `${confirmed} confirmed, ${lost} lost`,
      }
    : null;
}

/** ", 1 of 3 decided" while some of several queries still wait for Sales. */
function decidedSoFar({ decisions }: ProposalAttentionInput) {
  const decided = decisions ? decisions.confirmed + decisions.lost : 0;
  return decisions && decided > 0 && decided < decisions.total
    ? `, ${decided} of ${decisions.total} decided`
    : "";
}

/** The status whose colour and meaning the badge takes: the order's own once all is decided. */
export function proposalBadgeStatus(proposal: ProposalAttentionInput): string | undefined {
  return decidedPresentation(proposal)?.status ?? proposal.status;
}

export function proposalWorkflowLabel(
  proposal: ProposalAttentionInput | string | null | undefined
): string {
  const row = isRuntimeString(proposal) ? { status: proposal } : proposal;
  if (!row) {
    return "Draft";
  }
  const decided = decidedPresentation(row);
  if (decided) {
    return decided.status;
  }
  const sent = row.status === "Sent" ? "With Sales" : row.status || "Draft";
  return `${row.sentToClientAt ? "Sent to Client" : sent}${decidedSoFar(row)}`;
}

const OVERDUE_DRAFT_DAYS = 3;

export function getProposalAttention(
  proposal: ProposalAttentionInput,
  now = Date.now()
): ProposalAttention {
  let linkedQueries = proposal.queryPreview ?? proposal.queries ?? [];
  if (linkedQueries.length === 0 && proposal.query) {
    linkedQueries = [proposal.query];
  }
  if (linkedQueries.length === 0) {
    return { label: "Blocked: no linked query", tone: "danger" };
  }
  const decided = decidedPresentation(proposal);
  if (decided) {
    return { label: decided.meaning, tone: undefined };
  }
  if (linkedQueries.some((query) => !query.contractingOwnerId)) {
    return { label: "Contracting SPOC unassigned", tone: "warning" };
  }
  if (proposal.status === "Rejected") {
    return { label: "Blocked: proposal rejected", tone: "danger" };
  }
  if (proposal.sentToClientAt) {
    return { label: "Client delivery recorded", tone: undefined };
  }
  if (proposal.status === "Sent") {
    return {
      label: `With Sales: awaiting Sales Decision${decidedSoFar(proposal)}`,
      tone: "info",
    };
  }
  if (proposal.status === "Accepted") {
    return { label: "Accepted: the proposal was agreed", tone: undefined };
  }
  if (proposal.queriesToSend?.length === 0) {
    return { label: "Nothing to send: every linked query is confirmed or lost", tone: undefined };
  }
  if (!proposal.pricingEnteredAt) {
    return { label: "Costing not started", tone: "warning" };
  }
  const referenceTime = Date.parse(proposal.updatedAt || proposal.createdAt || "");
  const ageDays = Number.isFinite(referenceTime)
    ? Math.max(0, Math.floor((now - referenceTime) / 86_400_000))
    : 0;
  if (ageDays >= OVERDUE_DRAFT_DAYS) {
    return { label: `Draft overdue: ${ageDays} days`, tone: "warning" };
  }
  return { label: "Draft in progress", tone: undefined };
}
