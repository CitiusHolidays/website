// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { Trash2 } from "lucide-react";
import { type Ref, useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { Input } from "@/components/portal/PortalModalForm";
import { DAY_TITLE_LIMIT, type PlanDay } from "./planEdits";
import { fullDate, plural } from "./planWords";
import type { NumberedPlanDay } from "./shownPlan";

export interface DayHeadActions {
  onChange: (patch: Partial<Pick<PlanDay, "date" | "title">>) => void;
  onLeaveField: () => void;
  onRemove: () => void;
}

/** The open day's name and date, and the fields that change them. */
export function DayHead({
  actions,
  day,
  ref,
}: {
  /** Null while the plan is only read. */
  actions: DayHeadActions | null;
  day: NumberedPlanDay;
  ref: Ref<HTMLHeadingElement>;
}) {
  // A day without a date cannot be published, so its fields stand open until it has one.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const editing = actions !== null && (chosen ?? !day.date);
  const { confirm } = usePortalConfirm();

  const remove = async () => {
    const agreed =
      day.stops.length === 0 ||
      (await confirm({
        confirmLabel: "Remove the day",
        losesWork: true,
        message:
          day.stops.length === 1
            ? "1 stop goes with it. Undo brings it back."
            : `${plural(day.stops.length, "stop")} go with it. Undo brings them all back.`,
        title: `Remove day ${day.day}${day.title ? `, ${day.title}` : ""}?`,
      }));
    if (agreed) {
      actions?.onRemove();
    }
  };

  return (
    <div className="pb-3.5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3
            className="text-pretty font-heading font-semibold text-base text-brand-dark outline-none"
            ref={ref}
            tabIndex={-1}
          >
            Day {day.day}
            {day.title ? `, ${day.title}` : ""}
          </h3>
          <p className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
            {fullDate(day.date)}
          </p>
        </div>
        {actions ? (
          <button
            aria-expanded={editing}
            className="portal-quiet-btn text-sm!"
            onClick={() => setChosen(!editing)}
            type="button"
          >
            {editing ? "Done" : "Edit date and title"}
          </button>
        ) : null}
      </div>
      {editing ? (
        <div className="mt-3 grid gap-4 rounded-xl bg-brand-light p-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
          <Input
            label="Date"
            onChange={(date: string) => actions.onChange({ date: date || null })}
            type="date"
            value={day.date ?? ""}
          />
          <Input
            autoComplete="off"
            label="Title"
            maxLength={DAY_TITLE_LIMIT}
            onBlur={actions.onLeaveField}
            onChange={(title: string) => actions.onChange({ title })}
            placeholder="Free day"
            value={day.title ?? ""}
          />
          <div className="col-span-full -my-1">
            <button
              className="portal-quiet-btn -ml-[0.6rem] gap-1.5 text-sm!"
              onClick={remove}
              type="button"
            >
              <Trash2 aria-hidden size={16} />
              Remove this day
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
