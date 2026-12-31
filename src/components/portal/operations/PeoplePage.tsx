"use client";

import { api } from "@convex/_generated/api";
import { usePaginatedQuery } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { type Departure, plural } from "@/lib/portal/tripNeeds";
import { useRowsDuringSearch } from "../workspace/useRowsDuringSearch";
import { useNothingToShow } from "./OperationsFrame";
import { viewHref } from "./operationsAddress";
import { useOperations } from "./operationsContext";
import { PeopleTable } from "./people/PeopleTable";
import { changePeopleView, tripOfPerson } from "./people/peopleState";
import { shownPeopleOf } from "./people/shownPeople";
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

type Figure = ReturnType<typeof shownPeopleOf>;

/**
 * Everybody on a trip that has not ended, or everybody a figure of the home page counts, a part at a time until the last one is here: a filter, a
 * search and "Choose all" have to be right for everybody.
 */
function useEverybody(figure: Figure) {
  const { trips } = useOperations();
  const jobCardIds = tripIdsOf(trips ?? []);
  const ofTrips = jobCardIds.length > 0 ? { jobCardIds } : "skip";
  const { loadMore, results, status } = usePaginatedQuery(
    api.crm.travellers.listPage,
    figure?.args ?? ofTrips,
    { initialNumItems: AT_ONCE }
  );
  useEffect(() => {
    if (status === "CanLoadMore") {
      loadMore(AT_ONCE);
    }
  }, [loadMore, status]);
  const isRead = status === "Exhausted";
  // A new trip starts the list again. Until it is whole, the people of before stay.
  const request = figure ? JSON.stringify(figure.args) : jobCardIds.join();
  const shown = useRowsDuringSearch({
    request,
    rows: isRead ? results : undefined,
    scope: TABLE,
  });
  const byPlace = new Map<string, Departure>();
  for (const trip of trips ?? []) {
    byPlace.set(`${trip.jobCardId}${trip.travelBatchId ?? ""}`, trip);
  }
  // Two visa records of one person are one line.
  const people = new Map((shown.rows ?? results).map((person) => [person.id, person]));
  const lines = [...people.values()].flatMap((person) => {
    const trip = byPlace.get(`${person.jobCardId}${person.travelBatchId}`);
    // A figure also counts people whose trip is over, and somebody left without a group.
    const shownTrip = figure ? (trip ?? tripOfPerson(person)) : trip;
    return shownTrip ? [{ person, trip: shownTrip }] : [];
  });
  return { counted: (shown.rows ?? results).length, isWhole: isRead, lines };
}

function EverybodyHead({ isWhole, lines }: ReturnType<typeof useEverybody>) {
  const { more, trips } = useOperations();
  // The saved numbers of the trips are here at once, long before the last person is.
  const saved = (trips ?? []).reduce((sum, { travellers }) => sum + travellers, 0);
  const off = isWhole ? lines.filter(({ person }) => !isGoing(person)).length : 0;
  // A trip that is still being counted is missing there, so then only the whole list knows.
  const isCounting = (trips ?? []).some(({ counting }) => counting);
  const total = isCounting ? lines.length - off : saved;
  return (
    <p>
      {isCounting && !isWhole
        ? "Still counting the people"
        : `${more ? "More than " : ""}${plural(total, "person", "people")}`}{" "}
      on trips that have not ended, soonest trip first.
      {off > 0 ? ` ${plural(off, "more is", "more are")} not travelling.` : ""}
    </p>
  );
}

/** Whom the list holds after a press on a figure of the home page, and the way to everybody. */
function FigureHead({
  counted,
  figure,
  isWhole,
  lines,
}: ReturnType<typeof useEverybody> & { figure: NonNullable<Figure> }) {
  const people = plural(lines.length, "person", "people");
  // Somebody can have two visas that wait, and the home page counts both.
  const number = counted > lines.length ? `${counted} of ${people}` : people;
  return (
    <p>
      {figure.label}: {isWhole ? number : "counting"}, as the home page counts them
      {figure.dates ? `, added ${figure.dates}` : ""}. Trips that are over are in it.{" "}
      <Link className="ops-link" href={viewHref("people")} prefetch={false}>
        Show everybody
      </Link>
    </p>
  );
}

export function PeoplePage() {
  const figure = shownPeopleOf(new URLSearchParams(useSearchParams()));
  const nothing = useNothingToShow();
  const everybody = useEverybody(figure);
  useEffect(() => () => changePeopleView(TABLE, { chosen: new Set() }), []);
  if (nothing && !figure) {
    return nothing;
  }
  return (
    <div className="ops-page ops-page-wide">
      <header className="ops-head">
        <div>
          <h1>People</h1>
          {figure ? (
            <FigureHead figure={figure} {...everybody} />
          ) : (
            <EverybodyHead {...everybody} />
          )}
        </div>
      </header>
      <PeopleTable
        isWhole={everybody.isWhole}
        lines={everybody.lines}
        showsParts
        tableKey={TABLE}
      />
    </div>
  );
}
