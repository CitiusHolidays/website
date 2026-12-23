"use client";

import { api } from "@convex/_generated/api";
import { useEffect, useState } from "react";
import { useTrackedPaginatedQuery } from "@/lib/portal/trackedConvexSubscriptions";

const PAGE = 50;

/** The trip's tour managers whom travellers see, with their groups. Undefined while they load. */
export function useTourManagers(jobCardId: string) {
  const managers = useTrackedPaginatedQuery(
    api.crm.ops.listTourManagers,
    { jobCardId, status: "Assigned" },
    { initialNumItems: PAGE }
  );
  const ofGroups = managers.results.some(({ travelBatchId }) => travelBatchId);
  const batches = useTrackedPaginatedQuery(
    api.crm.jobCards.listTravelBatches,
    ofGroups ? { jobCardId } : "skip",
    { initialNumItems: PAGE }
  );
  // A list is read in steps over every Job Card, so a page may come back short before the end.
  useEffect(() => {
    if (managers.status === "CanLoadMore") {
      managers.loadMore(PAGE);
    }
    if (batches.status === "CanLoadMore") {
      batches.loadMore(PAGE);
    }
  }, [managers, batches]);
  const ready = managers.status === "Exhausted" && !(ofGroups && batches.status !== "Exhausted");
  const [wasReady, setWasReady] = useState(ready);
  if (ready && !wasReady) {
    setWasReady(true);
  }
  // Once shown they stay: a tour manager added meanwhile must not close the page under a form.
  if (!(ready || wasReady)) {
    return;
  }
  const codes = new Map<string, string>(
    batches.results.map(({ batchCode, id }) => [id, batchCode])
  );
  // The list has the newest first; travellers read the first assigned first.
  return [...managers.results]
    .reverse()
    .map(({ id, name, phone, reportingInstructions, travelBatchId }) => ({
      group: travelBatchId
        ? { code: codes.get(travelBatchId) ?? "One group", id: travelBatchId }
        : null,
      id,
      name,
      phone: phone.trim(),
      word: reportingInstructions.trim(),
    }));
}
