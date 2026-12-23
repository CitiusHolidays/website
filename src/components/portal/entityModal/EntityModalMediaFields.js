"use client";

import { api } from "@convex/_generated/api";
import {
  FileRow,
  FinalizedProposalPdfPanel,
  formatDate,
  formatFileSize,
  QueryAttachmentsPanel,
} from "@/components/portal/PortalModalForm";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import {
  useTrackedPaginatedQuery as usePaginatedQuery,
  useTrackedQuery as useQuery,
} from "@/lib/portal/trackedConvexSubscriptions";

function commercialEntryPointFor(modal, form) {
  if (modal === "queryAttachments") {
    return { entityId: form.queryId, entryPoint: "query" };
  }
  if (modal === "proposalAttachments") {
    return { entityId: form.proposalId, entryPoint: "proposal" };
  }
  return null;
}

function LinkedCommercialFiles({ files }) {
  if (!files?.length) {
    return null;
  }
  return (
    <section
      aria-labelledby="linked-commercial-files"
      className="mt-6 border-brand-border border-t pt-6"
    >
      <h3
        className="font-heading font-semibold text-base text-brand-dark"
        id="linked-commercial-files"
      >
        Linked commercial files
      </h3>
      <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted">
        Read-only files shared from linked Queries and Proposals.
      </p>
      <ul className="mt-2">
        {files.map((file) => {
          const href =
            file.fileKind === "proposalDoc"
              ? `/api/portal/files/proposal-finalized/${encodeURIComponent(file.sourceId)}`
              : `/api/portal/files/${file.sourceType}/${encodeURIComponent(file.attachmentId)}`;
          return (
            <FileRow
              key={`${file.sourceType}:${file.attachmentId}`}
              meta={`${file.sourceLabel} · ${formatFileSize(file.fileSize)} · ${formatDate(file.createdAt)}`}
              name={file.fileName}
            >
              <a className="portal-small-btn" href={href} rel="noopener noreferrer" target="_blank">
                View
              </a>
            </FileRow>
          );
        })}
      </ul>
    </section>
  );
}

export function EntityModalMediaFields({
  modal,
  form,

  has,

  proposals,

  generateQueryUploadUrl,
  attachQueryFile,
  getQueryAttachmentUrl,
  removeQueryAttachment,
  generateProposalUploadUrl,
  attachProposalFile,
  getProposalAttachmentUrl,
  removeProposalAttachment,
  generateFinalizedPdfUploadUrl,
  attachFinalizedPdf,
  getFinalizedPdfUrl,
  removeFinalizedPdf,
}) {
  const queryAttachmentPage = usePaginatedQuery(
    api.crm.queryAttachments.listForQuery,
    modal === "queryAttachments" && form.queryId ? { queryId: form.queryId } : "skip",
    { initialNumItems: 50 }
  );
  const queryAttachments =
    queryAttachmentPage.status === "LoadingFirstPage" ? [] : queryAttachmentPage.results;
  const commercialEntryPoint = commercialEntryPointFor(modal, form);
  const commercialFiles = useQuery(
    api.crm.commercialRecordChainReads.listForEntryPoint,
    commercialEntryPoint?.entityId ? commercialEntryPoint : "skip"
  );
  const linkedCommercialFiles = (commercialFiles ?? []).filter((file) => file.readOnly);
  const handleLoadMore = () => {
    queryAttachmentPage.loadMore(50);
  };

  return (
    <>
      {modal === "queryAttachments" && (
        <div className="md:col-span-2">
          <QueryAttachmentsPanel
            attachments={queryAttachments}
            attachQueryFile={attachQueryFile}
            canManage={has(P.MANAGE_QUERIES)}
            generateQueryUploadUrl={generateQueryUploadUrl}
            getQueryAttachmentUrl={getQueryAttachmentUrl}
            isLoadingMore={queryAttachmentPage.status === "LoadingMore"}
            onLoadMore={handleLoadMore}
            queryId={form.queryId}
            removeQueryAttachment={removeQueryAttachment}
            showLoadMore={queryAttachmentPage.status === "CanLoadMore"}
          />
          <LinkedCommercialFiles files={linkedCommercialFiles} />
        </div>
      )}
      {modal === "proposalAttachments" && (
        <div className="md:col-span-2">
          <QueryAttachmentsPanel
            attachmentKind="proposal"
            attachments={
              proposals.find((proposal) => proposal.id === form.proposalId)?.attachments || []
            }
            attachQueryFile={attachProposalFile}
            canManage={false}
            entityId={form.proposalId}
            generateQueryUploadUrl={generateProposalUploadUrl}
            getQueryAttachmentUrl={getProposalAttachmentUrl}
            idField="proposalId"
            removeQueryAttachment={removeProposalAttachment}
            uploadLabel="Upload Working File"
          />
          <LinkedCommercialFiles files={linkedCommercialFiles} />
        </div>
      )}
      {modal === "proposalFinalizedPdf" && (
        <div className="md:col-span-2">
          <FinalizedProposalPdfPanel
            attachFinalizedPdf={attachFinalizedPdf}
            canSend={false}
            finalizedPdf={
              proposals.find((proposal) => proposal.id === form.proposalId)?.finalizedPdf || null
            }
            generateFinalizedPdfUploadUrl={generateFinalizedPdfUploadUrl}
            getFinalizedPdfUrl={getFinalizedPdfUrl}
            proposalId={form.proposalId}
            removeFinalizedPdf={removeFinalizedPdf}
          />
        </div>
      )}
    </>
  );
}
