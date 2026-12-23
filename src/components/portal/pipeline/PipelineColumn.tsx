// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes the column handlers.
"use client";

import { FoldHorizontal, UnfoldHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/application-button";
import { DragOverlay, useDroppable } from "@/components/ui/foundation/dnd";
import { stageFill } from "../workspace/stageBar/stageFill";
import { type StageTotals, stageCount } from "../workspace/stageBar/stageTotals";
import { PipelineCard, type PipelineCardActions, PipelineDragCopy } from "./PipelineCard";
import { PipelineSkeletonCard } from "./PipelineSkeletonCard";
import type { PipelineFeed } from "./pipelineBoardContext";
import type { PipelineCardFacts } from "./pipelineCards";
import { isOpenColumn, type PipelineColumnState } from "./pipelineModel";

interface PipelineColumnProps {
  actions: PipelineCardActions;
  cards: PipelineCardFacts[];
  draggingId: string | null;
  /** Missing while the column is not open. */
  feed: PipelineFeed | undefined;
  /** Whether the card of this Query shows all its facts. */
  isDetailed: (id: string) => boolean;
  /** Cards on their way will show all their facts, by Show details. */
  loadsDetailed: boolean;
  onPick: (stage: string) => void;
  onToggle: (stage: string) => void;
  openId: string | null;
  phone: boolean;
  stage: string;
  stageIndex: number;
  state: PipelineColumnState;
  totals: StageTotals | undefined;
  totalsHidden: boolean;
}

/** The server's count of the stage, or the loaded cards named as such. */
function columnCount({
  cards,
  feed,
  stage,
  totals,
  totalsHidden,
}: Pick<PipelineColumnProps, "cards" | "feed" | "stage" | "totals" | "totalsHidden">) {
  const counted = totalsHidden ? { spoken: "", text: "" } : stageCount(totals, stage);
  if (counted.text) {
    return counted;
  }
  if (!feed || feed.awaiting) {
    return { spoken: "", text: "" };
  }
  return feed.canLoadMore || feed.isLoadingMore
    ? { spoken: `${cards.length} loaded so far`, text: `${cards.length}+` }
    : { spoken: "", text: `${cards.length}` };
}

/** Takes dropped cards, folded or not. Its content is passed in, so a passing drag redraws only this. */
function DropStage({
  children,
  className,
  stage,
  stageIndex,
}: {
  children: ReactNode;
  className: string;
  stage: string;
  stageIndex: number;
}) {
  const { isOver, setNodeRef } = useDroppable({
    data: { stage, stageIndex },
    id: `pipeline-stage:${stage}`,
  });
  return (
    <section
      aria-label={`${stage} stage`}
      className={`motion-reduce-spatial flex min-h-0 flex-col rounded-xl bg-portal-canvas transition-shadow duration-(--portal-t-press) ease-[var(--portal-ease-out)] [html[data-portal-input=key]_&]:transition-none! ${className} ${
        isOver ? "ring-2 ring-citius-blue" : ""
      }`}
      ref={setNodeRef}
    >
      {children}
    </section>
  );
}

/** The same button before and after folding, so focus stays on it. */
function FoldButton({
  count,
  folded,
  onPress,
  stage,
  unpicked,
}: {
  count: { spoken: string; text: string };
  folded: boolean;
  onPress: () => void;
  stage: string;
  unpicked: boolean;
}) {
  const name = `${unpicked ? "Show" : "Unfold"} ${stage}`;
  const spoken = count.spoken || count.text;
  return (
    <button
      aria-expanded={!folded}
      aria-label={folded ? `${name}${spoken ? `, ${spoken}` : ""}` : `Fold ${stage}`}
      className={`rounded-lg text-brand-muted hover:text-citius-blue focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue focus-visible:-outline-offset-2 ${
        folded
          ? "flex min-h-0 w-full flex-1 flex-col items-center gap-2.5 overflow-hidden py-3"
          : "-my-1 -mr-1 grid pointer-coarse:size-11 size-9 shrink-0 place-items-center"
      }`}
      onClick={onPress}
      title={folded ? name : `Fold ${stage}`}
      type="button"
    >
      {folded ? (
        <>
          <UnfoldHorizontal aria-hidden className="shrink-0" size={15} />
          <span aria-hidden className={`size-2 shrink-0 rounded-full ${stageFill(stage)}`} />
          <span className="flex min-h-0 items-center gap-2 text-sm [writing-mode:vertical-rl]">
            <span className="truncate font-medium text-brand-dark">{stage}</span>
            <span className="shrink-0 tabular-nums">{count.text}</span>
          </span>
        </>
      ) : (
        <FoldHorizontal aria-hidden size={15} />
      )}
    </button>
  );
}

type ColumnTotal = Pick<ReturnType<typeof stageCount>, "text" | "weight">;

/** "500+" is a floor, so reaching it does not mean the column is complete. */
const isFloor = (total: ColumnTotal) => total.text.endsWith("+");

function restText(loadedCount: number, total: ColumnTotal | undefined) {
  if (total?.weight === undefined || total.weight <= loadedCount) {
    return loadedCount === 0 ? "None found yet" : "";
  }
  return loadedCount === 0
    ? `None of ${total.text} loaded yet`
    : `${loadedCount} of ${total.text} loaded`;
}

/** What the column holds beyond the cards on screen, and the way to it. */
function ColumnRest({
  feed: { canLoadMore, isLoadingMore, loadMore },
  loadedCount,
  stage,
  total,
}: {
  feed: PipelineFeed;
  loadedCount: number;
  stage: string;
  /** The server's count, or undefined when it gave none that fits. */
  total: ColumnTotal | undefined;
}) {
  // A page that ends on the last card cannot know it did; the count can.
  const complete = total?.weight !== undefined && !isFloor(total) && total.weight <= loadedCount;
  if (complete || !(canLoadMore || isLoadingMore)) {
    return loadedCount > 0 ? null : (
      <p className="px-1 py-2 text-[length:var(--portal-meta-size)] text-brand-muted">
        No queries here
      </p>
    );
  }
  const text = restText(loadedCount, total);
  return (
    <div className="px-1 py-1 text-[length:var(--portal-meta-size)] text-brand-muted">
      {text ? <p className="tabular-nums">{text}</p> : null}
      <Button
        aria-busy={isLoadingMore || undefined}
        aria-disabled={isLoadingMore || undefined}
        aria-label={isLoadingMore ? `Loading more: ${stage}` : `Load more: ${stage}`}
        className="-mx-1 mt-1 min-h-8 pointer-coarse:min-h-11 rounded-lg px-2.5 font-medium text-citius-blue underline-offset-2 hover:underline max-md:min-h-11"
        onClick={isLoadingMore ? undefined : loadMore}
        type="button"
      >
        {isLoadingMore ? "Loading more…" : "Load more"}
      </Button>
    </div>
  );
}

const SKELETONS = ["first", "second", "third"];

function ColumnCards({
  actions,
  cards,
  feed,
  isDetailed,
  loadsDetailed,
  openId,
  phone,
  stage,
  totals,
  totalsHidden,
}: PipelineColumnProps) {
  if (!feed || feed.awaiting) {
    return SKELETONS.map((name) => <PipelineSkeletonCard detailed={loadsDetailed} key={name} />);
  }
  return (
    <>
      {cards.map((card) => (
        <PipelineCard
          {...card}
          actions={actions}
          detailed={isDetailed(card.id)}
          key={card.id}
          open={card.id === openId}
          phone={phone}
        />
      ))}
      <ColumnRest
        feed={feed}
        loadedCount={cards.length}
        stage={stage}
        total={totalsHidden ? undefined : stageCount(totals, stage)}
      />
    </>
  );
}

function ColumnHeading({
  count,
  stage,
}: {
  count: { spoken: string; text: string };
  stage: string;
}) {
  return (
    <h3
      className="flex min-w-0 flex-1 items-center gap-2 font-medium text-brand-dark text-sm outline-none"
      tabIndex={-1}
    >
      <span aria-hidden className={`size-2 shrink-0 rounded-full ${stageFill(stage)}`} />
      <span className="min-w-0">{stage}</span>
      {count.text ? (
        <span
          aria-hidden={count.spoken ? true : undefined}
          className="shrink-0 font-normal text-brand-muted tabular-nums"
        >
          {count.text}
        </span>
      ) : null}
      {count.spoken ? <span className="sr-only">, {count.spoken}</span> : null}
    </h3>
  );
}

export function PipelineColumn(props: PipelineColumnProps) {
  const {
    actions,
    cards,
    draggingId,
    isDetailed,
    onPick,
    onToggle,
    phone,
    stage,
    stageIndex,
    state,
  } = props;
  const folded = !isOpenColumn(state);
  const count = columnCount(props);
  const travelling = draggingId ? cards.find((card) => card.id === draggingId) : undefined;
  return (
    <DropStage
      className={folded ? "w-11 shrink-0" : "min-w-50 flex-1 basis-0 p-2 max-md:w-full"}
      stage={stage}
      stageIndex={stageIndex}
    >
      <div
        className={
          folded ? "flex min-h-0 flex-1" : "flex min-h-8 shrink-0 items-center gap-2 px-1 pb-2"
        }
      >
        {folded ? null : <ColumnHeading count={count} stage={stage} />}
        {state === "only" ? null : (
          <FoldButton
            count={count}
            folded={folded}
            onPress={() => (state === "unpicked" ? onPick(stage) : onToggle(stage))}
            stage={stage}
            unpicked={state === "unpicked"}
          />
        )}
      </div>
      {folded ? null : (
        <div
          className={`grid min-h-0 content-start gap-2 [grid-template-columns:repeat(auto-fill,minmax(min(100%,15rem),1fr))] ${
            phone ? "" : "-m-1 flex-1 overflow-y-auto overscroll-contain p-1"
          }`}
        >
          <ColumnCards {...props} />
        </div>
      )}
      {travelling ? (
        <DragOverlay dropAnimation={null}>
          <PipelineDragCopy
            actions={actions}
            card={travelling}
            detailed={isDetailed(travelling.id)}
          />
        </DragOverlay>
      ) : null}
    </DropStage>
  );
}
