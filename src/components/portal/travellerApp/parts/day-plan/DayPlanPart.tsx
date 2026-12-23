// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { useEffect, useState } from "react";
import { PartFrame } from "../../PartFrame";
import { PartWaiting } from "../../PartNotice";
import { usePartPlace } from "../../partPlace";
import { DayPlanEditor } from "./DayPlanEditor";
import { DayPlanOverview } from "./DayPlanOverview";
import { useDayPlanAddress } from "./dayPlanAddress";
import { type DragParts, loadDragParts } from "./dragParts";
import { planKey } from "./planDesk";
import { firstDayKey, showPlan } from "./shownPlan";
import { usePlanDesk } from "./usePlanDesk";
import type { PlanPlace } from "./usePlanHands";

/** The drag code, once it is wanted: undefined on its way, null when it could not be loaded. */
function useDragParts(wanted: boolean) {
  const [parts, setParts] = useState<DragParts | null>();
  useEffect(() => {
    let left = false;
    const keep = (loaded: DragParts | null) => {
      if (!left) {
        setParts(loaded);
      }
    };
    if (wanted) {
      loadDragParts().then(keep, () => keep(null));
    }
    return () => {
      left = true;
    };
  }, [wanted]);
  return parts;
}

/**
 * The day plan. Beside the list of parts it says where each plan stands; with the page to itself it
 * is where they are written. What is being written lives here, above both and above the views, so
 * turning a phone or changing the view loses nothing.
 */
export default function DayPlanPart() {
  const { jobCardId, page } = usePartPlace();
  const { data, desk, offline, states } = usePlanDesk(jobCardId);
  const address = useDayPlanAddress();
  const { group, setGroup, view } = address;
  const drag = useDragParts(page);
  const [places, setPlaces] = useState<Readonly<Record<string, PlanPlace>>>({});

  const trip = data?.plans.find(({ travelBatchId }) => travelBatchId === null);
  if (!(data && states && trip) || (page && drag === undefined)) {
    return (
      <PartFrame>
        <PartWaiting />
      </PartFrame>
    );
  }

  const { plans, proposalText } = data;
  if (!page) {
    const all = plans.map((plan) => showPlan(plan, trip, states));
    return (
      <DayPlanOverview all={all} plans={plans} trip={showPlan(trip, trip, states)} view={view} />
    );
  }

  const server = plans.find((plan) => planKey(plan) === group) ?? trip;
  const key = planKey(server);
  const shown = showPlan(server, trip, states);
  const tripShown = showPlan(trip, trip, states);
  const place = places[key] ?? {
    dayKey: firstDayKey(shown),
    isNew: false,
    stopId: null,
    timeWas: null,
  };
  return (
    <DayPlanEditor
      address={address}
      desk={desk}
      drag={drag ?? null}
      key={key}
      offline={offline}
      onOpenGroup={setGroup}
      place={place}
      plans={plans}
      proposalText={proposalText}
      setPlace={(next) => setPlaces((now) => ({ ...now, [key]: next }))}
      shown={shown}
      trip={tripShown}
    />
  );
}
