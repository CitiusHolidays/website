import {
  getAllowedContractingPipelineBoardTargets,
  isContractingPipelineBoardLocked,
  isContractingPipelineBoardStage,
} from "@convex/crm/contractingPipelinePolicy";
import {
  getAllowedSalesPipelineBoardTargets,
  isSalesPipelineBoardStage,
  type SalesPipelineBoardStage,
} from "@convex/crm/salesPipelinePolicy";
import { canMovePipelineCard, isSalesPipelineBoardLocked } from "@/lib/portal/salesPipelinePolicy";
import { isRuntimeObject, isRuntimeString } from "../../../lib/runtimeValues";
import type { PipelineMode, PipelineRow } from "./pipelineModel";

export interface MoveSalesPipelineStageArgs {
  expectedLeadStage: SalesPipelineBoardStage;
  queryId: string;
  targetStage: SalesPipelineBoardStage;
}

export interface MoveContractingPipelineStageArgs {
  expectedContractingStatus: string;
  proposalId: string;
  proposalRevision: number;
  queryId: string;
  targetStage: "Proposal sent";
}

export interface PipelineMoveCommands {
  moveContractingPipelineStage?: (args: MoveContractingPipelineStageArgs) => Promise<object>;
  moveSalesPipelineStage?: (args: MoveSalesPipelineStageArgs) => Promise<object>;
}

export function pipelineMoveTargets(mode: PipelineMode, stage: string): string[] {
  return mode === "sales"
    ? getAllowedSalesPipelineBoardTargets(stage)
    : getAllowedContractingPipelineBoardTargets(stage);
}

function hasCurrentProposalHandoffTarget(row: PipelineRow) {
  const proposal = row.proposalPreview;
  return Boolean(
    row.commercialProjectionState !== "preparing" &&
      proposal &&
      proposal.handedOffRevision !== proposal.proposalRevision
  );
}

export function isPipelineCardLocked(mode: PipelineMode, row: PipelineRow) {
  return mode === "sales"
    ? isSalesPipelineBoardLocked(row)
    : isContractingPipelineBoardLocked(row) || !hasCurrentProposalHandoffTarget(row);
}

/** The row as it will be once the server has moved it. */
export function rowInStage(
  mode: PipelineMode,
  row: PipelineRow,
  stage: string,
  changedAt: string | null
): PipelineRow {
  return mode === "sales"
    ? { ...row, leadStage: stage, salesStageChangedAt: changedAt }
    : { ...row, contractingStageChangedAt: changedAt, contractingStatus: stage };
}

/**
 * Why the server refused a move, for staff to read. Its own sentence is in `data`; the message of the
 * error carries the function's name and the request id, so it is never shown.
 */
export function pipelineMoveErrorMessage(cause: unknown) {
  const said = isRuntimeObject(cause) && cause && "data" in cause ? cause.data : undefined;
  if (said === "FORBIDDEN") {
    return "You do not have access to this move. Ask an Admin to check your role.";
  }
  // One word is a code, not a sentence.
  return isRuntimeString(said) && said.trim().includes(" ")
    ? said
    : "Refresh the page and try again.";
}

/** Why a move is refused, or null when it may go to the server. */
export function pipelineMoveRefusal({
  fromStage,
  label,
  mode,
  row,
  targetStage,
}: {
  fromStage: string;
  label: string;
  mode: PipelineMode;
  row: PipelineRow;
  targetStage: string;
}) {
  if (mode === "sales") {
    if (!isSalesPipelineBoardStage(fromStage)) {
      return `Cannot move ${label} from ${fromStage}. Use Sales Decision for that outcome.`;
    }
    if (!(isSalesPipelineBoardStage(targetStage) && canMovePipelineCard(row, targetStage))) {
      return `Cannot move ${label} to ${targetStage}. Use Sales Decision for that outcome.`;
    }
    return null;
  }
  if (
    !isContractingPipelineBoardStage(targetStage) ||
    isPipelineCardLocked(mode, row) ||
    !getAllowedContractingPipelineBoardTargets(fromStage).includes(targetStage)
  ) {
    return `Cannot move ${label} to ${targetStage}. Use the required workflow action.`;
  }
  return null;
}

/** Stages a card may be dropped on at all; the others belong to another workflow. */
export function isPipelineDropStage(mode: PipelineMode, stage: string) {
  return mode === "sales"
    ? isSalesPipelineBoardStage(stage)
    : isContractingPipelineBoardStage(stage);
}

export async function sendPipelineMove({
  fromStage,
  mode,
  moveContractingPipelineStage,
  moveSalesPipelineStage,
  row,
  targetStage,
}: PipelineMoveCommands & {
  fromStage: string;
  mode: PipelineMode;
  row: PipelineRow;
  targetStage: string;
}) {
  if (mode === "sales") {
    // SAFETY: pipelineMoveRefusal has already refused any stage outside the sales board.
    return await moveSalesPipelineStage?.({
      expectedLeadStage: fromStage as SalesPipelineBoardStage,
      queryId: row.id,
      targetStage: targetStage as SalesPipelineBoardStage,
    });
  }
  const proposal = row.proposalPreview;
  if (!(proposal && hasCurrentProposalHandoffTarget(row))) {
    throw new Error("The current Proposal revision is not ready to send. Refresh the Pipeline.");
  }
  return await moveContractingPipelineStage?.({
    expectedContractingStatus: fromStage,
    proposalId: proposal.proposalId,
    proposalRevision: proposal.proposalRevision,
    queryId: row.id,
    targetStage: "Proposal sent",
  });
}
