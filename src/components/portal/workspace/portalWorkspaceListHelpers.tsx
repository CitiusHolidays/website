"use client";

import type { ReactNode } from "react";
import { requestDocumentPreview } from "@/lib/portal/documentPreview";
import { errorWords } from "@/lib/portal/errorWords";
import { isRuntimeString } from "../../../lib/runtimeValues";
import type { ExpensesViewProps, ProposalsViewProps, QueriesViewProps } from "./portalViewTypes";

interface PortalGridRow {
  contractingStatus?: string;
  salesStatus?: string;
}

/** The name or code a row is known by. A name of ordinary length and a code never break across lines. */
export function strong(value: ReactNode) {
  const text = isRuntimeString(value) ? value : "";
  const keepTogether = text.length <= 24 || !text.includes(" ");
  return (
    <strong className={`font-medium ${keepTogether ? "whitespace-nowrap" : ""}`}>{value}</strong>
  );
}

export function isQueryConfirmed(rowOrForm: PortalGridRow | null | undefined) {
  return (
    rowOrForm?.salesStatus === "Order Confirmed" ||
    rowOrForm?.contractingStatus === "Order Confirmed"
  );
}

export function openPortalFile(url: string) {
  return requestDocumentPreview({ sourceUrl: url });
}

export function openQueryAttachment(
  attachmentId: string,
  _getQueryAttachmentUrl:
    | ExpensesViewProps["getExpenseAttachmentUrl"]
    | ProposalsViewProps["getProposalAttachmentUrl"]
    | QueriesViewProps["getQueryAttachmentUrl"],
  kind: "expense" | "proposal" | "query" = "query"
) {
  let routeKind = "query";
  if (kind === "proposal") {
    routeKind = "proposal";
  } else if (kind === "expense") {
    routeKind = "expense";
  }
  return Promise.resolve().then(() => {
    openPortalFile(`/api/portal/files/${routeKind}/${encodeURIComponent(attachmentId)}`);
  });
}

export function openFinalizedProposalPdf(
  proposalId: string,
  _getFinalizedPdfUrl:
    | ProposalsViewProps["getFinalizedPdfUrl"]
    | QueriesViewProps["getFinalizedPdfUrl"]
) {
  return Promise.resolve().then(() => {
    openPortalFile(`/api/portal/files/proposal-finalized/${encodeURIComponent(proposalId)}`);
  });
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- This function is the parser at the caught-error I/O boundary and validates before reading fields.
export function formatConvexError(cause: unknown, fallback: string) {
  return errorWords(cause) ?? fallback;
}
