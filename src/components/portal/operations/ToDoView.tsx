"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/application-button";
import { buttonVariants } from "@/components/ui/application-button-variants";
import { dayRange, tripKey, tripName, tripPeople } from "@/lib/portal/tripNeeds";
import {
  headline,
  stepsHeading,
  type ToDoLine,
  type TripToDo,
  tripLine,
} from "@/lib/portal/tripToDo";
import { useNothingToShow } from "./OperationsFrame";
import { chosenTripIn, tripHref } from "./operationsAddress";
import { useOperations } from "./operationsContext";
import { TripMark } from "./TripMark";

/** One trip on the left: its name, when it leaves and how much there is to sort out by when. */
function TripRow({ isShown, toDo }: { isShown: boolean; toDo: TripToDo }) {
  const { chooseTrip } = useOperations();
  const { leaves, state } = tripLine(toDo);
  return (
    <li>
      <button
        aria-current={isShown || undefined}
        className="ops-todo-row"
        data-trip={tripKey(toDo.trip)}
        onClick={() => chooseTrip(tripKey(toDo.trip))}
        type="button"
      >
        <span className="min-w-0">
          <span className="ops-todo-text">{tripName(toDo.trip)}</span>
          <span className="ops-small">
            {leaves},{" "}
            <span className={toDo.today.length > 0 && !toDo.firstDay ? "ops-todo-now" : undefined}>
              {state}
            </span>
          </span>
        </span>
      </button>
    </li>
  );
}

function Step({ isFirst = false, line }: { isFirst?: boolean; line: ToDoLine }) {
  const { open } = useOperations();
  return (
    <li>
      <div className="min-w-0 flex-1">
        <h4 className="ops-todo-title">{line.title}</h4>
        <p className="ops-todo-why">{line.day ? `${line.day}. ${line.why}` : line.why}</p>
      </div>
      <Button
        className="ops-todo-go"
        onClick={() => open(line.thing)}
        type="button"
        variant={isFirst ? "primary" : "outline"}
      >
        {line.button}
      </Button>
    </li>
  );
}

function TripSteps({ toDo }: { toDo: TripToDo }) {
  const { later, today, trip } = toDo;
  return (
    <>
      <header className="ops-head">
        <div>
          <h2 className="ops-todo-name">{tripName(trip)}</h2>
          <p>
            {[dayRange(trip.startDate, trip.endDate), tripPeople(trip)].filter(Boolean).join(", ")}
          </p>
        </div>
        <Link
          className={`${buttonVariants({ variant: "outline" })} ops-todo-go`}
          href={tripHref(trip)}
          prefetch={false}
        >
          Open the trip
        </Link>
      </header>
      {today.length > 0 ? (
        <section>
          <h3 className="ops-todo-part">{stepsHeading(toDo)}</h3>
          <ol className="ops-todo-steps ops-todo-order">
            {today.map((line, index) => (
              <Step isFirst={index === 0} key={line.key} line={line} />
            ))}
          </ol>
        </section>
      ) : (
        <p className="ops-ready">
          <TripMark mark={trip.counting ? "move" : "done"} />
          <span>
            {trip.counting ? "Still counting the people." : "Nothing needs you here today."}
          </span>
        </p>
      )}
      {later.length > 0 ? (
        <section>
          <h3 className="ops-todo-part">This can wait</h3>
          <ul className="ops-todo-steps">
            {later.map((line) => (
              <Step key={line.key} line={line} />
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

/**
 * The trip on show: the one somebody chose, or the one whose panel a link opened, or the first. Only a
 * chosen one takes the place of the list on a phone.
 */
function useChosenTrip() {
  const { thing, toDo } = useOperations();
  const asked = chosenTripIn(useSearchParams());
  const [kept, setKept] = useState("");
  const next = asked ? "" : (thing?.trip ?? kept);
  if (next !== kept) {
    setKept(next);
  }
  const chosen = toDo.find(({ trip }) => tripKey(trip) === (asked || next));
  return { chosen, forget: () => setKept(""), key: asked || next, shown: chosen ?? toDo[0] };
}

/**
 * The keyboard goes with what is on screen: to the steps where they take the place of the list, and on
 * the way back to the trip that was open, or to the heading when it is not in the list any more.
 */
function useFocusWithTrip(key: string) {
  const stepsRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const before = useRef(key);
  useEffect(() => {
    const left = before.current;
    before.current = key;
    const { activeElement } = document;
    if (key) {
      // On a phone the list goes, and with it the button that was pressed.
      if (activeElement?.matches(".ops-todo-row") && activeElement.getClientRects().length === 0) {
        stepsRef.current?.focus();
      }
    } else if (left) {
      const rows = document.querySelectorAll<HTMLElement>(".ops-todo-row");
      const row = [...rows].find(({ dataset }) => dataset.trip === left);
      (row ?? headingRef.current)?.focus();
    }
  }, [key]);
  return { headingRef, stepsRef };
}

/** What to do first: the trips on the left, and the steps of one of them in order on the right. */
export function ToDoView() {
  const { chooseTrip, reader, toDo } = useOperations();
  const nothing = useNothingToShow();
  const { chosen, forget, key, shown } = useChosenTrip();
  const { headingRef, stepsRef } = useFocusWithTrip(key);
  if (nothing) {
    return nothing;
  }
  return (
    <div className="ops-duo" data-chosen={chosen ? true : undefined}>
      <section aria-label="Trips" className="ops-todo-list">
        <h1 className="ops-list-title" ref={headingRef} tabIndex={-1}>
          {headline(toDo, reader)}
        </h1>
        <ul>
          {toDo.map((one) => (
            <TripRow isShown={one === shown} key={tripKey(one.trip)} toDo={one} />
          ))}
        </ul>
      </section>
      <section
        aria-label={shown ? `What to do for ${tripName(shown.trip)}` : "What to do"}
        className="ops-todo-trip"
        ref={stepsRef}
        tabIndex={-1}
      >
        <Button
          className="ops-back"
          onClick={() => {
            forget();
            chooseTrip(null);
          }}
          type="button"
        >
          <ArrowLeft aria-hidden="true" size={16} />
          Back to the trips
        </Button>
        {shown ? (
          <TripSteps toDo={shown} />
        ) : (
          <div className="ops-calm">
            <TripMark mark="done" />
            <h2>Nothing needs you</h2>
            <p>New work shows up here automatically.</p>
          </div>
        )}
      </section>
    </div>
  );
}
