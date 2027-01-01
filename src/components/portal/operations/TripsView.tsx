"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/application-button";
import {
  addDays,
  type Departure,
  dueWords,
  hasEnded,
  inDays,
  shortDay,
  tripCount,
  tripHead,
  tripKey,
  tripName,
  tripPeople,
  weekDay,
} from "@/lib/portal/tripNeeds";
import { useHeadline, useNothingToShow, useTripCount } from "./OperationsFrame";
import { tripHref } from "./operationsAddress";
import { useOperations } from "./operationsContext";
import { TripMark } from "./TripMark";

const ENDED_DAYS_BACK = 390;

function Need({ trip }: { trip: Departure }) {
  const { open, reader, today } = useOperations();
  const head = tripHead(trip, reader, today);
  const due = head.mark === "act" ? dueWords(head, today) : "";
  const small = [
    due && (head.late ? due : `Due ${due}`),
    head.more > 0 && `and ${head.more} more`,
  ].filter(Boolean);
  const words = (
    <>
      <TripMark mark={head.mark} />
      <span className="min-w-0">
        {head.text}
        {small.length > 0 ? <span className="ops-small">{small.join(", ")}</span> : null}
      </span>
    </>
  );
  return head.thing ? (
    <button
      className="ops-need"
      data-mark={head.mark}
      onClick={() => open(head.thing)}
      type="button"
    >
      {words}
    </button>
  ) : (
    <span className="ops-need" data-mark={head.mark}>
      {words}
    </span>
  );
}

function TripLines({ trips }: { trips: readonly Departure[] }) {
  return (
    <ul className="ops-trips">
      {trips.map((trip) => (
        <li key={tripKey(trip)}>
          <span className="ops-trip-date">
            <b>{trip.startDate ? shortDay(trip.startDate) : "No date"}</b>
            <span className="ops-small">{inDays(trip)}</span>
          </span>
          <Link className="ops-trip-who" href={tripHref(trip)} prefetch={false}>
            <b>{tripName(trip)}</b>
            <span className="ops-small">
              {[trip.destination, tripPeople(trip)].filter(Boolean).join(", ")}
            </span>
          </Link>
          <Need trip={trip} />
        </li>
      ))}
    </ul>
  );
}

function EndedTrips() {
  const { today } = useOperations();
  const answer = useQuery(api.crm.tripSteps.listTrips, {
    from: addDays(today, -ENDED_DAYS_BACK),
    to: today,
    today,
  });
  const ended = answer?.trips.filter((trip) => hasEnded(trip, today)).reverse();
  if (!ended) {
    return <p role="status">Loading the trips that have ended</p>;
  }
  return (
    <>
      <h2 className="ops-sub">
        {ended.length > 0 ? `${tripCount(ended, answer?.more)} ended` : "Ended"}
      </h2>
      {ended.length > 0 ? <TripLines trips={ended} /> : <p>No trip has ended yet.</p>}
    </>
  );
}

export function TripsView() {
  const { reader, shown, today } = useOperations();
  const nothing = useNothingToShow();
  const title = useHeadline();
  const count = useTripCount();
  const [showsEnded, setShowsEnded] = useState(false);
  if (nothing) {
    return nothing;
  }
  const needsYou = (trip: Departure) =>
    reader.canEdit && tripHead(trip, reader, today).mark === "act";
  const first = shown.filter(needsYou);
  const fine = shown.filter((trip) => !needsYou(trip));
  return (
    <div className="ops-page">
      <header className="ops-head">
        <div>
          <h1>{title}</h1>
          <p>
            {weekDay(today)}. {count}, soonest departure first.
          </p>
        </div>
      </header>
      {first.length > 0 ? <TripLines trips={first} /> : null}
      {first.length > 0 && fine.length > 0 ? (
        <h2 className="ops-sub">Nothing urgent for you</h2>
      ) : null}
      {fine.length > 0 ? <TripLines trips={fine} /> : null}
      {showsEnded ? (
        <EndedTrips />
      ) : (
        <Button className="ops-link mt-4" onClick={() => setShowsEnded(true)} type="button">
          Show trips that have ended
        </Button>
      )}
    </div>
  );
}
