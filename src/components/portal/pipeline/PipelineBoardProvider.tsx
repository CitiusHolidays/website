"use client";

import type { ReactNode } from "react";
import type { PortalWorkspaceHeaderSlice } from "../workspace/PortalWorkspaceHeader";
import { usePipelineStageTotals } from "../workspace/stageBar/useStageTotals";
import { PipelineBoardContext } from "./pipelineBoardContext";
import { PipelineTotalsContext } from "./pipelineTotalsContext";
import { usePipelineFeeds } from "./usePipelineFeeds";

interface PipelineBoardProviderProps {
  children: ReactNode;
  workspace: PortalWorkspaceHeaderSlice;
}

function PipelineBoardSource({ children, workspace }: PipelineBoardProviderProps) {
  const { allowed, canFetch, pipelineMode = "sales" } = workspace;
  const totals = usePipelineStageTotals(pipelineMode, Boolean(allowed && canFetch));
  const board = usePipelineFeeds(workspace);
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
