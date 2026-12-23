// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { Plus } from "lucide-react";
import { chipDate, type PlanMarks, plural, shortDate } from "./planWords";
import type { NumberedPlanDay } from "./shownPlan";

const DAY =
  "portal-press block w-full rounded-lg text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue focus-visible:-outline-offset-2";
/** Wide: a row beside the open day. Narrow: a chip in a strip above it. */
const WIDE =
  "@[38rem]/plan:grid @[38rem]/plan:grid-cols-[1.75rem_minmax(0,1fr)] @[38rem]/plan:px-2 @[38rem]/plan:py-2 @[38rem]/plan:text-left @[38rem]/plan:border-0";
const NARROW =
  "@max-[38rem]/plan:min-w-16 @max-[38rem]/plan:border @max-[38rem]/plan:px-2.5 @max-[38rem]/plan:py-1.5 @max-[38rem]/plan:text-center";

function dayFacts({ day, stops }: NumberedPlanDay, marks: PlanMarks, differs: string) {
  const count = marks.days.get(day);
  if (count) {
    return `${count} ${differs}`;
  }
  return stops.length === 0 ? "no stops" : plural(stops.length, "stop");
}

/** The days of the plan, to open one. Beside the open day where there is room, above it where not. */
export function DayList({
  days,
  differs,
  marks,
  onAdd,
  onOpen,
  openKey,
}: {
  days: readonly NumberedPlanDay[];
  /** "changed" or "differ", after the number of things. */
  differs: string;
  marks: PlanMarks;
  onAdd: (() => void) | null;
  onOpen: (dayKey: string) => void;
  openKey: string | null;
}) {
  return (
    <nav aria-label="Days of the plan" className="min-w-0">
      <ol className="@[38rem]/plan:-mx-2 @max-[38rem]/plan:-mx-4 flex @[38rem]/plan:flex-col @[38rem]/plan:gap-0.5 gap-1.5 @max-[38rem]/plan:overflow-x-auto @max-[38rem]/plan:px-4 @max-[38rem]/plan:py-1">
        {days.map((day) => {
          const open = day.key === openKey;
          return (
            <li className="shrink-0" key={day.key}>
              <button
                aria-current={open ? "true" : undefined}
                className={`${DAY} ${WIDE} ${NARROW} ${
                  open
                    ? "border-citius-blue bg-portal-accent-soft text-citius-blue"
                    : "border-brand-border text-brand-dark hover:bg-brand-light"
                }`}
                onClick={() => onOpen(day.key)}
                type="button"
              >
                <span
                  className={`@[38rem]/plan:self-center font-semibold text-sm tabular-nums ${open ? "" : "@[38rem]/plan:text-brand-muted"}`}
                >
                  <span className="@[38rem]/plan:sr-only">Day </span>
                  {day.day}
                </span>
                <span className="@max-[38rem]/plan:hidden min-w-0">
                  <span className="block truncate font-medium text-sm">
                    {day.title || "No title"}
                  </span>
                  <span className="block text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
                    {shortDate(day.date)} · {dayFacts(day, marks, differs)}
                  </span>
                </span>
                <span
                  className={`block @[38rem]/plan:hidden whitespace-nowrap text-[length:var(--portal-meta-size)] tabular-nums ${open ? "" : "text-brand-muted"}`}
                >
                  {chipDate(day.date)}
                </span>
              </button>
            </li>
          );
        })}
        {onAdd ? (
          <li className="@[38rem]/plan:mt-1 shrink-0 @max-[38rem]/plan:self-center">
            <button
              className="portal-quiet-btn mr-0! gap-1.5 whitespace-nowrap px-2! text-sm!"
              onClick={onAdd}
              type="button"
            >
              <Plus aria-hidden size={16} />
              Add a day
            </button>
          </li>
        ) : null}
      </ol>
    </nav>
  );
}
