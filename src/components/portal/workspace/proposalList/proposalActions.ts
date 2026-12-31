import type { PortalProposalListRow, ProposalsViewProps } from "../portalViewTypes";
import { linkedQueryCount } from "./linkedQueryPreview";

export type ProposalCommands = Pick<ProposalsViewProps, "openModal" | "sendProposalToSales">;

/** What a row and its open record can do with a proposal, apart from Delete. */
export function proposalActions(
  row: PortalProposalListRow,
  { openModal, sendProposalToSales }: ProposalCommands
) {
  const proposalId = String(row.id);
  const { proposalRevision, queriesToSend = [] } = row;
  const shared = linkedQueryCount(row) > 1;
  const collaborator = { proposalId, queryCode: row.proposalCode };
  // The server's answer for this person. It refuses the rest, so it is not offered.
  const ifEditable = (action: () => void) => (row.canEdit ? action : null);
  return {
    edit: ifEditable(() =>
      openModal("proposal", { entityId: proposalId, focusedDetailType: "proposal" })
    ),
    invite: ifEditable(() => openModal("addProposalCollaborator", collaborator)),
    openFiles: () => openModal("commercialFiles", { entityId: proposalId, entryPoint: "proposal" }),
    /** The next step for each linked query that still waits for this revision. */
    sendsToSales: queriesToSend.map(({ id: queryId, queryCode }) => ({
      /** Names the query when the proposal answers several. */
      forQuery: shared ? ` for ${queryCode}` : "",
      queryCode,
      queryId,
      send: () => sendProposalToSales({ proposalId, proposalRevision, queryId }),
    })),
    unshare: row.hasCollaborators
      ? ifEditable(() => openModal("removeProposalCollaborator", collaborator))
      : null,
  };
}
