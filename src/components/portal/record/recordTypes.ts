import type { ComponentType } from "react";
import type { PipelineBoardData } from "@/components/portal/pipeline/pipelineBoardContext";
import type { PortalWorkspaceImplementationState } from "@/components/portal/usePortalWorkspaceState";

/** Everything the page already has: access, `has`, `openModal`, rows and the save commands. */
export type RecordWorkspace = PortalWorkspaceImplementationState & {
  /** The pipeline board's Queries in board order. The board loads its own, apart from the lists. */
  boardRows?: PipelineBoardData["rows"];
};

export interface RecordDocumentProps {
  id: string;
  workspace: RecordWorkspace;
}

export interface RecordDefinition {
  Document: ComponentType<RecordDocumentProps>;
  /** Loaded ids in list order, for Previous and Next when the list did not pass its own order. */
  listOrder: (workspace: RecordWorkspace) => readonly string[];
}
