"use client";

import { EntityModal } from "@/components/portal/EntityModal";
import { SPREADSHEET_MODALS } from "@/lib/portal/workspaceContract";
import type { PortalTravelBatchModalWorkspaceSlice } from "./portalModalWorkspaceTypes";

/** The workspace's form. Every kind saves through the workspace's one `submit`, which holds the form. */
export function TravelBatchEntityModalBridge({
  workspace,
}: {
  workspace: PortalTravelBatchModalWorkspaceSlice;
}) {
  return (
    <EntityModal
      access={workspace.access}
      attachFinalizedPdf={workspace.attachFinalizedPdf}
      attachProposalFile={workspace.attachProposalFile}
      attachQueryFile={workspace.attachQueryFile}
      close={workspace.closeModal}
      error={workspace.error}
      fieldErrors={workspace.fieldErrors}
      form={workspace.form}
      generateFinalizedPdfUploadUrl={workspace.generateFinalizedPdfUploadUrl}
      generateProposalUploadUrl={workspace.generateProposalUploadUrl}
      generateQueryUploadUrl={workspace.generateQueryUploadUrl}
      getFinalizedPdfUrl={workspace.getFinalizedPdfUrl}
      getProposalAttachmentUrl={workspace.getProposalAttachmentUrl}
      getQueryAttachmentUrl={workspace.getQueryAttachmentUrl}
      has={workspace.has}
      isSaving={workspace.isSaving}
      jobCards={workspace.jobCards}
      leaveBalances={workspace.leaveBalances}
      leaveHeadApproverCandidates={workspace.leaveHeadApproverCandidates}
      modal={
        SPREADSHEET_MODALS.some((modal) => modal === workspace.modal) ||
        workspace.modal === "commercialFiles"
          ? null
          : workspace.modal
      }
      patchForm={workspace.patchForm}
      pendingExpenseProofFiles={workspace.pendingExpenseProofFiles}
      pendingProposalFiles={workspace.pendingProposalFiles}
      pendingQueryFiles={workspace.pendingQueryFiles}
      pnrs={workspace.pnrs}
      proposals={workspace.proposals}
      queries={workspace.queries}
      removeFinalizedPdf={workspace.removeFinalizedPdf}
      removeProposalAttachment={workspace.removeProposalAttachment}
      removeQueryAttachment={workspace.removeQueryAttachment}
      setPendingExpenseProofFiles={workspace.setPendingExpenseProofFiles}
      setPendingProposalFiles={workspace.setPendingProposalFiles}
      setPendingQueryFiles={workspace.setPendingQueryFiles}
      submit={workspace.submit}
      team={workspace.team}
      travellers={workspace.travellers}
      travellersWithoutVisa={workspace.travellersWithoutVisa}
      updateForm={workspace.updateForm}
      visas={workspace.visas}
    />
  );
}
