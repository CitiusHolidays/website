"use client";

import { type ReactNode, useState } from "react";
import type { PortalWorkspaceHeaderSlice } from "../workspace/PortalWorkspaceHeader";
import { firstFilledStage, type StageTotals } from "../workspace/stageBar/stageTotals";
import { usePipelineStageTotals } from "../workspace/stageBar/useStageTotals";
import { PipelineBoardContext } from "./pipelineBoardContext";
import { type PipelineMode, pipelineStages } from "./pipelineModel";
import { PipelineTotalsContext } from "./pipelineTotalsContext";
import { usePipelineFeeds } from "./usePipelineFeeds";

interface PipelineBoardProviderProps {
  children: ReactNode;
  workspace: PortalWorkspaceHeaderSlice;
}

/**
 * Where a phone opens: the first stage with queries. Once found it stays, so the numbers can change
 * without another stage taking its place. Null until the numbers are there.
 */
function useStartStage(mode: PipelineMode, totals: StageTotals | undefined) {
  const [found, setFound] = useState({ mode, stage: "" });
  const isFound = found.mode === mode && found.stage !== "";
  const first = isFound ? "" : firstFilledStage(totals, pipelineStages(mode));
  if (first) {
    setFound({ mode, stage: first });
  }
  if (isFound) {
    return found.stage;
  }
  return totals ? first : null;
}

function PipelineBoardSource({ children, workspace }: PipelineBoardProviderProps) {
  const { allowed, canFetch, pipelineMode = "sales" } = workspace;
  const totals = usePipelineStageTotals(pipelineMode, Boolean(allowed && canFetch));
  const board = usePipelineFeeds(workspace, useStartStage(pipelineMode, totals));
  return (
    <PipelineTotalsContext value={totals}>
      <PipelineBoardContext value={board}>{children}</PipelineBoardContext>
    </PipelineTotalsContext>
  );
}

/** Cards and counts are asked for only on the Pipeline page, and only for the pipeline it shows. */
export function PipelineBoardProvider(props: PipelineBoardProviderProps) {
  return props.workspace.view === "pipeline" ? <PipelineBoardSource {...props} /> : props.children;
}
