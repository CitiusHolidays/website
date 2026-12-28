import { ConvexError } from "convex/values";
import type { ContractingStatus } from "./queryValidators";

export const CONTRACTING_PIPELINE_BOARD_STAGES = [
  "Query Received",
  "Proposal in progress",
  "Proposal sent",
] as const;

/** Columns of the Contracting Pipeline board, in display order. */
export const CONTRACTING_PIPELINE_COLUMNS = [
  "Query Received",
  "Proposal in progress",
  "Proposal sent",
  "Change in destination",
  "Date/Destination Change Required",
  "Order Confirmed",
  "Order Lost",
] as const satisfies readonly ContractingStatus[];

export type ContractingPipelineBoardStage = (typeof CONTRACTING_PIPELINE_BOARD_STAGES)[number];

const LOCKED_CONTRACTING_STATUSES = new Set([
  "Change in destination",
  "Date/Destination Change Required",
  "Order Confirmed",
  "Order Lost",
]);

interface ContractingPipelineQueryRecord {
  contractingStatus?: string | null;
  salesStatus?: string | null;
}

export function resolveContractingPipelineStage(query: ContractingPipelineQueryRecord): string {
  return query.contractingStatus || "Query Received";
}

/**
 * The column the Contracting Pipeline board shows a Query in. A lost, then a confirmed, outcome on
 * either status wins over contracting progress. Matches `getPipelineStage` in
 * `src/lib/portal/workflow.js`; `resolveContractingPipelineStage` guards moves and ignores the
 * sales outcome.
 */
export function resolveContractingPipelineColumn(
  query: ContractingPipelineQueryRecord
): ContractingStatus {
  if (query.salesStatus === "Order Lost" || query.contractingStatus === "Order Lost") {
    return "Order Lost";
  }
  if (query.salesStatus === "Order Confirmed" || query.contractingStatus === "Order Confirmed") {
    return "Order Confirmed";
  }
  return (
    CONTRACTING_PIPELINE_COLUMNS.find((column) => column === query.contractingStatus) ??
    "Query Received"
  );
}

/** The confirmed or lost outcome that no later Contracting step may undo, or null while the Query is open. */
export function finalOrderOutcome(query: ContractingPipelineQueryRecord) {
  const column = resolveContractingPipelineColumn(query);
  return column === "Order Confirmed" || column === "Order Lost" ? column : null;
}

export function isContractingPipelineBoardStage(
  stage: string
): stage is ContractingPipelineBoardStage {
  return CONTRACTING_PIPELINE_BOARD_STAGES.some((candidate) => candidate === stage);
}

export function isContractingPipelineBoardLocked(query: ContractingPipelineQueryRecord) {
  const stage = resolveContractingPipelineStage(query);
  return (
    LOCKED_CONTRACTING_STATUSES.has(stage) ||
    query.salesStatus === "Order Confirmed" ||
    query.salesStatus === "Order Lost" ||
    query.salesStatus === "Date/Destination Change Required"
  );
}

export function getAllowedContractingPipelineBoardTargets(
  currentStage: string
): ContractingPipelineBoardStage[] {
  return currentStage === "Proposal in progress" ? ["Proposal sent"] : [];
}

export function assertContractingPipelineBoardMove({
  currentStage,
  query,
  targetStage,
}: {
  currentStage: string;
  query: ContractingPipelineQueryRecord;
  targetStage: string;
}) {
  if (isContractingPipelineBoardLocked(query)) {
    throw new ConvexError("Use Sales Decision for revision, confirmed, or lost outcomes.");
  }
  if (!isContractingPipelineBoardStage(targetStage)) {
    throw new ConvexError("That Contracting stage is not available from the pipeline board.");
  }
  if (currentStage === targetStage) {
    throw new ConvexError("Query is already in that pipeline stage.");
  }
  if (!getAllowedContractingPipelineBoardTargets(currentStage).includes(targetStage)) {
    throw new ConvexError(
      currentStage === "Query Received"
        ? "Create the proposal before moving this query."
        : "That Contracting pipeline move is not allowed."
    );
  }
}
