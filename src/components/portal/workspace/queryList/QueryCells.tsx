"use client";

import { FileText, Paperclip } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { usePortalToast } from "@/components/portal/PortalToast";
import { Button } from "@/components/ui/application-button";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { buildJobCardHref } from "@/lib/portal/dashboardLinks";
import { queryJobCardHandoffLabel } from "@/lib/portal/jobCardHandoffPresentation";
import { timeInStage } from "@/lib/portal/queryListPresentation";
import type { PortalQueryListRow, QueriesViewProps } from "../portalViewTypes";
import {
  formatConvexError,
  openFinalizedProposalPdf,
  openQueryAttachment,
} from "../portalWorkspaceListHelpers";
import { StatusBadge } from "../portalWorkspaceListUi";

/** A link inside a row: one line, and a full target where it is tapped on a card. */
const CELL_LINK =
  "inline-flex min-h-9 max-w-full items-center gap-1.5 text-citius-blue underline-offset-2 hover:underline max-md:-mt-2.5 max-md:min-h-11";

/** Says that a fact is still open, quieter than the facts around it. */
export function Missing({ children }: { children: ReactNode }) {
  return <span className="whitespace-nowrap text-brand-muted">{children}</span>;
}

export function StageCell({ row, today }: { row: PortalQueryListRow; today: string }) {
  const stage = row.leadStage || "Inquiry";
  const time = timeInStage(row.salesStageChangedAt, today);
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <StatusBadge domain="queryLeadStage" label={stage} status={stage} />
      {time ? (
        <span className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
          {time}
          <span className="sr-only"> in this stage</span>
        </span>
      ) : null}
    </span>
  );
}

/** The Job Card by its number: a link for those who may open Job Cards. */
export function JobCardCell({ row }: { row: PortalQueryListRow }) {
  const mayOpen = usePortalServerAccess()?.permissions?.includes(P.VIEW_JOB_CARDS);
  const label = queryJobCardHandoffLabel({
    jobCardCode: row.jobCardCode,
    salesStatus: row.salesStatus,
    ticketingScope: row.ticketingScope,
  });
  return row.jobCardId && mayOpen ? (
    <Link className={CELL_LINK} href={buildJobCardHref(row.jobCardId)} prefetch={false}>
      <span className="truncate">{label}</span>
    </Link>
  ) : (
    <span className="whitespace-nowrap">{label}</span>
  );
}

function FileLink({
  icon,
  name,
  onOpen,
}: {
  icon: ReactNode;
  name: string;
  onOpen: () => Promise<void>;
}) {
  const toast = usePortalToast();
  const open = () => {
    onOpen().catch((error) => toast.error(formatConvexError(error, "Unable to open file.")));
  };
  return (
    <Button className={CELL_LINK} onClick={open} title={name} type="button">
      {icon}
      <span className="truncate">{name}</span>
    </Button>
  );
}

/** The first Reference Itinerary file, or a way to add one. The row's menu lists and manages them. */
export function ItineraryCell({
  getQueryAttachmentUrl,
  onAdd,
  row,
}: {
  getQueryAttachmentUrl: QueriesViewProps["getQueryAttachmentUrl"];
  onAdd: () => void;
  row: PortalQueryListRow;
}) {
  const [file, ...others] = row.attachments ?? [];
  if (!file) {
    return (
      <Button className={CELL_LINK} onClick={onAdd} type="button">
        Add file
      </Button>
    );
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <FileLink
        icon={<Paperclip aria-hidden className="shrink-0" size={13} />}
        name={file.fileName}
        onOpen={() => openQueryAttachment(file.id, getQueryAttachmentUrl, "query")}
      />
      {others.length > 0 ? (
        <span className="shrink-0 text-[length:var(--portal-meta-size)] text-brand-muted">
          +{others.length} more
        </span>
      ) : null}
    </span>
  );
}

export function ProposalDocumentCell({
  getFinalizedPdfUrl,
  proposal,
}: {
  getFinalizedPdfUrl: QueriesViewProps["getFinalizedPdfUrl"];
  proposal: NonNullable<PortalQueryListRow["proposalDocument"]>;
}) {
  return (
    <FileLink
      icon={<FileText aria-hidden className="shrink-0" size={13} />}
      name={proposal.fileName}
      onOpen={() => openFinalizedProposalPdf(proposal.proposalId, getFinalizedPdfUrl)}
    />
  );
}
