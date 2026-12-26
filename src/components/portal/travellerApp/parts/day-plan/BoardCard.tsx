// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import type { DayPlanStop } from "@convex/lib/dayPlan";
import { MapPin, StickyNote, Users } from "lucide-react";
import type { CardDrag } from "./boardDrag";
import { stopClock } from "./planWords";
import type { StopMark } from "./stopMark";

const HOLDS = [
  { field: "note", icon: StickyNote, words: "Has a note" },
  { field: "meetingPoint", icon: Users, words: "Has a meeting point" },
  { field: "mapPlace", icon: MapPin, words: "Has a place on the map" },
] as const;

/** What a stop says on the board: its time, how it differs, its name, and what else it holds. */
function CardFace({ mark, stop }: { mark: StopMark | null; stop: DayPlanStop }) {
  const holds = HOLDS.filter(({ field }) => stop[field]?.trim());
  return (
    <>
      <span className="flex items-baseline justify-between gap-2 text-[length:var(--portal-meta-size)] tabular-nums">
        <span className="text-brand-muted">{stopClock(stop) || "No time"}</span>
        <span className={mark?.attention ? "text-portal-attention" : "text-brand-dark"}>
          {mark?.words}
        </span>
      </span>
      <span
        className={`block text-sm [overflow-wrap:anywhere] ${stop.place ? "font-medium text-brand-dark" : "text-brand-muted"}`}
      >
        {stop.place || "New stop"}
      </span>
      {holds.length > 0 ? (
        <span className="mt-1.5 flex gap-2 text-brand-muted">
          {holds.map(({ field, icon: Icon, words }) => (
            <span key={field} title={words}>
              <Icon aria-hidden size={14} />
              <span className="sr-only">{words}</span>
            </span>
          ))}
        </span>
      ) : null}
    </>
  );
}

const CARD = "rounded-lg border";
const FACE = "px-2.5 py-2";

/** A stop that is only shown: the trip's plan under a group's. */
export function CardFact({ mark, stop }: { mark: StopMark | null; stop: DayPlanStop }) {
  return (
    <li className={`${CARD} ${FACE} border-brand-border bg-white`}>
      <CardFace mark={mark} stop={stop} />
    </li>
  );
}

/** The copy that travels with the pointer. */
export function CarriedCard({ mark, stop }: { mark: StopMark | null; stop: DayPlanStop }) {
  return (
    <div
      aria-hidden
      className={`${CARD} ${FACE} cursor-grabbing border-citius-blue bg-white shadow-portal`}
    >
      <CardFace mark={mark} stop={stop} />
    </div>
  );
}

/** Where a carried stop would go. */
export function CardSlot() {
  return (
    <li
      aria-hidden
      className="h-14 rounded-lg border border-portal-control border-dashed bg-portal-canvas"
    />
  );
}

/** Put down by hand, a card turns white slowly enough to be seen, also where it is drawn anew. */
const LANDED =
  "duration-300 starting:border-citius-blue starting:bg-portal-accent-soft [html[data-portal-input=key]_&]:transition-none!";

/** One stop of the board. Pressing it opens it beside the board; the whole card can be dragged. */
export function BoardCard({
  drag,
  mark,
  onToggle,
  open,
  panelId,
  stop,
}: {
  drag: CardDrag | null;
  mark: StopMark | null;
  onToggle: () => void;
  open: boolean;
  panelId: string;
  stop: DayPlanStop;
}) {
  const filled = open || drag?.dragging;
  return (
    <li
      className={`motion-reduce-spatial ${CARD} transition-[opacity,background-color,border-color] ease-[var(--portal-ease-out)] ${
        drag?.landed ? LANDED : "duration-[var(--portal-t-press)]"
      } ${filled ? "border-citius-blue bg-portal-accent-soft" : "border-brand-border bg-white hover:border-portal-control"} ${
        drag?.dragging ? "opacity-40" : ""
      }`}
      data-stop-id={stop.id}
      ref={drag?.ref}
    >
      <button
        {...drag?.handle}
        aria-controls={open ? panelId : undefined}
        aria-expanded={open}
        className={`portal-press block w-full select-none rounded-lg text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue ${FACE} ${
          drag ? "cursor-grab" : ""
        }`}
        onClick={onToggle}
        type="button"
      >
        <CardFace mark={mark} stop={stop} />
      </button>
    </li>
  );
}
