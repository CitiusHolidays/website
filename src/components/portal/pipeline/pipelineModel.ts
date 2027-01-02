import { PIPELINE_STAGES, SALES_PIPELINE_STAGES } from "@/lib/portal/constants";
import { getPipelineStage, getSalesPipelineStage } from "@/lib/portal/workflow";
import type { PipelineFeeds } from "./pipelineBoardContext";

/*
 * Every portal page loads this file, because the workspace reads the board's columns. What only the
 * board draws or does is in pipelineCards.ts and pipelineMoveRules.ts.
 */

export type PipelineMode = "sales" | "contracting";

export interface PipelineRow {
  clientName?: string;
  commercialProjectionState?: "preparing" | "ready";
  contractingOwnerId?: string;
  contractingStageChangedAt?: string | null;
  contractingStatus?: string;
  createdAt?: string;
  destination?: string;
  id: string;
  leadStage?: string;
  paxCount?: number;
  proposalPreview?: {
    handedOffRevision?: number | null;
    proposalId: string;
    proposalRevision: number;
  } | null;
  queryCode?: string;
  salesOwnerName?: string;
  salesStageChangedAt?: string | null;
  salesStatus?: string;
  submittedToContractingAt?: string | null;
  ticketingOwnerId?: string;
  ticketingScope?: string;
  travelEndDate?: string;
  travelStartDate?: string;
}

export function pipelineStages(mode: PipelineMode): readonly string[] {
  return mode === "sales" ? SALES_PIPELINE_STAGES : PIPELINE_STAGES;
}

export function pipelineStageOf(mode: PipelineMode, row: PipelineRow): string {
  return mode === "sales" ? getSalesPipelineStage(row) : getPipelineStage(row);
}

/**
 * `open` can be folded, `strip` unfolded. While the stage bar has one stage picked, the others are
 * `unpicked`: strips that pick theirs. `only` stands alone, on a phone or as the picked stage.
 */
export type PipelineColumnState = "only" | "open" | "strip" | "unpicked";

/** An open column shows cards, and is the only kind that loads any. */
export const isOpenColumn = (state: PipelineColumnState) => state === "open" || state === "only";

/** Which columns are on screen, and how. A phone shows one stage; a picked stage opens alone. */
export function boardStages({
  isFolded,
  phone,
  pickedStage,
  stages,
  startStage,
}: {
  isFolded: (stage: string) => boolean;
  phone: boolean;
  pickedStage: string;
  stages: readonly string[];
  /** What a phone shows until a stage is picked. */
  startStage: string;
}) {
  const picked = stages.includes(pickedStage) ? pickedStage : phone && (startStage || stages[0]);
  return stages.flatMap((stage, stageIndex) => {
    let state: PipelineColumnState = isFolded(stage) ? "strip" : "open";
    if (picked) {
      state = stage === picked ? "only" : "unpicked";
    }
    return phone && state !== "only" ? [] : [{ stage, stageIndex, state }];
  });
}

/** When the server last moved the Query in this pipeline; empty for one it has no record of. */
export function stageStampOf(mode: PipelineMode, row: PipelineRow) {
  return (mode === "sales" ? row.salesStageChangedAt : row.contractingStageChangedAt) ?? "";
}

export interface PlacedRow {
  /** Moved here on screen, and not yet confirmed by the server. */
  pending: boolean;
  row: PipelineRow;
  stage: string;
}

/** Puts a card among those the server sent for the column, newest Query first as the list is. */
function insertNewestFirst(column: PlacedRow[], placed: PlacedRow) {
  const createdAt = placed.row.createdAt ?? "";
  const index = column.findIndex(({ row }) => (row.createdAt ?? "") < createdAt);
  column.splice(index < 0 ? column.length : index, 0, placed);
}

/**
 * Every loaded Query once, in board order. Columns load apart, so for a moment two can hold the same
 * Query: the copy the server moved last is the true one. `moved` overrides where a Query is shown,
 * and adds the ones no column holds.
 */
export function placeRows(
  mode: PipelineMode,
  feeds: PipelineFeeds,
  moved: ReadonlyMap<string, PlacedRow> = new Map()
): PlacedRow[] {
  const latest = new Map<string, { column: string; row: PipelineRow }>();
  const stages = pipelineStages(mode);
  for (const column of stages) {
    for (const row of feeds[column]?.rows ?? []) {
      const known = latest.get(row.id);
      if (!known || stageStampOf(mode, row) > stageStampOf(mode, known.row)) {
        // Taken out first, so it is read in the order of the column that holds the true copy.
        latest.delete(row.id);
        latest.set(row.id, { column, row });
      }
    }
  }
  const columns = new Map<string, PlacedRow[]>(stages.map((stage) => [stage, []]));
  const arrived: PlacedRow[] = [];
  for (const { column, row } of latest.values()) {
    const placed = moved.get(row.id) ?? {
      pending: false,
      row,
      stage: pipelineStageOf(mode, row),
    };
    if (placed.stage === column) {
      columns.get(column)?.push(placed);
    } else {
      arrived.push(placed);
    }
  }
  const held = Array.from(moved.values()).filter(({ row }) => !latest.has(row.id));
  for (const placed of [...arrived, ...held]) {
    insertNewestFirst(columns.get(placed.stage) ?? [], placed);
  }
  return Array.from(columns.values()).flat();
}
