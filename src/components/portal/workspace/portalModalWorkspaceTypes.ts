import type { PortalWorkspaceImplementationState } from "@/components/portal/usePortalWorkspaceState";
import type { PortalAccessSlice } from "./portalViewTypes";

type PortalWorkspaceState = PortalWorkspaceImplementationState;

type PortalTravelBatchModalWorkspaceBase = Pick<
  PortalWorkspaceState,
  | "attachFinalizedPdf"
  | "attachProposalFile"
  | "attachQueryFile"
  | "closeModal"
  | "error"
  | "fieldErrors"
  | "form"
  | "generateFinalizedPdfUploadUrl"
  | "generateProposalUploadUrl"
  | "generateQueryUploadUrl"
  | "getExpenseAttachmentUrl"
  | "getFinalizedPdfUrl"
  | "getProposalAttachmentUrl"
  | "getQueryAttachmentUrl"
  | "has"
  | "isSaving"
  | "leaveBalances"
  | "modal"
  | "patchForm"
  | "pendingExpenseProofFiles"
  | "pendingProposalFiles"
  | "pendingQueryFiles"
  | "removeExpenseProof"
  | "removeFinalizedPdf"
  | "removeProposalAttachment"
  | "removeQueryAttachment"
  | "setPendingExpenseProofFiles"
  | "setPendingProposalFiles"
  | "setPendingQueryFiles"
  | "submit"
  | "updateForm"
>;

/**
 * Exact production workspace contract consumed by the entity-modal bridge.
 * Query-backed collections are normalized before crossing this boundary.
 */
export type PortalTravelBatchModalWorkspaceSlice = PortalTravelBatchModalWorkspaceBase & {
  access: PortalAccessSlice;
  jobCards: NonNullable<PortalWorkspaceState["jobCards"]>;
  leaveHeadApproverCandidates: NonNullable<PortalWorkspaceState["leaveHeadApproverCandidates"]>;
  pnrs: NonNullable<PortalWorkspaceState["pnrs"]>;
  proposals: NonNullable<PortalWorkspaceState["proposals"]>;
  queries: NonNullable<PortalWorkspaceState["queries"]>;
  team: PortalWorkspaceState["dialogTeam"];
  travellers: NonNullable<PortalWorkspaceState["travellers"]>;
  /** Undefined while the dialog's own query is still loading. */
  travellersWithoutVisa: PortalWorkspaceState["travellersWithoutVisa"];
  visas: NonNullable<PortalWorkspaceState["visas"]>;
};
