// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import type { DayPlanStop } from "@convex/lib/dayPlan";
import { Plus } from "lucide-react";
import { useEffect, useRef } from "react";
import { DayHead } from "./DayHead";
import type { DragParts, StopDrag } from "./dragParts";
import { outOfOrder, type StopProblem } from "./planEdits";
import type { PlanMarks } from "./planWords";
import { StopActions } from "./StopActions";
import { StopFields } from "./StopFields";
import { StopFact, StopRow } from "./StopRow";
import type { NumberedPlanDay } from "./shownPlan";
import { stopMark } from "./stopMark";
import type { PlanHands, PlanPlace } from "./usePlanHands";

/** One day as it is only read: a published plan, or the trip's plan for a group without its own. */
export function ReadDay({ day, marks }: { day: NumberedPlanDay; marks: PlanMarks }) {
  const headRef = useRef<HTMLHeadingElement>(null);
  return (
    <section aria-label={`Day ${day.day}`} className="min-w-0">
      <DayHead actions={null} day={day} ref={headRef} />
      {day.stops.length > 0 ? (
        <ul className="border-brand-border border-b">
          {day.stops.map((stop) => (
            <StopFact
              key={stop.id}
              mark={stopMark(stop, { late: new Set(), marks, problems: [] })}
              stop={stop}
            />
          ))}
        </ul>
      ) : (
        <p className="border-brand-border border-t py-3 text-brand-muted text-sm">
          No stops on this day.
        </p>
      )}
    </section>
  );
}

/** The open day: its stops in order, one of them open to write in. */
export function OpenDay({
  day,
  days,
  drag,
  hands,
  marks,
  place,
  problems,
  toHead,
}: {
  day: NumberedPlanDay;
  days: readonly NumberedPlanDay[];
  /** Null when the drag code did not load: the menus still move a stop. */
  drag: DragParts | null;
  hands: PlanHands;
  marks: PlanMarks;
  place: PlanPlace;
  problems: readonly StopProblem[];
  /** Starts with the keyboard on the day's name. */
  toHead: boolean;
}) {
  const headRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (toHead) {
      headRef.current?.focus({ preventScroll: true });
    }
  }, [toHead]);
  // A stop being given another time finds its place when it is left, so it is not called out of order.
  const late = outOfOrder(hands.settled(day).stops);
  // What had the keyboard has left the day, so the day's name takes it.
  const focusHead = () => headRef.current?.focus({ preventScroll: true });

  const row = (stop: DayPlanStop, index: number, stopDrag: StopDrag | null) => {
    const open = place.stopId === stop.id;
    return (
      <StopRow
        drag={stopDrag}
        key={stop.id}
        mark={stopMark(stop, { late, marks, problems: open ? [] : problems })}
        onToggle={() => hands.goTo(day.key, open ? null : stop.id)}
        open={open}
        stop={stop}
      >
        <StopFields
          isNew={place.isNew}
          onChange={(patch) => hands.changeStop(stop.id, patch)}
          onLeaveField={hands.endTyping}
          problems={problems.filter(({ stopId }) => stopId === stop.id)}
          stop={stop}
        />
        <div className="@container/stop mt-2">
          <StopActions
            days={days}
            index={index}
            name={stop.place || "this stop"}
            onCopy={(dayKey) => hands.copyStop(stop.id, dayKey)}
            onMove={(dayKey, to) => {
              hands.moveStop(stop.id, dayKey, to);
              if (dayKey !== day.key) {
                focusHead();
              }
            }}
            onRemove={() => {
              hands.removeStop(stop.id);
              focusHead();
            }}
            stopCount={day.stops.length}
            today={day.key}
          />
        </div>
      </StopRow>
    );
  };

  const list = (
    <ul className={day.stops.length > 0 ? "border-brand-border border-b" : ""}>
      {day.stops.map((stop, index) =>
        drag ? (
          <drag.SortableStop id={stop.id} key={stop.id}>
            {(stopDrag) => row(stop, index, stopDrag)}
          </drag.SortableStop>
        ) : (
          row(stop, index, null)
        )
      )}
    </ul>
  );

  return (
    <section aria-label={`Day ${day.day}`} className="min-w-0">
      <DayHead
        actions={{
          onChange: (patch) => hands.changeDay(day.key, patch),
          onLeaveField: hands.endTyping,
          onRemove: () => {
            hands.removeDay(day.key);
            focusHead();
          },
        }}
        day={day}
        key={day.key}
        ref={headRef}
      />
      {late.size > 0 ? (
        <p className="flex flex-wrap items-center gap-x-3 pb-1.5 text-brand-muted text-sm">
          Some times here are out of order. Travellers read them as they stand.
          <button
            className="portal-quiet-btn -ml-[0.6rem] text-sm!"
            onClick={() => hands.sortDay(day.key)}
            type="button"
          >
            Sort by time
          </button>
        </p>
      ) : null}
      {drag ? (
        <drag.SortableStops
          onMove={(stopId, index) => hands.moveStop(stopId, day.key, index)}
          stops={day.stops.map(({ id, place: name }) => ({ id, name: name || "New stop" }))}
        >
          {list}
        </drag.SortableStops>
      ) : (
        list
      )}
      {day.stops.length === 0 ? (
        <p className="border-brand-border border-t py-3 text-brand-muted text-sm">
          No stops yet. A day without stops needs a title, such as "Free day".
        </p>
      ) : null}
      <button
        className="portal-quiet-btn mt-1.5 -ml-[0.6rem] gap-1.5 text-sm!"
        onClick={() => hands.addStop(day.key)}
        type="button"
      >
        <Plus aria-hidden size={16} />
        Add a stop
      </button>
    </section>
  );
}
