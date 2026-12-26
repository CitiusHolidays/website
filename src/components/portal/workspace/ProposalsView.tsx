"use client";

import { useEffect } from "react";
import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { markPortalNavigationFirstContent } from "@/lib/portal/navigationPerformance";
import type { PortalGridAttention } from "@/lib/portal/portalDataGrid";
import { reportPortalDestinationReady } from "@/lib/portal/portalDestinationReady";
import { getProposalAttention } from "@/lib/portal/proposalListPresentation";
import type { PortalProposalListRow, ProposalsViewProps } from "./portalViewTypes";
import { linkedQueryCount } from "./proposalList/linkedQueryPreview";
import { proposalColumns } from "./proposalList/proposalColumns";

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

/** A proposal with Sales or accepted waits for nobody here; its status says so. */
function proposalRowAttention(row: PortalProposalListRow): PortalGridAttention | undefined {
  const { label, tone } = getProposalAttention(row);
  if (!(tone === "warning" || tone === "danger")) {
    return;
  }
  const repeats = ["attention"];
  if (linkedQueryCount(row) === 0) {
    repeats.push("linked-queries");
  } else if (row.status === "Rejected") {
    repeats.push("status");
  }
  return { label, repeats, tone };
}

export function ProposalsView({
  deleteItem,
  filtersActive = false,
  getFinalizedPdfUrl,
  getProposalAttachmentUrl,
  has,
  loading = false,
  openModal,
  removeProposal,
  rows,
  sendProposalToSales,
}: ProposalsViewProps) {
  const { current, openRecord } = useRecordDrawer();
  useEffect(() => {
    if (!loading) {
      reportPortalDestinationReady("/portal/proposals");
      markPortalNavigationFirstContent("proposals", rows?.length ? "row" : "empty");
    }
  }, [loading, rows]);

  return (
    <SelectableDataTable<PortalProposalListRow>
      columns={proposalColumns({
        canManage: has(P.MANAGE_PROPOSALS),
        deleteItem,
        getFinalizedPdfUrl,
        getProposalAttachmentUrl,
        openModal,
        removeProposal,
        sendProposalToSales,
      })}
      columnsId="proposals"
      compact
      empty="No proposals yet."
      filtersActive={filtersActive}
      loadingRows={LOADING_ROWS}
      onOpenRow={(row, options) => openRecord({ id: String(row.id), kind: "proposal" }, options)}
      openRowId={current?.kind === "proposal" ? current.id : null}
      rowAttention={proposalRowAttention}
      rowLabel={(row) => row.proposalCode ?? String(row.id)}
      rows={rows}
    />
  );
}
