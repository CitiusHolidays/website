"use client";

import { usePortalToast } from "@/components/portal/PortalToast";
import type { PlanEditor } from "./planEditor";
import {
  addDay,
  addStop,
  changeDay,
  changeStop,
  copyStop,
  findStop,
  moveStop,
  type PlanDay,
  removeDay,
  removeStop,
  type StopPatch,
  settleStop,
  sortDay,
} from "./planEdits";

/** What is open in a plan. Both views read it, so going from one to the other keeps it. */
export interface PlanPlace {
  dayKey: string | null;
  /** The stop was just added, so its first field takes the keyboard. */
  isNew: boolean;
  stopId: string | null;
  /** The stop's time when it was opened. */
  timeWas: string | null;
}

const NOBODY_WRITES: Pick<PlanEditor, "change" | "endTyping" | "tidy"> & {
  getState: () => Pick<ReturnType<PlanEditor["getState"]>, "plan">;
} = {
  change: () => undefined,
  endTyping: () => undefined,
  getState: () => ({ plan: { days: [], title: "" } }),
  tidy: () => undefined,
};

/** Everything a person can do to the plan on screen, for the day list and the board alike. */
export function usePlanHands({
  editor: writing,
  place,
  setPlace,
}: {
  /** Null while the plan is only read; then nothing here but going to a day does anything. */
  editor: PlanEditor | null;
  place: PlanPlace;
  setPlace: (place: PlanPlace) => void;
}) {
  const toast = usePortalToast();

  const editor = writing ?? NOBODY_WRITES;
  const plan = () => editor.getState().plan;
  const nameOf = (stopId: string) => findStop(plan(), stopId)?.stop.place || "The stop";
  const titleOf = (dayKey: string) => {
    const index = plan().days.findIndex(({ key }) => key === dayKey);
    return plan().days[index]?.title || `day ${index + 1}`;
  };

  /** A stop given another time takes its place in the day once the person leaves it. */
  const leaveStop = () => {
    const { stopId, timeWas } = place;
    editor.endTyping();
    if (stopId && findStop(plan(), stopId)?.stop.time !== timeWas) {
      editor.tidy((now) => settleStop(now, stopId));
    }
  };
  const goTo = (dayKey: string | null, stopId: string | null = null, isNew = false) => {
    leaveStop();
    setPlace({ dayKey, isNew, stopId, timeWas: findStop(plan(), stopId)?.stop.time ?? null });
  };

  return {
    addDay: () => {
      leaveStop();
      const added = addDay(plan());
      editor.change(() => added.plan);
      goTo(added.dayKey);
    },
    addStop: (dayKey: string) => {
      leaveStop();
      const added = addStop(plan(), dayKey);
      editor.change(() => added.plan);
      goTo(dayKey, added.stopId, true);
    },
    changeDay: (dayKey: string, patch: Partial<Pick<PlanDay, "date" | "title">>) =>
      editor.change(
        (now) => changeDay(now, dayKey, patch),
        `${dayKey}:${Object.keys(patch).join()}`
      ),
    changeStop: (stopId: string, patch: StopPatch) =>
      editor.change(
        (now) => changeStop(now, stopId, patch),
        `${stopId}:${Object.keys(patch).join()}`
      ),
    copyStop: (stopId: string, dayKey: string) => {
      editor.change((now) => copyStop(now, stopId, dayKey).plan);
      toast.success(`${nameOf(stopId)} is copied to ${titleOf(dayKey)}.`);
    },
    endTyping: editor.endTyping,
    goTo,
    /**
     * By hand to a place among the day's stops, or to another day where its time puts it. `follow`
     * opens that day with an open stop: the board shows both days, the day list only one.
     */
    moveStop: (stopId: string, dayKey: string, index?: number, follow = false) => {
      const from = findStop(plan(), stopId)?.day.key;
      editor.change((now) => moveStop(now, stopId, dayKey, index));
      if (stopId === place.stopId) {
        // Where a hand put it, it stays.
        setPlace({
          ...place,
          dayKey: follow ? dayKey : place.dayKey,
          timeWas: findStop(plan(), stopId)?.stop.time ?? null,
        });
      }
      if (index === undefined && from !== dayKey) {
        toast.success(`${nameOf(stopId)} is moved to ${titleOf(dayKey)}.`);
      }
    },
    removeDay: (dayKey: string) => {
      const at = plan().days.findIndex(({ key }) => key === dayKey);
      editor.change((now) => removeDay(now, dayKey));
      const { days } = plan();
      goTo((days[at] ?? days[at - 1])?.key ?? null);
    },
    removeStop: (stopId: string) => {
      const dayKey = findStop(plan(), stopId)?.day.key ?? null;
      editor.change((now) => removeStop(now, stopId));
      goTo(dayKey);
    },
    /** The day as it will be once the open stop is left. */
    settled: (day: PlanDay): PlanDay => {
      const { stopId, timeWas } = place;
      const open = day.stops.find(({ id }) => id === stopId);
      return open && open.time !== timeWas
        ? settleStop({ days: [day], title: "" }, open.id).days[0]
        : day;
    },
    sortDay: (dayKey: string) => editor.change((now) => sortDay(now, dayKey)),
  };
}

export type PlanHands = ReturnType<typeof usePlanHands>;
