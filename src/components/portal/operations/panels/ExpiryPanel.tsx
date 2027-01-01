"use client";

import { Button } from "@/components/ui/application-button";
import {
  endingWords,
  passportDatePeople,
  personName,
  plural,
  tripThing,
} from "@/lib/portal/tripNeeds";
import { useOperations } from "../operationsContext";
import { PanelBody, type TripPanelProps } from "./panelParts";

/** The people of one line of To do: whose passport dates look wrong, or whose passport ends. */
export function ExpiryPanel({ id, trip }: TripPanelProps) {
  const { open } = useOperations();
  const { ending, endingCount, wrong } = passportDatePeople(trip);
  const isWrong = id === "wrong";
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
          ? "Open each person, look at the passport and correct the date. Nothing was changed."
          : "Where it has ended, ask for a new passport. For the others, ask the visa desk if they can travel."
      }
    >
      <ul aria-label="People" className="ops-names">
        {people.map((person) => (
          <li key={person.id}>
            <Button
              className="ops-name"
              onClick={() => open(tripThing("person", trip, person.id))}
              type="button"
            >
              {personName(person.fullName)}
            </Button>
            {isWrong ? null : (
              <span className="ops-small">
                {person.state === "ended" ? "Has ended" : "Ending soon"}
              </span>
            )}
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
