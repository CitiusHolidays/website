// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes the board handlers.
"use client";

import { FoldVertical, List, Square, SquareCheck, UnfoldVertical } from "lucide-react";
import Link from "next/link";
import { type KeyboardEvent, use, useEffect, useRef, useState } from "react";
import { usePortalFilterActions } from "@/components/portal/portalFilterActionsState";
import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { Button } from "@/components/ui/application-button";
import {
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  TouchSensor,
  useSensor,
  useSensors,
} from "@/components/ui/foundation/dnd";
import { usePortalCardLayout } from "@/lib/portal/portalCardLayout";
import { isRuntimeString } from "../../../lib/runtimeValues";
import { useActiveLocalReferenceDate } from "../workspace/usePortalReferenceClock";
import type { PipelineCardActions } from "./PipelineCard";
import { PipelineColumn } from "./PipelineColumn";
import { PipelineModeSelector } from "./PipelineModeSelector";
import { PipelineBoardContext, type PipelineBoardData } from "./pipelineBoardContext";
import { type PipelineCardFacts, pipelineColumnCards } from "./pipelineCards";
import { PIPELINE_DRAG_INSTRUCTIONS, PIPELINE_DRAG_WORDS } from "./pipelineDragWords";
import { pipelineKeyboardCoordinates } from "./pipelineKeyboardCoordinates";
import { boardStages, isOpenColumn, type PipelineMode, pipelineStages } from "./pipelineModel";
import type { PipelineMoveCommands } from "./pipelineMoveRules";
import { PipelineTotalsContext } from "./pipelineTotalsContext";
import { usePipelineDetails } from "./usePipelineDetails";
import { usePipelineFolds } from "./usePipelineFolds";
import { usePipelineMoves } from "./usePipelineMoves";

const pickNothing = () => undefined;
const NO_BOARD: PipelineBoardData = { feeds: {}, rows: [], scope: "", startStage: "" };
const NO_CARDS: PipelineCardFacts[] = [];

const pipelineCollisionDetection: CollisionDetection = (args) =>
  args.pointerCoordinates ? pointerWithin(args) : rectIntersection(args);

interface PipelineViewProps extends PipelineMoveCommands {
  canMoveContractingPipeline?: boolean;
  canMoveSalesPipeline?: boolean;
  filtersActive?: boolean;
  /** Sales Queries as a list, with the board's filters. */
  listHref?: string;
  mode: PipelineMode;
  onPickStage?: (stage: string) => void;
  /** The one stage the stage bar has picked, or an empty string. */
  pickedStage?: string;
  setMode: (mode: PipelineMode) => void;
  /** Set while a filter beside the stage is on: the counts would describe other Queries. */
  totalsHidden?: boolean;
}

function EmptyBoard({ filtersActive }: { filtersActive: boolean }) {
  const { clearAllFilters } = usePortalFilterActions();
  return (
    <div className="rounded-xl bg-portal-canvas px-6 py-12 text-center text-brand-muted text-sm">
      <p>{filtersActive ? "No queries match these filters." : "No queries in the pipeline yet."}</p>
      {filtersActive ? (
        <Button className="portal-small-btn mt-4 bg-white" onClick={clearAllFilters} type="button">
          Clear filters
        </Button>
      ) : null}
    </div>
  );
}

function FoldedBoard({ listHref }: { listHref: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-portal-canvas px-4 py-3 text-brand-muted text-sm">
      <p>The board is folded. The stages above still filter.</p>
      <Link className="portal-small-btn bg-white" href={listHref} prefetch={false}>
        <List aria-hidden size={15} />
        Open the list
      </Link>
    </div>
  );
}

/** Shows all the facts of every card at once. The words stay; the box and `aria-pressed` say if it is on. */
function DetailsButton({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const Box = on ? SquareCheck : Square;
  return (
    <Button
      aria-pressed={on}
      className="portal-small-btn pointer-coarse:min-h-11! bg-white"
      onClick={() => onChange(!on)}
      type="button"
    >
      <Box aria-hidden size={15} />
      Show details
    </Button>
  );
}

/** Callbacks whose identity never changes, so a card is not drawn again for a new closure. */
function useStableActions(actions: PipelineCardActions): PipelineCardActions {
  const latest = useRef(actions);
  useEffect(() => {
    latest.current = actions;
  });
  const [stable] = useState<PipelineCardActions>(() => ({
    move: (id, targetStage) => latest.current.move(id, targetStage),
    open: (id) => latest.current.open(id),
    toggleDetails: (id) => latest.current.toggleDetails(id),
  }));
  return stable;
}

/**
 * A moved card is drawn anew in its column; focus that sat on its menu follows it there. A phone draws one
 * stage, so there it goes to the card that takes the moved one's place, or else to the stage's heading.
 */
function useFocusAfterMove() {
  const board = useRef<HTMLDivElement>(null);
  const moved = useRef<{ id: string; instead: (HTMLElement | null | undefined)[] } | null>(null);
  const openersIn = (part: Element | null | undefined) => [
    ...(part?.querySelectorAll<HTMLElement>("[data-record-opener]") ?? []),
  ];
  const isFor = (id: string) => (opener: HTMLElement) => opener.dataset.recordOpener === id;
  useEffect(() => {
    if (moved.current && document.activeElement === document.body) {
      const { id, instead } = moved.current;
      [openersIn(board.current).find(isFor(id)), ...instead]
        .find((place) => place?.isConnected)
        ?.focus({ preventScroll: true });
      moved.current = null;
    }
  });
  return {
    board,
    followMovedCard: (id: string) => {
      const stage = openersIn(board.current).find(isFor(id))?.closest("section");
      const openers = openersIn(stage);
      moved.current = {
        id,
        instead: [openers[openers.findIndex(isFor(id)) + 1], stage?.querySelector("h3")],
      };
    },
  };
}

export function PipelineView({
  canMoveContractingPipeline = false,
  canMoveSalesPipeline = false,
  filtersActive = false,
  listHref = "/portal/queries",
  mode,
  moveContractingPipelineStage,
  moveSalesPipelineStage,
  onPickStage = pickNothing,
  pickedStage = "",
  setMode,
  totalsHidden = false,
}: PipelineViewProps) {
  const phone = usePortalCardLayout();
  const today = useActiveLocalReferenceDate(true);
  const totals = use(PipelineTotalsContext);
  const data = use(PipelineBoardContext) ?? NO_BOARD;
  const { feeds } = data;
  const { current, openRecord } = useRecordDrawer();
  const { boardFolded, isFolded, setBoardFolded, setFolded } = usePipelineFolds();
  const { allDetailed, isDetailed, setAllDetailed, toggleDetails } = usePipelineDetails();
  const { board, followMovedCard } = useFocusAfterMove();
  const [draggingId, setDraggingId] = useState<string | null>(null);
  /** True from a pointer drag until the next press: the click that ends a drag opens nothing. */
  const dragged = useRef(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: pipelineKeyboardCoordinates })
  );

  const moveEnabled =
    mode === "sales"
      ? Boolean(canMoveSalesPipeline && moveSalesPipelineStage)
      : Boolean(canMoveContractingPipeline && moveContractingPipelineStage);
  const { announce, announcement, drop, move, placed } = usePipelineMoves({
    board: data,
    mode,
    moveContractingPipelineStage,
    moveEnabled,
    moveSalesPipelineStage,
  });
  const cardsOf = pipelineColumnCards({ mode, moveEnabled, placed, today });
  const columns = boardStages({
    isFolded,
    phone,
    pickedStage,
    stages: pipelineStages(mode),
    startStage: data.startStage,
  }).map((column) => ({
    ...column,
    cards: cardsOf.get(column.stage) ?? NO_CARDS,
    feed: feeds[column.stage],
  }));
  const loads = Object.values(feeds);
  const awaiting = loads.some((feed) => feed.awaiting);

  const actions = useStableActions({
    move: (id, targetStage) => {
      followMovedCard(id);
      move(id, targetStage);
    },
    open: (id) => {
      if (dragged.current) {
        return;
      }
      const order = columns.flatMap(({ cards, state }) =>
        isOpenColumn(state) ? cards.map((card) => card.id) : []
      );
      openRecord({ id, kind: "query" }, { order });
    },
    toggleDetails,
  });
  const forgetDrag = () => {
    dragged.current = false;
  };
  // Escape ends a drag while the button is still down, and that click must open nothing either.
  const forgetDragOnPress = ({ key }: KeyboardEvent<HTMLElement>) => {
    if (key === "Enter" || key === " ") {
      forgetDrag();
    }
  };

  const handleDragStart = ({ activatorEvent, active }: DragStartEvent) => {
    dragged.current = !(activatorEvent instanceof window.KeyboardEvent);
    setDraggingId(String(active.id));
  };
  const handleDragEnd = async ({ active, over }: DragEndEvent) => {
    setDraggingId(null);
    const sourceStage = active.data.current?.sourceStage;
    const targetStage = over?.data.current?.stage;
    if (moveEnabled && isRuntimeString(sourceStage) && isRuntimeString(targetStage)) {
      await drop(String(active.id), sourceStage, targetStage);
    }
  };

  const toggleColumn = (stage: string) => {
    const fold = !isFolded(stage);
    setFolded(stage, fold);
    announce(`${stage} ${fold ? "folded" : "unfolded"}.`);
  };
  const toggleBoard = () => {
    setBoardFolded(!boardFolded);
    announce(boardFolded ? "Board shown." : "Board folded.");
  };

  const renderBoard = () => {
    if (boardFolded) {
      return <FoldedBoard listHref={listHref} />;
    }
    const counted = Boolean(totals) && !totalsHidden;
    // Every stage has to have been read to its end before the board may say there is nothing.
    const exhausted =
      loads.length === pipelineStages(mode).length &&
      loads.every((feed) => !(feed.awaiting || feed.canLoadMore || feed.isLoadingMore));
    if (placed.length === 0 && exhausted && !(pickedStage || counted)) {
      return <EmptyBoard filtersActive={filtersActive} />;
    }
    return (
      <DndContext
        accessibility={{
          announcements: PIPELINE_DRAG_WORDS,
          screenReaderInstructions: { draggable: PIPELINE_DRAG_INSTRUCTIONS },
        }}
        collisionDetection={pipelineCollisionDetection}
        onDragCancel={() => setDraggingId(null)}
        onDragEnd={handleDragEnd}
        onDragStart={handleDragStart}
        sensors={sensors}
      >
        <div
          aria-busy={awaiting || loads.some((feed) => feed.updating) || undefined}
          className="portal-pipeline-board"
          data-pipeline={mode}
          onKeyDownCapture={forgetDragOnPress}
          onPointerDownCapture={forgetDrag}
          ref={board}
        >
          {columns.map((column) => (
            <PipelineColumn
              {...column}
              actions={actions}
              draggingId={draggingId}
              isDetailed={isDetailed}
              key={column.stage}
              loadsDetailed={allDetailed}
              onPick={onPickStage}
              onToggle={toggleColumn}
              openId={current?.kind === "query" ? current.id : null}
              phone={phone}
              totals={totals}
              totalsHidden={totalsHidden}
            />
          ))}
        </div>
      </DndContext>
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PipelineModeSelector mode={mode} setMode={setMode} />
        <div className="flex items-center gap-3 max-md:w-full max-md:justify-between">
          {boardFolded ? null : <DetailsButton on={allDetailed} onChange={setAllDetailed} />}
          <Button
            aria-expanded={!boardFolded}
            className="portal-small-btn bg-white"
            onClick={toggleBoard}
            type="button"
          >
            {boardFolded ? (
              <UnfoldVertical aria-hidden size={15} />
            ) : (
              <FoldVertical aria-hidden size={15} />
            )}
            {boardFolded ? "Show board" : "Fold board"}
          </Button>
        </div>
      </div>
      <p aria-live="polite" className="sr-only" role="status">
        {announcement}
      </p>
      {renderBoard()}
    </div>
  );
}
