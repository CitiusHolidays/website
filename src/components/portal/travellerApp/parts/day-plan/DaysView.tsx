"use client";

import { DayList } from "./DayList";
import type { DragParts } from "./dragParts";
import { OpenDay, ReadDay } from "./OpenDay";
import { planProblems } from "./planEdits";
import { numbered, type ShownPlan } from "./shownPlan";
import type { PlanHands, PlanPlace } from "./usePlanHands";

/** The plan as a list of days beside the open one. */
export function DaysView({
  drag,
  hands,
  onOpenDay,
  place,
  shown,
  toDayHead,
}: {
  drag: DragParts | null;
  /** Null while the plan is only read. */
  hands: PlanHands | null;
  onOpenDay: (dayKey: string) => void;
  place: PlanPlace;
  shown: ShownPlan;
  /** The board sent the person here for this day's date and title. */
  toDayHead: boolean;
}) {
  const { compared, marks, plan } = shown;
  const days = numbered(plan);
  const day = days.find(({ key }) => key === place.dayKey) ?? days[0];
  return (
    <div className="@container/plan">
      <div className="grid @[38rem]/plan:grid-cols-[13.25rem_minmax(0,1fr)] grid-cols-1 gap-x-8 gap-y-5">
        <DayList
          days={days}
          differs={compared === "trip" ? "differ" : "changed"}
          marks={marks}
          onAdd={hands?.addDay ?? null}
          onOpen={onOpenDay}
          openKey={day?.key ?? null}
        />
        {day && hands ? (
          <OpenDay
            day={day}
            days={days}
            drag={drag}
            hands={hands}
            marks={marks}
            place={place}
            problems={planProblems(plan)}
            toHead={toDayHead}
          />
        ) : null}
        {day && !hands ? <ReadDay day={day} marks={marks} /> : null}
      </div>
    </div>
  );
}
