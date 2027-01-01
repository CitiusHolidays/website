"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { Button } from "@/components/ui/application-button";
import {
  type Departure,
  datesThing,
  endingWhy,
  endingWords,
  passportDatePeople,
  passportEndWord,
  personName,
  plural,
  tripThing,
} from "@/lib/portal/tripNeeds";
import { useOperations } from "../operationsContext";
import { PassportDates } from "./PassportDatesPanel";
import { PanelBody, PanelMessage, type TripPanelProps } from "./panelParts";

/**
 * The list of people, or behind a name the passport of one of them: `wrong.<person>` has the two dates, and
 * `new.<person>` the number and the dates of their new passport.
 */
export function ExpiryPanel({ id, trip }: TripPanelProps) {
  const [name, personId] = id.split(".");
  if (personId && name === "new") {
    return <PassportDates isNew personId={personId} trip={trip} />;
  }
  return personId && name === "wrong" ? (
    <WrongDates personId={personId} trip={trip} />
  ) : (
    <PeopleOfList isWrong={name === "wrong"} trip={trip} />
  );
}

/**
 * The two dates of somebody whose dates look wrong. An old link to somebody else's leads to the person.
 * Who was wrong when this opened stays here, so that the words after a save are read.
 */
function WrongDates({ personId, trip }: { personId: string; trip: Departure }) {
  const { finish } = useOperations();
  const [isWrong] = useState(() =>
    passportDatePeople(trip).wrong.some(({ id }) => id === personId)
  );
  const leadOn = useEffectEvent(() => finish({ next: tripThing("person", trip, personId) }));
  useEffect(() => {
    if (!isWrong) {
      leadOn();
    }
  }, [isWrong]);
  return isWrong ? (
    <PassportDates personId={personId} trip={trip} />
  ) : (
    <PanelMessage busy>Opening…</PanelMessage>
  );
}

/** The people of one line of To do: whose passport dates look wrong, or whose passport ends. */
function PeopleOfList({ isWrong, trip }: { isWrong: boolean; trip: Departure }) {
  const { open } = useOperations();
  const { ending, endingCount, wrong } = passportDatePeople(trip);
  const people = isWrong ? wrong : ending;
  const hidden = isWrong ? 0 : endingCount - ending.length;
  if (people.length === 0) {
    return (
      <PanelBody
        title={isWrong ? "No passport dates look wrong" : "No passports are ending soon"}
        why="Nothing is left to do here."
      />
    );
  }
  return (
    <PanelBody
      title={
        isWrong
          ? `${plural(wrong.length, "passport date")} ${wrong.length === 1 ? "looks" : "look"} wrong`
          : endingWords(ending, endingCount)
      }
      why={
        isWrong
          ? "Take each passport in hand and type its two dates. Nothing was changed."
          : endingWhy(ending, endingCount)
      }
    >
      <ul aria-label="People" className="ops-names">
        {people.map((person) => (
          <li key={person.id}>
            <Button
              className="ops-name"
              onClick={() =>
                open(isWrong ? datesThing(trip, person.id) : tripThing("person", trip, person.id))
              }
              type="button"
            >
              {personName(person.fullName)}
            </Button>
            {isWrong ? null : <span className="ops-small">{passportEndWord(person.state)}</span>}
          </li>
        ))}
      </ul>
      {hidden > 0 ? (
        <p className="ops-why mt-4">
          {plural(hidden, "more person", "more people")} with a later date. They show up here as
          these are done, and all of them are among the people of the trip.
        </p>
      ) : null}
    </PanelBody>
  );
}
