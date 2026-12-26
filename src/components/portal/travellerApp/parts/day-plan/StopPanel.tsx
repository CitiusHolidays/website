// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { PhonePiece } from "../../phone/PhoneFrame";
import { ScreenDay, ScreenStop } from "./DayPlanScreen";
import type { Plan } from "./planEdits";
import { stopClock, stopDetails } from "./planWords";
import { type NumberedPlanDay, screenDay } from "./shownPlan";

/** The open stop as travellers read it, or its whole day. */
function StopOnPhone({ dayKey, plan, stopId }: { dayKey: string; plan: Plan; stopId: string }) {
  const [wholeDay, setWholeDay] = useState(false);
  const day = screenDay(plan, dayKey);
  const stop = day?.stops.find(({ id }) => id === stopId);
  return (
    <section aria-label="On the phone" className="mt-4">
      <div className="mb-1.5 flex min-h-9 items-center justify-between gap-3">
        <h4 className="font-semibold text-brand-dark text-sm">On the phone</h4>
        <button
          className="portal-quiet-btn text-sm!"
          onClick={() => setWholeDay(!wholeDay)}
          type="button"
        >
          {wholeDay ? "Only this stop" : "Whole day"}
        </button>
      </div>
      {day && (stop || wholeDay) ? (
        <PhonePiece>
          {wholeDay || !stop ? <ScreenDay day={day} /> : <ScreenStop stop={stop} />}
        </PhonePiece>
      ) : (
        <p className="text-brand-muted text-sm">
          Travellers see this stop once it says what happens.
        </p>
      )}
    </section>
  );
}

/** A stop beside the board: its fields while the plan is written, or what it says. */
export function StopPanel({
  children,
  day,
  id,
  index,
  onClose,
  plan,
  takesFocus,
}: {
  /** Its fields and commands. Null while the plan is only read. */
  children: ReactNode;
  day: NumberedPlanDay;
  id: string;
  /** The stop's place in its day. */
  index: number;
  onClose: () => void;
  plan: Plan;
  /** The stop was opened from its card, so the keyboard goes on from here. */
  takesFocus: boolean;
}) {
  const headRef = useRef<HTMLHeadingElement>(null);
  const stop = day.stops[index];
  const stopId = stop.id;
  useEffect(() => {
    if (stopId && takesFocus) {
      headRef.current?.focus({ preventScroll: true });
    }
  }, [stopId, takesFocus]);
  const handleKey = (event: KeyboardEvent<HTMLElement>) => {
    // A menu opened from here sends its keys here too, though it stands elsewhere on the page.
    const inside = event.target instanceof Node && event.currentTarget.contains(event.target);
    if (event.key === "Escape" && inside && !event.defaultPrevented) {
      event.preventDefault();
      onClose();
    }
  };
  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Escape closes it from any field inside.
    <aside
      aria-label={`${children ? "Edit stop" : "Stop"}: ${stop.place || "New stop"}`}
      className="sticky top-[calc(var(--portal-chrome-height)+4.5rem)] max-h-[calc(100dvh-var(--portal-chrome-height)-4.5rem)] min-w-0 self-start overflow-y-auto overscroll-contain pt-3.5 pr-1 pb-6 pl-6"
      id={id}
      onKeyDown={handleKey}
    >
      <div className="mb-2 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3
            className="font-heading font-semibold text-base text-brand-dark outline-none"
            ref={headRef}
            tabIndex={-1}
          >
            {children ? "Edit stop" : stop.place}
          </h3>
          <p className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
            {children ? "" : `${stopClock(stop) || "No time"}, `}
            {children ? "Day" : "day"} {day.day}
            {day.title ? `, ${day.title}` : ""}
          </p>
        </div>
        <button
          aria-label="Close the stop"
          className="portal-record-icon-btn -mr-2"
          onClick={onClose}
          type="button"
        >
          <X aria-hidden size={18} />
        </button>
      </div>
      {children ?? (
        <p className="text-brand-dark text-sm [overflow-wrap:anywhere]">{stopDetails(stop)}</p>
      )}
      <StopOnPhone dayKey={day.key} plan={plan} stopId={stopId} />
    </aside>
  );
}
