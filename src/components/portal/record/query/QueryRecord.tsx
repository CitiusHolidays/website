"use client";

import { api } from "@convex/_generated/api";
import { formatMoney } from "@convex/lib/money";
import Link from "next/link";
import {
  openFinalizedProposalPdf,
  openQueryAttachment,
} from "@/components/portal/workspace/portalWorkspaceListHelpers";
import { StatusBadge } from "@/components/portal/workspace/portalWorkspaceListUi";
import { formatDisplayDate } from "@/lib/formatDate";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { buildJobCardHref } from "@/lib/portal/dashboardLinks";
import {
  queryJobCardHandoffLabel,
  shouldShowJobCardHandoff,
} from "@/lib/portal/jobCardHandoffPresentation";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import {
  RecordBody,
  RecordHeader,
  RecordLoading,
  RecordMissing,
  RecordTitle,
} from "../RecordDocument";
import { RecordFileRow, RecordRows, RecordSectionAction } from "../RecordParts";
import { RecordFieldPrompt, RecordFormPrompt, RecordSection } from "../RecordSection";
import { RECORD_NAMES } from "../recordNames";
import { recordPreview } from "../recordPreviews";
import { type RecordSave, saveRecord } from "../recordSave";
import type { RecordDocumentProps, RecordWorkspace } from "../recordTypes";
import { listedQuery } from "./listedQuery";
import {
  CLIENT_FIELDS,
  COMMERCIAL_FIELDS,
  canReadQueryRecord,
  clientFacts,
  commercialFacts,
  type QueryDetail,
  queryActions,
  queryChips,
  queryEvents,
  queryFormValues,
  queryMissingFact,
  teamFacts,
  tripFacts,
  tripFields,
} from "./queryRecordModel";

const { area: AREA, noun: NOUN } = RECORD_NAMES.query;

/** A Sales Query, read in full without opening its form. */
export function QueryRecord({ id, workspace }: RecordDocumentProps) {
  const readable = canReadQueryRecord(workspace);
  const query = useTrackedQuery(api.crm.queries.getDetail, readable ? { queryId: id } : "skip");
  if (query === null || (workspace.canFetch && !readable)) {
    return <RecordMissing area={AREA} noun={NOUN} />;
  }
  if (query) {
    return <QueryDocument query={query} workspace={workspace} />;
  }
  const preview = recordPreview({ id, kind: "query" }, workspace);
  return (
    <RecordLoading
      area={AREA}
      noun={NOUN}
      preview={preview}
      state={preview ? stageBadge(listedQuery(workspace, id)?.leadStage) : undefined}
    />
  );
}

function stageBadge(leadStage: string | undefined) {
  return <StatusBadge domain="queryLeadStage" status={leadStage || "Inquiry"} />;
}

function QueryDocument({ query, workspace }: { query: QueryDetail; workspace: RecordWorkspace }) {
  const { assign, canManage, files, main, menu } = queryActions(query, workspace);
  const values = queryFormValues(query);
  const save: RecordSave = (patch, opened) =>
    saveRecord({
      commands: { commercial: { updateQuery: workspace.updateQuery } },
      form: values,
      modal: "query",
      opened,
      patch: patch.travelInBatches === "No" ? { ...patch, batchingNotes: "" } : patch,
      workspace,
    });
  const editing = (fields: typeof CLIENT_FIELDS) =>
    canManage
      ? {
          fields,
          save,
          values: Object.fromEntries(fields.map(({ name }) => [name, values[name] ?? ""])),
        }
      : undefined;
  return (
    <>
      <RecordHeader
        actions={menu}
        area={AREA}
        code={query.queryCode}
        edited={`Edited ${formatDisplayDate(query.updatedAt)}`}
        main={main}
        noun={NOUN}
        state={stageBadge(query.leadStage)}
      />
      <RecordBody>
        <RecordTitle chips={queryChips(query)} title={query.clientName} />
        <div className="mt-6">
          <QueryPrompt
            assign={assign?.onSelect}
            canManage={canManage}
            editing={editing}
            query={query}
          />
          <RecordSection
            edit={editing(tripFields(workspace.access))}
            facts={tripFacts(query)}
            title="Trip"
          />
          <RecordSection edit={editing(CLIENT_FIELDS)} facts={clientFacts(query)} title="Client" />
          <RecordSection
            action={
              assign ? <RecordSectionAction label="Assign" onSelect={assign.onSelect} /> : null
            }
            facts={teamFacts(query)}
            title="Team"
          />
          <RecordSection
            edit={editing(COMMERCIAL_FIELDS)}
            facts={commercialFacts(query)}
            title="Commercial"
          />
          <RecordSection
            action={
              files ? <RecordSectionAction label="All files" onSelect={files.onSelect} /> : null
            }
            title="Proposals and files"
          >
            <QueryFiles query={query} workspace={workspace} />
          </RecordSection>
          <RecordSection title="Activity">
            <ol className="space-y-2.5 text-sm">
              {queryEvents(query).map(({ at, label }) => (
                <li className="flex flex-wrap justify-between gap-x-4" key={label}>
                  <span className="text-brand-dark">{label}</span>
                  <span className="text-brand-muted tabular-nums">{at}</span>
                </li>
              ))}
            </ol>
          </RecordSection>
        </div>
      </RecordBody>
    </>
  );
}

function QueryPrompt({
  assign,
  canManage,
  editing,
  query,
}: {
  assign?: () => void;
  canManage: boolean;
  editing: (
    fields: typeof CLIENT_FIELDS
  ) => Pick<Parameters<typeof RecordFieldPrompt>[0], "fields" | "save" | "values"> | undefined;
  query: QueryDetail;
}) {
  const missing = queryMissingFact(query, { canAssign: Boolean(assign), canManage });
  if (!missing) {
    return null;
  }
  const { actionLabel, fields, message } = missing;
  const edit = fields ? editing(fields) : undefined;
  if (edit) {
    return (
      <RecordFieldPrompt actionLabel={actionLabel} key={actionLabel} message={message} {...edit} />
    );
  }
  return assign ? (
    <RecordFormPrompt actionLabel={actionLabel} message={message} onSelect={assign} />
  ) : null;
}

function QueryFiles({ query, workspace }: { query: QueryDetail; workspace: RecordWorkspace }) {
  const { attachments, proposalDocument, proposalPreview: proposal } = query;
  const showJobCard = shouldShowJobCardHandoff(query);
  if (!(proposal || proposalDocument || attachments.length > 0 || showJobCard)) {
    return <p className="text-brand-muted text-sm">No proposal or file yet.</p>;
  }
  return (
    <RecordRows>
      {proposal ? (
        <li className="portal-record-row">
          <span className="min-w-0 truncate font-medium text-brand-dark">
            {proposal.proposalCode} · revision {proposal.proposalRevision}
          </span>
          <span className="shrink-0 text-[length:var(--portal-meta-size)] text-brand-muted">
            {proposal.status} · {formatMoney(proposal.costPrice)} per pax
          </span>
        </li>
      ) : null}
      {proposalDocument ? (
        <RecordFileRow
          meta="Proposal document"
          name={proposalDocument.fileName}
          onOpen={() =>
            openFinalizedProposalPdf(proposalDocument.proposalId, workspace.getFinalizedPdfUrl)
          }
        />
      ) : null}
      {attachments.map((file) => (
        <RecordFileRow
          key={file.id}
          meta="Reference itinerary"
          name={file.fileName}
          onOpen={() => openQueryAttachment(file.id, workspace.getQueryAttachmentUrl, "query")}
        />
      ))}
      {showJobCard ? <JobCardRow linked={workspace.has(P.VIEW_JOB_CARDS)} query={query} /> : null}
    </RecordRows>
  );
}

/** `linked`: this person may open Job Cards. */
function JobCardRow({ linked, query }: { linked: boolean; query: QueryDetail }) {
  const label = queryJobCardHandoffLabel({
    jobCardCode: query.jobCardCode,
    salesStatus: query.salesStatus,
    ticketingScope: query.ticketingScope,
  });
  return (
    <li>
      {query.jobCardId && linked ? (
        <Link
          className="portal-record-row font-medium text-citius-blue"
          href={buildJobCardHref(query.jobCardId)}
          prefetch={false}
        >
          <span className="min-w-0 truncate">{label}</span>
          {query.jobCardCode ? (
            <span className="shrink-0 font-normal text-[length:var(--portal-meta-size)] text-brand-muted">
              Job Card
            </span>
          ) : null}
        </Link>
      ) : (
        <span className="portal-record-row text-brand-muted">{label}</span>
      )}
    </li>
  );
}
