// biome-ignore-all lint/a11y/noNoninteractiveElementInteractions lint/performance/noJsxPropsBind: dnd-kit makes movable article cards keyboard-operable; React Compiler memoizes the handlers.
"use client";

import { ChevronDown } from "lucide-react";
import {
  memo,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent as ReactTouchEvent,
  useState,
} from "react";
import { PortalAttentionMark } from "@/components/portal/PortalAttentionMark";
import { RecordOpener } from "@/components/portal/RecordOpener";
import { Select } from "@/components/ui/application-select";
import { useDraggable } from "@/components/ui/foundation/dnd";
import { RECORD_OPENER_SLOT } from "@/lib/portal/recordRowClick";
import { PipelineCardFace } from "./PipelineCardFace";
import type { PipelineCardFacts } from "./pipelineCards";
import { pipelineMoveTargets } from "./pipelineMoveRules";

export interface PipelineCardActions {
  move: (id: string, targetStage: string) => void;
  open: (id: string) => void;
  toggleDetails: (id: string) => void;
}

interface PipelineCardProps extends PipelineCardFacts {
  actions: PipelineCardActions;
  /** The card shows all its facts and the menu that moves it. */
  detailed: boolean;
  /** The record drawer shows this card's Query. */
  open: boolean;
  /** One stage fills a phone, so there is nowhere to drag to; the menu still moves the card. */
  phone: boolean;
}

const CONTROLS =
  'a, button, input, select, textarea, [role="button"], [role="combobox"], [contenteditable="true"]';

/** The control a press landed on, when that is not the card itself. */
function pressedControl(event: { currentTarget: EventTarget; target: EventTarget }) {
  const control = event.target instanceof Element ? event.target.closest(CONTROLS) : null;
  return control === event.currentTarget ? null : control;
}

/** The open button covers the card, so a drag starts on it too; any other control keeps its press. */
function mayStartDrag(event: { currentTarget: EventTarget; target: EventTarget }) {
  const control = pressedControl(event);
  return !control || control.getAttribute("data-slot") === RECORD_OPENER_SLOT;
}

/** Nothing here plays while the keyboard moves a card. */
const CARD =
  "motion-reduce-spatial relative self-start rounded-lg border px-2.5 pt-2 pb-1 transition-[opacity,border-color,background-color] ease-[var(--portal-ease-out)] [html[data-portal-input=key]_&]:transition-none!";
const QUICK =
  "[transition-duration:var(--portal-t-press),var(--portal-t-state),var(--portal-t-state)]";
/** A card that arrived here filled turns white slowly enough to be seen. */
const SETTLES = "[transition-duration:var(--portal-t-press),300ms,300ms]";

function cardClass({ arrived, filled }: { arrived: boolean; filled: boolean }) {
  return `${CARD} ${arrived ? SETTLES : QUICK} ${
    filled
      ? "border-citius-blue bg-portal-accent-soft"
      : "border-brand-border bg-white hover:border-portal-control"
  }`;
}

/** Everything a closed card shortens, whole, for the pointer. The open card writes it out. */
function wholeText({ client, dates, destination, owner }: PipelineCardFacts) {
  return [client, destination, dates, owner && `Owner: ${owner}`].filter(Boolean).join("\n");
}

/** dnd-kit marks a picked-up card as a pressed button, which a group is not. */
const NOT_A_TOGGLE = { "aria-pressed": undefined };

/** Follows drags. Its content is passed in, so it is not drawn again each time a drag moves. */
function DraggableCard({
  children,
  className,
  client,
  id,
  mode,
  pending,
  stage,
}: Pick<PipelineCardProps, "client" | "id" | "mode" | "pending" | "stage"> & {
  children: ReactNode;
  className: string;
}) {
  const { attributes, isDragging, listeners, setActivatorNodeRef, setNodeRef } = useDraggable({
    attributes: { role: "group", roleDescription: "draggable pipeline card" },
    data: { label: client, moveTargets: pipelineMoveTargets(mode, stage), sourceStage: stage },
    id,
  });
  const setCardRef = (node: HTMLElement | null) => {
    setNodeRef(node);
    setActivatorNodeRef(node);
  };
  const handlePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType !== "touch" && mayStartDrag(event)) {
      listeners?.onPointerDown?.(event);
    }
  };
  const handleTouchStart = (event: ReactTouchEvent<HTMLElement>) => {
    if (mayStartDrag(event)) {
      listeners?.onTouchStart?.(event);
    }
  };
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    // Enter and Space on the open button open the record.
    if (!pressedControl(event)) {
      listeners?.onKeyDown?.(event);
    }
  };
  return (
    <article
      {...attributes}
      {...NOT_A_TOGGLE}
      aria-busy={pending || undefined}
      aria-label={client}
      className={`${className} cursor-grab select-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue ${
        isDragging ? "opacity-40" : ""
      }`}
      data-dnd-dragging={isDragging || undefined}
      data-pipeline-card-id={id}
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      onTouchStart={handleTouchStart}
      ref={setCardRef}
    >
      {children}
    </article>
  );
}

function MoveMenu({
  client,
  id,
  move,
  targets,
}: {
  client: string;
  id: string;
  move: PipelineCardActions["move"];
  targets: string[];
}) {
  return (
    <Select
      aria-label={`Move to a stage: ${client}`}
      className="min-h-8 pointer-coarse:min-h-11 whitespace-nowrap rounded-md text-brand-muted hover:text-citius-blue focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue max-md:min-h-11"
      iconClassName="ml-1"
      onValueChange={(targetStage) => {
        if (targetStage) {
          move(id, targetStage);
        }
      }}
      options={[
        { label: "Move to", value: "" },
        ...targets.map((target) => ({ label: target, value: target })),
      ]}
      value=""
    />
  );
}

/** Opens the card in place. The same button before and after, so focus stays on it. */
function DetailsToggle({
  client,
  detailed,
  onPress,
}: {
  client: string;
  detailed: boolean;
  onPress: () => void;
}) {
  return (
    <button
      aria-expanded={detailed}
      aria-label={`Details: ${client}`}
      className="relative order-last -mr-1.5 pointer-coarse:-mr-2.5 grid pointer-coarse:size-11 size-7 shrink-0 cursor-pointer place-items-center rounded-md text-brand-muted hover:text-citius-blue focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue max-md:size-11"
      onClick={onPress}
      title={detailed ? "Hide details" : "Show details"}
      type="button"
    >
      <ChevronDown
        aria-hidden
        className={`motion-reduce-spatial in-data-[portal-input=key]:transition-none! transition-transform duration-(--portal-t-state) ease-(--portal-ease-out) ${detailed ? "rotate-180" : ""}`}
        size={15}
      />
    </button>
  );
}

/** Everything on the card but its open button. */
function CardContent({
  actions,
  card,
  detailed,
}: {
  actions: PipelineCardActions;
  card: PipelineCardFacts;
  detailed: boolean;
}) {
  const { attention, canMove, client, id, mode, stage } = card;
  return (
    <PipelineCardFace
      {...card}
      detailed={detailed}
      mark={
        attention ? (
          <span className="relative pointer-coarse:-my-3 -mt-0.5 -mr-1 pointer-coarse:-mr-2.5">
            <PortalAttentionMark attention={{ label: attention, tone: "warning" }} />
          </span>
        ) : null
      }
      move={
        canMove ? (
          <MoveMenu
            client={client}
            id={id}
            move={actions.move}
            targets={pipelineMoveTargets(mode, stage)}
          />
        ) : null
      }
      toggle={
        <DetailsToggle
          client={client}
          detailed={detailed}
          onPress={() => actions.toggleDetails(id)}
        />
      }
    />
  );
}

function PipelineCardView({ actions, detailed, open, phone, ...card }: PipelineCardProps) {
  const { canMove, client, code, id, mode, pending, stage } = card;
  // A moved card is drawn anew in its column, so it is pending from its first drawing or never.
  const [arrived] = useState(pending);
  const className = cardClass({ arrived, filled: open || pending });
  const content = (
    <>
      {/* The open button covers the card, so the pointer finds the title around it. */}
      <span title={detailed ? undefined : wholeText(card)}>
        <RecordOpener
          id={id}
          label={client === "Unnamed client" ? code || client : client}
          onOpen={() => actions.open(id)}
          open={open}
        />
      </span>
      <CardContent actions={actions} card={card} detailed={detailed} />
    </>
  );
  return canMove && !phone ? (
    <DraggableCard
      className={className}
      client={client}
      id={id}
      mode={mode}
      pending={pending}
      stage={stage}
    >
      {content}
    </DraggableCard>
  ) : (
    <article aria-busy={pending || undefined} className={className} data-pipeline-card-id={id}>
      {content}
    </article>
  );
}

/**
 * One Query. Every prop is a plain value or never changes, so `memo` leaves the other cards alone
 * when one is moved, opened or sent again by the server.
 */
export const PipelineCard = memo(PipelineCardView);

/** The copy that travels with the pointer. */
export function PipelineDragCopy(props: {
  actions: PipelineCardActions;
  card: PipelineCardFacts;
  detailed: boolean;
}) {
  return (
    <div
      aria-hidden
      className="cursor-grabbing rounded-lg border border-citius-blue bg-white px-2.5 pt-2 pb-1 shadow-portal"
      inert
    >
      <CardContent {...props} />
    </div>
  );
}
