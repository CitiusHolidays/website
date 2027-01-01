"use client";

import { ChevronLeft, ChevronRight, Plane } from "lucide-react";
import Link from "next/link";
import { type CSSProperties, useState } from "react";
import { Button } from "@/components/ui/application-button";
import {
  addDays,
  type Departure,
  daysBetween,
  dueWords,
  shortDay,
  type TripNeed,
  tripHead,
  tripKey,
  tripName,
  tripPeople,
  tripSteps,
  weekDay,
} from "@/lib/portal/tripNeeds";
import { useHeadline, useNothingToShow, useTripCount } from "./OperationsFrame";
import { tripHref } from "./operationsAddress";
import { useOperations } from "./operationsContext";
import { TripMark } from "./TripMark";

const WEEKS = 10;
const DAYS_SHOWN = WEEKS * 7;
const DAYS_MOVED = 28;
/** Two marks nearer than this lie on top of each other. */
const GAP = 2.4;
const WEEK_NUMBERS = Array.from({ length: WEEKS }, (_, week) => week);
const LEGEND = [
  { label: "Needs a person", mark: "act" },
  { label: "When there is time", mark: "todo" },
  { label: "Under way", mark: "move" },
  { label: "Done", mark: "done" },
  { label: "Later", mark: "wait" },
] as const;

/** Where something stands on the line, in percent. */
const at = (x: number): CSSProperties & Record<"--x", string> => ({ "--x": `${x}%` });

/** The marks of a trip in order, pushed apart where their days are close. */
function spread(steps: readonly TripNeed[], place: (day: string) => number) {
  let last = -GAP;
  return steps.map((step) => {
    last = Math.max(place(step.due ?? ""), last + GAP);
    return { step, x: last };
  });
}

/** The line of a trip: its marks up to the day it leaves, or a bar while it is away. */
function TripMarks({ place, trip }: { place: (day: string) => number; trip: Departure }) {
  const { reader, today } = useOperations();
  const start = trip.startDate ? place(trip.startDate) : null;
  const isAway = tripHead(trip, reader, today).mark === "quiet";
  const back = trip.endDate ? place(trip.endDate) : (start ?? 0);
  const awayWidth = Math.max(1, Math.min(100, back) - Math.max(0, start ?? 0));
  const steps = isAway ? [] : tripSteps(trip, reader).filter(({ due }) => due !== null);
  steps.sort((left, right) => (left.due ?? "").localeCompare(right.due ?? ""));
  const marks = spread(steps, place).filter(({ x }) => x >= 0 && x <= 98);
  const [first] = marks;
  if (start === null) {
    return null;
  }
  if (isAway) {
    return start <= 98 ? (
      <span
        aria-hidden="true"
        className="ops-cal-away"
        style={{ ...at(Math.max(0, start)), width: `${awayWidth}%` }}
      />
    ) : null;
  }
  return (
    <>
      {first ? (
        <span
          aria-hidden="true"
          className="ops-cal-line"
          style={{ ...at(first.x), width: `${Math.min(98, start) - first.x}%` }}
        />
      ) : null}
      {marks.map(({ step, x }) => (
        <span
          className="ops-cal-mark"
          key={step.kind}
          style={at(x)}
          title={`${step.label}, by ${shortDay(step.due ?? "")}: ${step.text}`}
        >
          <TripMark mark={step.mark} />
        </span>
      ))}
      {start >= 0 && start <= 98 && trip.startDate ? (
        <span className="ops-cal-plane" style={at(start)}>
          <Plane aria-hidden="true" size={16} />
          <span className="ops-small">
            <span className="sr-only">Leaves </span>
            {shortDay(trip.startDate)}
          </span>
        </span>
      ) : null}
    </>
  );
}

function TripLine({ from, trip }: { from: string; trip: Departure }) {
  const { open, reader, today } = useOperations();
  const place = (day: string) => (daysBetween(from, day) / DAYS_SHOWN) * 100;
  const head = tripHead(trip, reader, today);
  const start = trip.startDate ? place(trip.startDate) : null;
  const headAt = Math.min(62, Math.max(0.5, head.due ? place(head.due) : (start ?? 0)));
  const small = head.mark === "act" ? dueWords(head, today) : "";
  const words = (
    <>
      {head.text}
      {small ? <span className="ops-small">{small}</span> : null}
    </>
  );
  return (
    <li>
      <Link className="ops-cal-name" href={tripHref(trip)} prefetch={false}>
        <b>{tripName(trip)}</b>
        <span className="ops-small">
          {[trip.destination, tripPeople(trip)].filter(Boolean).join(", ")}
        </span>
      </Link>
      <div className="ops-cal-track">
        <TripMarks place={place} trip={trip} />
        <div className="ops-cal-say" style={at(headAt)}>
          {head.thing ? (
            <button
              className="ops-cal-words"
              data-mark={head.mark}
              onClick={() => open(head.thing)}
              type="button"
            >
              {words}
            </button>
          ) : (
            <span className="ops-cal-words">{words}</span>
          )}
        </div>
      </div>
    </li>
  );
}

const TIGHT_FROM = 10;

export function CalendarView() {
  const { shown, today } = useOperations();
  const nothing = useNothingToShow();
  const title = useHeadline();
  const count = useTripCount();
  const [moved, setMoved] = useState(0);
  if (nothing) {
    return nothing;
  }
  const from = addDays(today, moved * DAYS_MOVED - 7);
  const todayAt = (daysBetween(from, today) / DAYS_SHOWN) * 100;
  return (
    <div className="ops-page ops-page-wide">
      <header className="ops-head">
        <div>
          <h1>{title}</h1>
          <p>
            {weekDay(today)}. {count}, each up to the day it leaves.
          </p>
        </div>
        <div className="flex gap-2 max-lg:hidden">
          <Button
            aria-label="Four weeks earlier"
            onClick={() => setMoved(moved - 1)}
            type="button"
            variant="outline"
          >
            <ChevronLeft aria-hidden="true" size={18} />
          </Button>
          <Button
            disabled={moved === 0}
            onClick={() => setMoved(0)}
            type="button"
            variant="outline"
          >
            Today
          </Button>
          <Button
            aria-label="Four weeks later"
            onClick={() => setMoved(moved + 1)}
            type="button"
            variant="outline"
          >
            <ChevronRight aria-hidden="true" size={18} />
          </Button>
        </div>
      </header>
      <div className="ops-cal" data-tight={shown.length >= TIGHT_FROM || undefined}>
        <div aria-hidden="true" className="ops-cal-weeks">
          {WEEK_NUMBERS.map((week) => (
            <span key={week} style={at((week / WEEKS) * 100)}>
              {shortDay(addDays(from, week * 7))}
            </span>
          ))}
        </div>
        {todayAt >= 0 && todayAt <= 100 ? (
          <div aria-hidden="true" className="ops-cal-today">
            <i style={at(todayAt)}>Today</i>
          </div>
        ) : null}
        <ul>
          {shown.map((trip) => (
            <TripLine from={from} key={tripKey(trip)} trip={trip} />
          ))}
        </ul>
      </div>
      <p className="ops-legend">
        {LEGEND.map(({ label, mark }) => (
          <span key={mark}>
            <TripMark mark={mark} />
            {label}
          </span>
        ))}
      </p>
    </div>
  );
}
