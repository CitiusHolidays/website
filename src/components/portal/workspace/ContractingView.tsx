"use client";

import { useEffect } from "react";
import { usePortalFilterActions } from "@/components/portal/portalFilterActionsState";
import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { CONTRACTING_TEAM_ROLES } from "@/lib/portal/constants";
import { isContractingClosed } from "@/lib/portal/contractingListPresentation";
import { markPortalNavigationFirstContent } from "@/lib/portal/navigationPerformance";
import { reportPortalDestinationReady } from "@/lib/portal/portalDestinationReady";
import { ContractingTeam } from "./contractingList/ContractingTeam";
import {
  type ContractingRow,
  contractingColumns,
  contractingRowAttention,
} from "./contractingList/contractingColumns";
import type {
  ContractingViewProps,
  PortalContractingTeamRow,
  PortalTeamMemberRow,
} from "./portalViewTypes";
import { QueryHistoryControls } from "./QueryHistoryControls";
import { useActiveLocalReferenceDate } from "./usePortalReferenceClock";

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

function contractingTeamRows(
  team: readonly PortalTeamMemberRow[],
  rows: readonly ContractingRow[]
): PortalContractingTeamRow[] {
  return team
    .filter((member) => member.roles.some((role) => CONTRACTING_TEAM_ROLES.includes(role)))
    .map((member) => ({
      activeQueries: rows.filter(
        (query) => query.contractingOwnerName === member.name && !isContractingClosed(query)
      ).length,
      email: member.email,
      id: member.id,
      location: member.location ?? "",
      name: member.name,
    }));
}

export function ContractingView({
  access,
  canAssign,
  deleteItem,
  filtersActive = false,
  getFinalizedPdfUrl,
  getQueryAttachmentUrl,
  has,
  historyScope = "active",
  listedHistoryScope = historyScope,
  loading = false,
  onHistoryScopeChange,
  openModal,
  removeQuery,
  rows,
  team,
}: ContractingViewProps) {
  useEffect(() => {
    if (!loading) {
      reportPortalDestinationReady("/portal/contracting");
      markPortalNavigationFirstContent("contracting", rows?.length ? "row" : "empty");
    }
  }, [loading, rows]);
  const today = useActiveLocalReferenceDate(true);
  const { current, openRecord } = useRecordDrawer();
  const { moreToLoad = false } = usePortalFilterActions();
  const lost = listedHistoryScope === "lost";

  return (
    <>
      <div className="mb-3 flex flex-wrap items-start gap-x-4 gap-y-2">
        <QueryHistoryControls onScopeChange={onHistoryScopeChange} scope={historyScope} />
        {canAssign && rows && team ? (
          <div className="ms-auto">
            <ContractingTeam listedCount={rows.length} team={contractingTeamRows(team, rows)} />
          </div>
        ) : null}
      </div>
      <SelectableDataTable<ContractingRow>
        columns={contractingColumns({
          access,
          canAssign,
          deleteItem,
          getFinalizedPdfUrl,
          getQueryAttachmentUrl,
          has,
          lost,
          openModal,
          removeQuery,
          today,
        })}
        columnsId={lost ? "contracting-lost" : "contracting"}
        compact
        empty={lost ? "No lost queries." : "No active contracting queries yet."}
        filtersActive={filtersActive}
        loadingRows={LOADING_ROWS}
        onOpenRow={(row, options) => openRecord({ id: String(row.id), kind: "query" }, options)}
        openRowId={current?.kind === "query" ? current.id : null}
        rowAttention={contractingRowAttention}
        rows={rows}
      />
      {/* Newest queries load first, so sorting by Waiting cannot reach the oldest ones yet. */}
      {moreToLoad && !lost && rows?.length ? (
        <p className="mt-2 text-right text-[length:var(--portal-meta-size)] text-brand-muted">
          Only the newest queries are loaded. Older waits load from the end of the list.
        </p>
      ) : null}
    </>
  );
}
