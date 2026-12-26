import type { PortalProposalListRow, ProposalsViewProps } from "../portalViewTypes";

export type ProposalCommands = Pick<ProposalsViewProps, "openModal" | "sendProposalToSales">;

/** What a row and its open record can do with a proposal, apart from Delete. */
export function proposalActions(
  row: PortalProposalListRow,
  { openModal, sendProposalToSales }: ProposalCommands
) {
  const proposalId = String(row.id);
  const { proposalRevision, queryId } = row;
  const collaborator = { proposalId, queryCode: row.proposalCode };
  return {
    edit: () => openModal("proposal", { entityId: proposalId, focusedDetailType: "proposal" }),
    invite: () => openModal("addProposalCollaborator", collaborator),
    openFiles: () => openModal("commercialFiles", { entityId: proposalId, entryPoint: "proposal" }),
    /** The next step of a draft made for a query. */
    sendToSales:
      row.status === "Draft" && queryId
        ? () => sendProposalToSales({ proposalId, proposalRevision, queryId })
        : null,
    unshare: row.hasCollaborators
      ? () => openModal("removeProposalCollaborator", collaborator)
      : null,
  };
}
