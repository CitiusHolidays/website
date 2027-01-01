import { api } from "@convex/_generated/api";
import { usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect } from "react";
import type { Departure } from "@/lib/portal/tripNeeds";
import { useOperations } from "./operationsContext";

/** Every group of one trip, also of one that has ended. Null: not there, or not for this person. */
export function useTripGroups(jobCardId: string): readonly Departure[] | null | undefined {
  const { today } = useOperations();
  return useQuery(api.crm.tripSteps.getTrip, jobCardId ? { jobCardId, today } : "skip");
}

/** The group a panel's address names: from the list already here, or read by itself. */
export function useTripOf(key: string): Departure | null | undefined {
  const { trips } = useOperations();
  const [jobCardId = "", travelBatchId = ""] = key.split("~");
  const is = (trip: Departure) =>
    trip.jobCardId === jobCardId && (trip.travelBatchId ?? "") === travelBatchId;
  const known = trips?.find(is);
  const groups = useTripGroups(known ? "" : jobCardId);
  if (known) {
    return known;
  }
  return groups ? (groups.find(is) ?? groups[0] ?? null) : groups;
}

export type Person = FunctionReturnType<typeof api.crm.travellers.listPage>["page"][number];
const PEOPLE_AT_ONCE = 100;

export const isGoing = (person: Pick<Person, "cancellation" | "lastMinuteDrop">) =>
  !(person.cancellation || person.lastMinuteDrop);

/** Somebody without a group is with the others who have none. */
export const isInGroup = (
  { travelBatchId }: Pick<Person, "travelBatchId">,
  group: Pick<Departure, "travelBatchId">
) => (travelBatchId || null) === (group.travelBatchId ?? null);

/** Everybody on one trip, or in one group of it. They arrive a hundred at a time. */
export function useTripPeople(jobCardId: string, travelBatchId?: string | null) {
  const { loadMore, results, status } = usePaginatedQuery(
    api.crm.travellers.listPage,
    jobCardId ? { jobCardId } : "skip",
    { initialNumItems: PEOPLE_AT_ONCE }
  );
  useEffect(() => {
    if (status === "CanLoadMore") {
      loadMore(PEOPLE_AT_ONCE);
    }
  }, [loadMore, status]);
  const people =
    travelBatchId === undefined
      ? results
      : results.filter((person) => (person.travelBatchId || null) === travelBatchId);
  return { isComplete: status === "Exhausted", people };
}
