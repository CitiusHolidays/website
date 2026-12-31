"use client";

import { api } from "@convex/_generated/api";
import { usePaginatedQuery } from "convex/react";
import { useEffect } from "react";
import { type Departure, plural } from "@/lib/portal/tripNeeds";
import { useRowsDuringSearch } from "../workspace/useRowsDuringSearch";
import { useNothingToShow } from "./OperationsFrame";
import { useOperations } from "./operationsContext";
import { PeopleTable } from "./people/PeopleTable";
import { changePeopleView } from "./people/peopleState";
import { isGoing } from "./useTrip";

const TABLE = "people";
const AT_ONCE = 100;

/** The trips the list goes through: soonest first, and those without anybody at the end. */
function tripIdsOf(trips: readonly Departure[]) {
  const ids = (some: readonly Departure[]) => some.map(({ jobCardId }) => jobCardId);
  return [
    ...new Set([
      ...ids(trips.filter(({ travellers }) => travellers > 0)),
      // Who does not travel is not counted, and may be the only one on a trip.
      ...ids(trips),
    ]),
  ];
}

/**
 * Everybody on a trip that has not ended, a part at a time until the last one is here: a filter, a
 * search and "Choose all" have to be right for everybody.
 */
function useEverybody() {
  const { trips } = useOperations();
  const jobCardIds = tripIdsOf(trips ?? []);
  const { loadMore, results, status } = usePaginatedQuery(
    api.crm.travellers.listPage,
    jobCardIds.length > 0 ? { jobCardIds } : "skip",
    { initialNumItems: AT_ONCE }
  );
  useEffect(() => {
    if (status === "CanLoadMore") {
      loadMore(AT_ONCE);
    }
  }, [loadMore, status]);
  const isRead = status === "Exhausted";
  // A new trip starts the list again. Until it is whole, the people of before stay.
  const request = jobCardIds.join();
  const shown = useRowsDuringSearch({
    request,
    rows: isRead ? results : undefined,
    scope: TABLE,
  });
  const byPlace = new Map<string, Departure>();
  for (const trip of trips ?? []) {
    byPlace.set(`${trip.jobCardId}${trip.travelBatchId ?? ""}`, trip);
  }
  const lines = (shown.rows ?? results).flatMap((person) => {
    const trip = byPlace.get(`${person.jobCardId}${person.travelBatchId}`);
    return trip ? [{ person, trip }] : [];
  });
  return { isWhole: isRead, lines };
}

export function PeoplePage() {
  const { more, trips } = useOperations();
  const nothing = useNothingToShow();
  const { isWhole, lines } = useEverybody();
  useEffect(() => () => changePeopleView(TABLE, { chosen: new Set() }), []);
  if (nothing) {
    return nothing;
  }
  // The saved numbers of the trips are here at once, long before the last person is.
  const saved = (trips ?? []).reduce((sum, { travellers }) => sum + travellers, 0);
  const off = isWhole ? lines.filter(({ person }) => !isGoing(person)).length : 0;
  // A trip that is still being counted is missing there, so then only the whole list knows.
  const isCounting = (trips ?? []).some(({ counting }) => counting);
  const total = isCounting ? lines.length - off : saved;
  return (
    <div className="ops-page ops-page-wide">
      <header className="ops-head">
        <div>
          <h1>People</h1>
          <p>
            {isCounting && !isWhole
              ? "Still counting the people"
              : `${more ? "More than " : ""}${plural(total, "person", "people")}`}{" "}
            on trips that have not ended, soonest trip first.
            {off > 0 ? ` ${plural(off, "more is", "more are")} not travelling.` : ""}
          </p>
        </div>
      </header>
      <PeopleTable isWhole={isWhole} lines={lines} showsParts tableKey={TABLE} />
    </div>
  );
}
