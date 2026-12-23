"use client";

import { ChevronLeft, ChevronRight, TriangleAlert } from "lucide-react";
import { isCalendarMonth, shiftCalendarMonth } from "@/lib/portal/travelCalendar";
import type { CalendarNote } from "./calendarNotes";
import { type CalendarTrip, monthLabel, tripStatesIn } from "./tripPresentation";

const MONTH_BUTTON =
  "inline-grid h-9 min-w-9 place-items-center rounded-lg text-brand-dark hover:bg-portal-canvas disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:h-11 pointer-coarse:min-w-11";

export function CalendarHeader({
  label,
  month,
  onStep,
  onToday,
  summary,
}: {
  label: string;
  month: string;
  onStep: (months: number) => void;
  onToday: () => void;
  summary: string;
}) {
  const previous = shiftCalendarMonth(month, -1);
  const next = shiftCalendarMonth(month, 1);
  const goBack = () => onStep(-1);
  const goOn = () => onStep(1);
  return (
    <div className="@[40rem]:flex grid grid-cols-[1fr_auto] items-center gap-x-3 px-4 py-2">
      <h3 className="font-heading font-semibold text-base text-brand-dark">{label}</h3>
      <div className="row-span-2 flex items-center @[40rem]:gap-1">
        <button
          aria-label={`Previous month, ${monthLabel(previous)}`}
          className={MONTH_BUTTON}
          disabled={!isCalendarMonth(previous)}
          onClick={goBack}
          type="button"
        >
          <ChevronLeft aria-hidden="true" size={18} />
        </button>
        <button
          className={`${MONTH_BUTTON} @[40rem]:px-3 px-2 font-medium text-sm`}
          onClick={onToday}
          type="button"
        >
          Today
        </button>
        <button
          aria-label={`Next month, ${monthLabel(next)}`}
          className={MONTH_BUTTON}
          disabled={!isCalendarMonth(next)}
          onClick={goOn}
          type="button"
        >
          <ChevronRight aria-hidden="true" size={18} />
        </button>
      </div>
      <span
        aria-hidden="true"
        className="@[40rem]:ml-auto text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums"
      >
        {summary}
      </span>
    </div>
  );
}

export function CalendarNotes({ notes }: { notes: CalendarNote[] }) {
  if (notes.length === 0) {
    return null;
  }
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 border-brand-border border-t px-4 py-2.5 text-[length:var(--portal-meta-size)] text-brand-muted">
      {notes.map((note) => (
        <li className="flex items-start gap-1.5" key={note.text}>
          {note.attention ? (
            <TriangleAlert
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-portal-attention"
              size={14}
            />
          ) : null}
          <span className={note.attention ? "text-brand-dark" : ""}>{note.text}</span>
        </li>
      ))}
    </ul>
  );
}

export function StateKey({ trips }: { trips: CalendarTrip[] }) {
  const states = tripStatesIn(trips);
  if (states.length === 0) {
    return null;
  }
  return (
    <ul
      aria-label="How to read the bars"
      className="@[40rem]:flex hidden flex-wrap gap-x-4 gap-y-1 px-4 py-2.5 text-brand-muted text-xs"
    >
      {states.map(({ icon: Icon, iconClassName, label }) => (
        <li className="flex items-center gap-1" key={label}>
          <Icon aria-hidden="true" className={iconClassName} size={13} />
          {label}
        </li>
      ))}
      <li>A number alone is pax</li>
    </ul>
  );
}
