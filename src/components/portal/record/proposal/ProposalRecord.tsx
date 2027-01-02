"use client";

import { api } from "@convex/_generated/api";
import { useMemo } from "react";
import { proposalBadgeStatus, proposalWorkflowLabel } from "@/lib/portal/proposalListPresentation";
import { useTrackedPaginatedQuery, useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import type { PortalProposalListRow } from "../../workspace/portalViewTypes";
import {
  openFinalizedProposalPdf,
  openQueryAttachment,
} from "../../workspace/portalWorkspaceListHelpers";
import { StatusBadge } from "../../workspace/portalWorkspaceListUi";
import { linkedQueryCount, previewQueries } from "../../workspace/proposalList/linkedQueryPreview";
import { editedLine } from "../editedLine";
import { askedFact } from "../missingFact";
import { canReadQueryRecord } from "../query/queryRecordModel";
import {
  RecordBody,
  RecordHeader,
  RecordLoading,
  RecordMissing,
  RecordTitle,
} from "../RecordDocument";
import { RecordFileRow, RecordLinkRow, RecordRows, RecordSectionAction } from "../RecordParts";
import { MissingFactPrompt, RecordSection } from "../RecordSection";
import { RECORD_NAMES } from "../recordNames";
import type { RecordDocumentProps, RecordWorkspace } from "../recordTypes";
import { listedRow, useSteadyRow } from "../useRecordRow";
import {
  canReadProposal,
  missingFacts,
  priceFacts,
  progressFacts,
  proposalChips,
  proposalRecordActions,
} from "./proposalRecordModel";

const { area: AREA, noun: NOUN } = RECORD_NAMES.proposal;
const QUERIES_PER_PAGE = 50;

/**
 * A proposal from the list, or read by itself. The list carries its first three queries and the
 * proposal alone carries none, so the rest come from the proposal's own list of queries.
 */
function useProposal(id: string, workspace: RecordWorkspace, readable: boolean) {
  const listed: PortalProposalListRow | undefined = listedRow(workspace.proposals, id);
  const read = useTrackedQuery(
    api.crm.proposals.getListRow,
    readable && !listed ? { proposalId: id } : "skip"
  );
  const holdsAll = listed && linkedQueryCount(listed) <= previewQueries(listed).length;
  const links = useTrackedPaginatedQuery(
    api.crm.proposals.listLinkedQueriesPage,
    readable && !holdsAll ? { proposalId: id } : "skip",
    { initialNumItems: QUERIES_PER_PAGE }
  );
  const { results: queries, status } = links;
  // One object while nothing changes: useSteadyRow compares it with the last one.
  const row = useMemo((): PortalProposalListRow | null | undefined => {
    if (listed) {
      return queries.length > 0 ? { ...listed, queryPreview: queries } : listed;
    }
    if (!read || status === "LoadingFirstPage") {
      return read === null ? null : undefined;
    }
    return {
      ...read,
      hasCollaborators: read.collaboratorStaffIds.length > 0,
      linkedQueryCount: queries.length,
      query: null,
      queryId: undefined,
      queryPreview: queries,
    };
  }, [listed, queries, read, status]);
  return { links, row };
}

export function ProposalRecord({ id, workspace }: RecordDocumentProps) {
  const readable = canReadProposal(workspace);
  const { links, row } = useProposal(id, workspace, readable);
  const proposal = useSteadyRow<PortalProposalListRow>(row);
  if (proposal === null || (workspace.canFetch && !readable)) {
    return <RecordMissing area={AREA} noun={NOUN} />;
  }
  return proposal ? (
    <ProposalDocument
      loadMoreQueries={
        links.status === "CanLoadMore" ? () => links.loadMore(QUERIES_PER_PAGE) : undefined
      }
      proposal={proposal}
      workspace={workspace}
    />
  ) : (
    <RecordLoading area={AREA} noun={NOUN} />
  );
}

function ProposalDocument({
  loadMoreQueries,
  proposal,
  workspace,
}: {
  loadMoreQueries?: () => void;
  proposal: PortalProposalListRow;
  workspace: RecordWorkspace;
}) {
  const { main, menu, openFiles } = proposalRecordActions(proposal, workspace);
  const asked = askedFact([main, ...menu], missingFacts(proposal));
  return (
    <>
      <RecordHeader
        actions={menu}
        area={AREA}
        code={proposal.proposalCode ?? ""}
        edited={editedLine(proposal.lastEditedAt ?? proposal.updatedAt, proposal.lastEditedByName)}
        main={main}
        noun={NOUN}
        state={
          <StatusBadge
            domain="proposal"
            label={proposalWorkflowLabel(proposal)}
            status={proposalBadgeStatus(proposal)}
          />
        }
      />
      <RecordBody>
        <RecordTitle
          chips={proposalChips(proposal)}
          title={proposal.clientName || proposal.proposalCode || "Proposal"}
        />
        <div className="mt-6">
          <MissingFactPrompt asked={asked} />
          {asked?.id === "itinerary" ? null : (
            <RecordSection title="Itinerary">
              {proposal.itinerarySummary?.trim() ? (
                <p className="max-w-prose whitespace-pre-line text-pretty break-words text-brand-dark text-sm leading-relaxed">
                  {proposal.itinerarySummary.trim()}
                </p>
              ) : (
                <p className="text-brand-muted text-sm">No itinerary yet.</p>
              )}
            </RecordSection>
          )}
          <RecordSection
            action={
              loadMoreQueries ? (
                <RecordSectionAction label="Show more" onSelect={loadMoreQueries} />
              ) : null
            }
            title="Linked queries"
          >
            <LinkedQueryRows proposal={proposal} workspace={workspace} />
          </RecordSection>
          <RecordSection facts={priceFacts(proposal)} title="Price per person" />
          <RecordSection
            action={<RecordSectionAction label="All files" onSelect={openFiles} />}
            title="Files"
          >
            <ProposalFiles proposal={proposal} workspace={workspace} />
          </RecordSection>
          <RecordSection facts={progressFacts(proposal)} title="Progress" />
        </div>
      </RecordBody>
    </>
  );
}

function LinkedQueryRows({
  proposal,
  workspace,
}: {
  proposal: PortalProposalListRow;
  workspace: RecordWorkspace;
}) {
  const queries = previewQueries(proposal);
  if (queries.length === 0) {
    return <p className="text-brand-muted text-sm">None</p>;
  }
  const linked = canReadQueryRecord(workspace);
  return (
    <RecordRows>
      {queries.map(({ clientName, id, paxCount, queryCode }) => (
        <RecordLinkRow
          code={queryCode}
          href={
            linked && id ? `/portal/queries?open=query&id=${encodeURIComponent(id)}` : undefined
          }
          key={id ?? queryCode}
          meta={[clientName, paxCount ? `${paxCount} pax` : ""].filter(Boolean).join(" · ")}
        />
      ))}
    </RecordRows>
  );
}

function ProposalFiles({
  proposal,
  workspace,
}: {
  proposal: PortalProposalListRow;
  workspace: RecordWorkspace;
}) {
  const { attachmentCount = 0, attachments = [], finalizedPdf } = proposal;
  if (!(finalizedPdf || attachments.length > 0)) {
    return <p className="text-brand-muted text-sm">No file yet.</p>;
  }
  const others = attachmentCount - attachments.length;
  return (
    <RecordRows>
      {finalizedPdf ? (
        <RecordFileRow
          meta="Proposal Doc"
          name={finalizedPdf.fileName}
          onOpen={() => openFinalizedProposalPdf(String(proposal.id), workspace.getFinalizedPdfUrl)}
        />
      ) : null}
      {attachments.map((file) => (
        <RecordFileRow
          key={file.id}
          meta="Working file"
          name={file.fileName}
          onOpen={() =>
            openQueryAttachment(file.id, workspace.getProposalAttachmentUrl, "proposal")
          }
        />
      ))}
      {others > 0 ? (
        <li className="portal-record-row text-brand-muted">{others} more under All files</li>
      ) : null}
    </RecordRows>
  );
}
