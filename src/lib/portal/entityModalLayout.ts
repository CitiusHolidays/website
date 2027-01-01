export type EntityModalSize = "compact" | "medium" | "wide" | "full";

const ENTITY_MODAL_SIZES = {
  addJobCardCollaborator: "compact",
  addProposalCollaborator: "compact",
  approvalDecide: "compact",
  assignContracting: "compact",
  assignContractingOwner: "compact",
  assignJobCardCreator: "compact",
  assignOperationsOwner: "compact",
  assignQueryTeams: "medium",
  assignQueryTicketing: "compact",
  assignTicketingOwner: "compact",
  expense: "wide",
  expenseReject: "compact",
  invoice: "medium",
  jobCard: "full",
  leave_create: "wide",
  pnr: "wide",
  proposal: "full",
  proposalAttachments: "wide",
  proposalFinalizedPdf: "wide",
  query: "full",
  queryAttachments: "wide",
  queryStatus: "medium",
  removeJobCardCollaborator: "compact",
  removeProposalCollaborator: "compact",
  salesDecision: "compact",
  seat: "medium",
  staff: "full",
  ticket: "wide",
  travelBatch: "full",
  traveller: "full",
} satisfies Record<string, EntityModalSize>;

export function getEntityModalSize(modal: string | null | undefined): EntityModalSize {
  if (!modal) {
    return "full";
  }
  return hasOwnKey(ENTITY_MODAL_SIZES, modal) ? ENTITY_MODAL_SIZES[modal] : "full";
}

export function getEntityModalFieldColumns(modal: string | null | undefined): 1 | 2 {
  return getEntityModalSize(modal) === "compact" ? 1 : 2;
}

import { hasOwnKey } from "../runtimeValues";
