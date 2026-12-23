"use client";

import PortalListToolbar from "@/components/portal/PortalListToolbar";
import { LEAD_STAGES } from "@/lib/portal/constants";
import { hasFiltersBesideStage, selectedLeadStage } from "@/lib/portal/leadStageFilter";
import { canAccessPipeline } from "@/lib/portal/permissions";
import { queryViewHrefs } from "@/lib/portal/queryViews";
import type { PortalListToolbarProps, PortalWorkspaceHeaderSlice } from "../PortalWorkspaceHeader";
import { QueryViewSwitch } from "../QueryViewSwitch";
import { StageBar } from "./StageBar";
import { queryListTotal } from "./stageTotals";
import { useSalesStageTotals } from "./useStageTotals";

/** The Sales Queries head: the shared one, with the stage bar and the switch between its views. */
export function QueriesListHead({
  toolbar,
  workspace,
}: {
  toolbar: PortalListToolbarProps;
  workspace: PortalWorkspaceHeaderSlice;
}) {
  const totals = useSalesStageTotals(Boolean(workspace.canFetch && workspace.allowed));
  const stage = selectedLeadStage(workspace.listFilters);
  const totalsHidden = hasFiltersBesideStage(workspace);
  return (
    <PortalListToolbar
      {...toolbar}
      resultTotal={totalsHidden ? null : queryListTotal(totals, stage)}
      summary={
        <StageBar
          label="Lead stage"
          onSelect={workspace.setLeadStage}
          selected={stage}
          stages={LEAD_STAGES}
          totals={totals}
          totalsHidden={totalsHidden}
        />
      }
      viewSwitch={
        <QueryViewSwitch
          current={workspace.calendarOpen ? "calendar" : "list"}
          hrefs={queryViewHrefs(workspace)}
          showBoard={canAccessPipeline(workspace.access)}
        />
      }
    />
  );
}
