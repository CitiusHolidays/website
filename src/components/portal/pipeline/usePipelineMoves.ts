"use client";

import { api } from "@convex/_generated/api";
import { useQueries } from "convex/react";
import { useMemo, useRef, useState } from "react";
import { usePortalToast } from "@/components/portal/PortalToast";
import type { PipelineBoardData, PipelineFeeds } from "./pipelineBoardContext";
import {
  type PipelineMode,
  type PipelineRow,
  type PlacedRow,
  pipelineStageOf,
  placeRows,
  stageStampOf,
} from "./pipelineModel";
import {
  isPipelineDropStage,
  type PipelineMoveCommands,
  pipelineMoveErrorMessage,
  pipelineMoveRefusal,
  rowInStage,
  sendPipelineMove,
} from "./pipelineMoveRules";

const OUT_OF_DATE = "Pipeline card is out of date. Refresh and try again.";

interface PipelineMove {
  /** The server has answered. Until then the card is only shown where it is going. */
  answered: boolean;
  /** When it was made here, which stands in for the server's time until a column brings that. */
  at: string;
  from: string;
  /** The Query as it was picked up. */
  row: PipelineRow;
  to: string;
}

type PipelineMovesById = Readonly<Record<string, PipelineMove>>;

const NO_MOVES: PipelineMovesById = {};

/** What the server says now about a Query no column holds: undefined while asking, null when gone. */
type FollowedRow = PipelineRow | null | undefined;

const without = (moves: PipelineMovesById, ids: ReadonlySet<string>): PipelineMovesById =>
  Object.fromEntries(Object.entries(moves).filter(([id]) => !ids.has(id)));

/** The columns have caught up with this move, or with what someone else did after it. */
function isCaughtUp(mode: PipelineMode, move: PipelineMove, row: PipelineRow) {
  const stage = pipelineStageOf(mode, row);
  return (
    stage === move.to ||
    stage !== move.from ||
    stageStampOf(mode, row) !== stageStampOf(mode, move.row)
  );
}

/** A moved Query that no column holds, as the server has it now or, until it says, as it was sent. */
function heldRow(mode: PipelineMode, move: PipelineMove, followed: FollowedRow): PlacedRow {
  const sent = rowInStage(mode, move.row, move.to, move.at);
  if (!(move.answered && followed)) {
    return { pending: !move.answered, row: sent, stage: move.to };
  }
  const stage = pipelineStageOf(mode, followed);
  const known = { ...sent, ...followed };
  // Someone moved it on, and this read does not say when.
  const row = stage === move.to ? known : rowInStage(mode, known, stage, null);
  return { pending: false, row, stage };
}

/** Moves that are over: the columns show their result, or it lies in a column that is not open. */
function finishedMoves(
  mode: PipelineMode,
  moves: PipelineMovesById,
  loaded: ReadonlyMap<string, PipelineRow>,
  feeds: PipelineFeeds
) {
  return new Set(
    Object.entries(moves).flatMap(([id, move]) => {
      const row = loaded.get(id);
      const over = row ? isCaughtUp(mode, move, row) : move.answered && !feeds[move.to];
      return over ? [id] : [];
    })
  );
}

/**
 * A moved Query can leave the pages of its old column and lie beyond the loaded pages of its new one.
 * It is then read by itself, so its card stays and still follows what others do to it.
 */
function useFollowedRows(ids: readonly string[]) {
  const asked = ids.join(" ");
  // useQueries subscribes again whenever it is given a new object, so this one changes with the ids.
  const requests = useMemo(
    () =>
      Object.fromEntries(
        asked
          .split(" ")
          .filter(Boolean)
          .map((queryId) => [queryId, { args: { queryId }, query: api.crm.queries.getDetail }])
      ),
    [asked]
  );
  const answers = useQueries(requests);
  return (id: string): FollowedRow => {
    // SAFETY: the only query asked for here is getDetail; a failed read comes back as an Error.
    const answer = answers[id] as (typeof api.crm.queries.getDetail)["_returnType"] | Error;
    return answer instanceof Error ? undefined : answer;
  };
}

/** The moves of the board on show. Another pipeline, filter or search starts without any. */
function useScopedMoves(scope: string) {
  const [state, setState] = useState({ byId: NO_MOVES, scope });
  return {
    /** Does nothing once the board shows something else, so a late answer changes no other board. */
    changeMoves: (change: (moves: PipelineMovesById) => PipelineMovesById) =>
      setState((current) =>
        current.scope === scope ? { byId: change(current.byId), scope } : current
      ),
    moves: state.scope === scope ? state.byId : NO_MOVES,
    startMove: (id: string, move: PipelineMove) =>
      setState((current) => ({
        byId: { ...(current.scope === scope ? current.byId : NO_MOVES), [id]: move },
        scope,
      })),
  };
}

/** Moving a Query between stages: what is refused, shown early, sent, taken back and announced. */
export function usePipelineMoves({
  board: { feeds, rows, scope },
  mode,
  moveContractingPipelineStage,
  moveEnabled,
  moveSalesPipelineStage,
}: PipelineMoveCommands & {
  board: PipelineBoardData;
  mode: PipelineMode;
  moveEnabled: boolean;
}) {
  const toast = usePortalToast();
  const [announcement, setAnnouncement] = useState("");
  const inFlight = useRef(new Set<string>());
  const { changeMoves, moves, startMove } = useScopedMoves(scope);
  const loaded = new Map(rows.map((row) => [row.id, row]));
  const finished = finishedMoves(mode, moves, loaded, feeds);
  if (finished.size > 0) {
    // Kept, they would hide a later move by someone else.
    changeMoves((current) => without(current, finished));
  }
  const ahead = Object.entries(moves).filter(([id]) => !finished.has(id));
  const followed = useFollowedRows(
    ahead.filter(([id, { answered }]) => answered && !loaded.has(id)).map(([id]) => id)
  );
  const placed = placeRows(
    mode,
    feeds,
    new Map(
      ahead.flatMap(([id, made]): [string, PlacedRow][] => {
        const row = loaded.get(id);
        if (row) {
          return [[id, { pending: true, row, stage: made.to }]];
        }
        const answer = followed(id);
        return answer === null ? [] : [[id, heldRow(mode, made, answer)]];
      })
    )
  );
  const find = (id: string) => placed.find(({ row }) => row.id === id);

  const refuse = (message: string) => {
    setAnnouncement(message);
    toast.error(message);
  };

  const move = async (id: string, targetStage: string) => {
    const card = find(id);
    if (!(moveEnabled && card)) {
      return;
    }
    const { row, stage: fromStage } = card;
    const label = row.clientName || row.queryCode || "Query";
    const refusal = pipelineMoveRefusal({ fromStage, label, mode, row, targetStage });
    if (refusal) {
      refuse(refusal);
      return;
    }
    if (inFlight.current.has(id)) {
      return;
    }
    inFlight.current.add(id);
    setAnnouncement(`Moving ${label} from ${fromStage} to ${targetStage}.`);
    const sent = { answered: false, at: new Date().toISOString(), from: fromStage, row };
    startMove(id, { ...sent, to: targetStage });
    try {
      await sendPipelineMove({
        fromStage,
        mode,
        moveContractingPipelineStage,
        moveSalesPipelineStage,
        row,
        targetStage,
      });
      changeMoves((current) =>
        current[id] ? { ...current, [id]: { ...current[id], answered: true } } : current
      );
      setAnnouncement(`Moved ${label} to ${targetStage}.`);
    } catch (error) {
      // Back where it was. If its old column no longer holds it, the server says where it is now.
      changeMoves((current) =>
        current[id] ? { ...current, [id]: { ...sent, answered: true, to: fromStage } } : current
      );
      refuse(`Could not move ${label} to ${targetStage}. ${pipelineMoveErrorMessage(error)}`);
    }
    inFlight.current.delete(id);
  };

  /** A drop carries the stage the card was picked up from, which may have changed under it. */
  const drop = async (id: string, sourceStage: string, targetStage: string) => {
    if (sourceStage !== find(id)?.stage) {
      refuse(OUT_OF_DATE);
      return;
    }
    if (targetStage === sourceStage) {
      return;
    }
    if (!isPipelineDropStage(mode, targetStage)) {
      refuse(`Cannot drop on ${targetStage}. Use the required workflow action.`);
      return;
    }
    await move(id, targetStage);
  };

  return { announce: setAnnouncement, announcement, drop, move, placed };
}
