"use client";

import { use } from "react";
import PortalListToolbar from "@/components/portal/PortalListToolbar";
import { usePortalCardLayout } from "@/lib/portal/portalCardLayout";
import { queryViewHrefs } from "@/lib/portal/queryViews";
import type {
  PortalListToolbarProps,
  PortalWorkspaceHeaderSlice,
} from "../workspace/PortalWorkspaceHeader";
import { QueryViewSwitch } from "../workspace/QueryViewSwitch";
import { StageBar } from "../workspace/stageBar/StageBar";
import { queryListTotal } from "../workspace/stageBar/stageTotals";
import { boardStage } from "./boardStage";
import { PipelineBoardContext } from "./pipelineBoardContext";
import { PipelineTotalsContext } from "./pipelineTotalsContext";

/** The head of Sales Queries on its board: the same rows, with the bar of the pipeline on show. */
export function PipelineListHead({
  toolbar,
  workspace,
}: {
  toolbar: PortalListToolbarProps;
  workspace: PortalWorkspaceHeaderSlice;
}) {
  const phone = usePortalCardLayout();
  const totals = use(PipelineTotalsContext);
  const { label, pick, picked, stages, totalsHidden } = boardStage(workspace);
  // A phone always shows one stage. Pressing it again keeps it, and loads it alone.
  const board = use(PipelineBoardContext);
  const shown = picked || (phone ? board?.startStage || (stages[0] ?? "") : "");
  const feeds = Object.values(board?.feeds ?? {});
  const rows = board?.rows ?? [];
  // A folded board loads nothing, and no cards yet is not "0 records" while they are on their way.
  const unknown = feeds.length === 0 || (rows.length === 0 && feeds.some((feed) => feed.awaiting));
  const select = (stage: string) => pick(stage || (phone ? shown : ""));
  return (
    <PortalListToolbar
      {...toolbar}
      filterSourceRows={[...rows]}
      resultCount={unknown ? null : rows.length}
      resultsPartial={
        // Folded stages hold Queries nobody asked for. A stage shown alone is complete by itself.
        !(shown || feeds.length === stages.length) ||
        feeds.some((feed) => feed.awaiting || feed.canLoadMore || feed.isLoadingMore)
      }
      resultsUpdating={feeds.some((feed) => feed.updating)}
      resultTotal={totalsHidden ? null : queryListTotal(totals, shown, stages)}
      summary={
        <StageBar
          label={label}
          onSelect={select}
          selected={shown}
          stages={stages}
          totals={totals}
          totalsHidden={totalsHidden}
        />
      }
      viewSwitch={<QueryViewSwitch current="board" hrefs={queryViewHrefs(workspace)} showBoard />}
    />
  );
}
