// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { useState } from "react";
import { Radio, RadioGroup } from "@/components/ui/application-radio";
import { formatDisplayDate } from "@/lib/formatDate";
import { PlanDialog } from "./PlanDialog";
import type { ServerPlan } from "./planDesk";
import { countStops, moveToStart, type Plan, planFromDates } from "./planEdits";
import { plural, readersOf } from "./planWords";

type From = "copy" | "empty";

/** Gives a group a plan of its own, from the trip's plan or from empty days. */
export function StartPlanDialog({
  group,
  onClose,
  onStart,
  open,
  plans,
  tripPlan,
}: {
  group: ServerPlan;
  onClose: () => void;
  onStart: (from: Plan) => void;
  open: boolean;
  plans: readonly ServerPlan[];
  tripPlan: Plan;
}) {
  const [from, setFrom] = useState<From>("copy");
  const { groupCode, travelEndDate: end, travelStartDate: start } = group;
  const copied = moveToStart(tripPlan, start);
  const moved = copied !== tripPlan;
  const dates = [start, end].filter(Boolean).map((date) => formatDisplayDate(date));
  const choices = [
    {
      detail: `${plural(tripPlan.days.length, "day")} and ${plural(countStops(tripPlan.days), "stop")}, ${moved ? `from ${formatDisplayDate(start)} as this group travels` : "ready to change"}`,
      label: "Copy the trip's plan",
      value: "copy",
    },
    {
      detail: dates.join(" to ") || "No travel dates yet, so you add the days",
      label: "Start with empty days",
      value: "empty",
    },
  ] as const;
  return (
    <PlanDialog
      busy={false}
      closeLabel="Cancel"
      error={null}
      help={`${readersOf(group, plans)} keep reading the trip's plan until you publish the new one. After that, changes to the trip's plan no longer reach them.`}
      onClose={onClose}
      onSubmit={() => onStart(from === "copy" ? copied : planFromDates(start, end))}
      open={open}
      submitLabel="Start the plan"
      title={`Start a plan for ${groupCode}?`}
      unsaved={from !== "copy"}
    >
      <RadioGroup<From>
        aria-label="What the new plan starts from"
        className="-my-3 divide-y divide-brand-border"
        onValueChange={setFrom}
        value={from}
      >
        {choices.map(({ detail, label, value }) => (
          // biome-ignore lint/a11y/noLabelWithoutControl: the radio inside is the control.
          <label className="flex cursor-pointer items-start gap-3 py-3.5 text-sm" key={value}>
            <Radio<From> className="mt-0.5" value={value} />
            <span>
              <span className="block font-medium text-brand-dark">{label}</span>
              <span className="block text-brand-muted tabular-nums">{detail}</span>
            </span>
          </label>
        ))}
      </RadioGroup>
    </PlanDialog>
  );
}
