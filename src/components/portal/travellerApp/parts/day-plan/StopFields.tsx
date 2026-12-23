// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import type { DayPlanStop } from "@convex/lib/dayPlan";
import { useEffect, useId, useState } from "react";
import { Input, Textarea } from "@/components/portal/PortalModalForm";
import { clockText, type StopPatch, type StopProblem } from "./planEdits";

type StopField = keyof StopPatch;

/**
 * What a stop says, the same in the day list and on the board. Every letter goes into the draft; a
 * time is written out and checked when the field is left, never while it is typed.
 */
export function StopFields({
  isNew,
  onChange,
  onLeaveField,
  problems,
  stop,
}: {
  isNew: boolean;
  onChange: (patch: StopPatch) => void;
  onLeaveField: () => void;
  problems: readonly StopProblem[];
  stop: DayPlanStop;
}) {
  const startsId = useId();
  const [inside, setInside] = useState<StopField | null>(null);

  useEffect(() => {
    if (isNew) {
      document.getElementById(startsId)?.focus();
    }
  }, [isNew, startsId]);

  const field = (name: StopField) => ({
    autoComplete: "off",
    error:
      inside === name ? "" : (problems.find((problem) => problem.field === name)?.message ?? ""),
    onBlur: () => {
      setInside(null);
      onLeaveField();
    },
    onChange: (value: string) => onChange({ [name]: value }),
    onFocus: () => setInside(name),
    value: stop[name] ?? "",
  });
  const clock = (name: "endTime" | "time") => {
    const { onBlur, ...rest } = field(name);
    return {
      ...rest,
      inputMode: "text" as const,
      onBlur: () => {
        const written = clockText(stop[name]);
        if (written !== null && written !== (stop[name] ?? "")) {
          onChange({ [name]: written });
        }
        onBlur();
      },
    };
  };

  return (
    <div className="@container/stop">
      <div className="grid @[30rem]/stop:grid-cols-[6.5rem_6.5rem_minmax(0,1fr)] grid-cols-2 gap-4">
        <Input {...clock("time")} id={startsId} label="Starts" placeholder="09:30" />
        <Input {...clock("endTime")} label="Ends" placeholder="Optional" />
        <div className="@[30rem]/stop:col-span-1 col-span-full">
          <Input {...field("place")} label="What happens" placeholder="Coaches leave the hotel" />
        </div>
        <Textarea
          {...field("note")}
          className="portal-field field-sizing-content min-h-11 resize-none"
          label="Note for travellers"
          placeholder="Optional"
          rows={1}
        />
      </div>
      <div className="mt-4 grid @[22rem]/stop:grid-cols-2 gap-4">
        <Input {...field("meetingPoint")} label="Meeting point" placeholder="Optional" />
        <Input
          {...field("mapPlace")}
          label="Place on the map"
          placeholder="Words for a maps search"
        />
      </div>
    </div>
  );
}
