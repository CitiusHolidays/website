"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import { useUnsavedChangesGuard } from "@/components/portal/PortalUnsavedChanges";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { useOffline } from "../../useOffline";
import { createPlanDesk } from "./planDesk";

const later = (run: () => void, ms: number) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

/** The plans of one trip: what the server has, and what is being written here. */
export function usePlanDesk(jobCardId: string) {
  const data = useTrackedQuery(api.crm.dayPlans.editor, { jobCardId });
  const saveDraft = useMutation(api.crm.dayPlans.saveDraft);
  const [desk] = useState(() =>
    createPlanDesk({
      later,
      now: Date.now,
      save: (travelBatchId, written) =>
        saveDraft({ ...written, jobCardId, travelBatchId: travelBatchId ?? undefined }),
    })
  );
  const states = useSyncExternalStore(desk.subscribe, desk.getDesk, desk.getDesk);
  const plans = data?.plans;
  useEffect(() => {
    if (plans) {
      desk.serverSent(plans);
    }
  }, [desk, plans]);

  const offline = useOffline();
  const waiting = Object.values(states ?? {}).filter((state) => state.unsaved);
  const unsaved = waiting.length > 0;
  // A save on its way or waiting for a pause goes by itself. Only work that is stuck asks first,
  // in any plan of the trip: the one on screen may be another.
  const stuck = waiting.some(({ problem, theirs }) => offline || problem || theirs);
  useUnsavedChangesGuard({ close: desk.discard, unsaved: stuck });
  const holdPage = useEffectEvent((event: BeforeUnloadEvent) => {
    if (unsaved) {
      desk.flush();
      event.preventDefault();
    }
  });
  useEffect(() => {
    const flushWhenHidden = () => {
      if (document.visibilityState === "hidden") {
        desk.flush();
      }
    };
    const hold = (event: BeforeUnloadEvent) => holdPage(event);
    window.addEventListener("beforeunload", hold);
    document.addEventListener("visibilitychange", flushWhenHidden);
    return () => {
      window.removeEventListener("beforeunload", hold);
      document.removeEventListener("visibilitychange", flushWhenHidden);
      // The part closed: what still waited for a pause in typing goes now.
      desk.flush();
    };
  }, [desk]);

  return { data, desk, offline, states };
}
