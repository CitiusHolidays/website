// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import type { DayPlanStop } from "@convex/lib/dayPlan";
import { ChevronDown, GripVertical } from "lucide-react";
import { type ReactNode, useId } from "react";
import type { StopDrag } from "./dragParts";
import { clockText } from "./planEdits";
import { stopDetails } from "./planWords";
import type { StopMark } from "./stopMark";

function StopWords({
  mark,
  open,
  stop,
}: {
  mark: StopMark | null;
  open: boolean;
  stop: DayPlanStop;
}) {
  const details = open ? "" : stopDetails(stop);
  return (
    <>
      <span
        className={`tabular-nums ${open ? "font-semibold" : ""} ${stop.time ? "text-brand-dark" : "text-brand-muted"}`}
      >
        {clockText(stop.time) || stop.time || "–"}
      </span>
      <span className="min-w-0">
        <span
          className={`block [overflow-wrap:anywhere] ${open ? "font-semibold" : "font-medium"} ${stop.place ? "text-brand-dark" : "text-brand-muted"}`}
        >
          {stop.place || "New stop"}
        </span>
        {details ? (
          <span className="block text-[length:var(--portal-meta-size)] text-brand-muted [overflow-wrap:anywhere]">
            {details}
          </span>
        ) : null}
      </span>
      <span
        className={`text-right text-[length:var(--portal-meta-size)] tabular-nums ${mark?.attention ? "text-portal-attention" : "text-brand-muted"}`}
      >
        {mark?.words}
      </span>
    </>
  );
}

const WORDS = "grid flex-1 grid-cols-[3rem_minmax(0,1fr)_auto] gap-x-3 text-left text-sm";

/** A published stop: it is only read here. */
export function StopFact({ mark, stop }: { mark: StopMark | null; stop: DayPlanStop }) {
  return (
    <li className={`${WORDS} border-brand-border border-t py-3`}>
      <StopWords mark={mark} open={false} stop={stop} />
    </li>
  );
}

/**
 * One stop of the open day. Pressing it opens its fields in place. The row takes the drag's own
 * colour while it is carried and turns white as it lands, slowly enough to be seen.
 */
export function StopRow({
  children,
  drag,
  mark,
  onToggle,
  open,
  stop,
}: {
  /** Its fields, while it is open. */
  children: ReactNode;
  drag: StopDrag | null;
  mark: StopMark | null;
  onToggle: () => void;
  open: boolean;
  stop: DayPlanStop;
}) {
  const fieldsId = useId();
  const dragging = drag?.dragging ?? false;
  const look = open
    ? "z-1 -mx-4 -mt-px rounded-xl border-brand-border px-4 [&+li]:border-t-transparent"
    : "border-x-0 border-transparent border-t-brand-border";
  return (
    <li
      {...drag?.row}
      className={`motion-reduce-spatial relative border transition-[background-color] duration-300 ease-[var(--portal-ease-out)] [html[data-portal-input=key]_&]:transition-none! ${look} ${
        dragging
          ? "z-2 -mx-4 rounded-xl border-citius-blue! border-x bg-portal-accent-soft px-4"
          : "bg-white"
      }`}
      data-stop-id={stop.id}
    >
      <div className="flex items-start gap-1">
        {drag ? (
          <button
            {...drag.handle}
            aria-label={`Move ${stop.place || "this stop"}`}
            className="mt-1.5 pointer-coarse:mt-0 -ml-2.5 grid pointer-coarse:size-11 size-8 shrink-0 cursor-grab touch-none place-items-center rounded-md text-brand-muted hover:text-brand-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue active:cursor-grabbing"
            type="button"
          >
            <GripVertical aria-hidden size={16} />
          </button>
        ) : null}
        <button
          aria-controls={open ? fieldsId : undefined}
          aria-expanded={open}
          className="portal-press flex min-h-11 min-w-0 flex-1 items-start gap-3 rounded-md py-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue focus-visible:-outline-offset-2"
          onClick={onToggle}
          type="button"
        >
          <span className={WORDS}>
            <StopWords mark={mark} open={open} stop={stop} />
          </span>
          <ChevronDown
            aria-hidden
            className={`motion-reduce-spatial mt-0.5 shrink-0 text-brand-muted transition-transform duration-[var(--portal-t-state)] ease-[var(--portal-ease-out)] ${open ? "rotate-180" : ""}`}
            size={16}
          />
        </button>
      </div>
      {open ? (
        <div className="pt-1 pb-2" id={fieldsId}>
          {children}
        </div>
      ) : null}
    </li>
  );
}
