"use client";

import { Button } from "@/components/ui/application-button";
import { personName, tripSteps, tripThing } from "@/lib/portal/tripNeeds";
import { GhostRows } from "../GhostRows";
import { useOperations } from "../operationsContext";
import { isGoing, useTripPeople } from "../useTrip";
import { PanelBody, type TripPanelProps, useShownPart } from "./panelParts";

/** Who has no ticket yet. Ticketing issues them; this only says for whom to ask. */
export function TicketsPanel({ trip }: TripPanelProps) {
  const { open, reader } = useOperations();
  const { isComplete, people } = useTripPeople(trip.jobCardId, trip.travelBatchId);
  const step = tripSteps(trip, reader).find(({ kind }) => kind === "tickets");
  const without = people.filter((person) => isGoing(person) && person.ticketStatus !== "Issued");
  const { more, part } = useShownPart(isComplete ? without : []);
  return (
    <PanelBody
      title={step?.text ?? "Tickets"}
      why={
        step?.mark === "done"
          ? ""
          : "Ticketing issues the tickets. Ask them about the people below. Each name goes once the ticket is issued."
      }
    >
      <ul className="ops-names">
        {part.map((person) => (
          <li key={person.id}>
            <Button
              className="ops-name"
              onClick={() => open(tripThing("person", trip, person.id))}
              type="button"
            >
              {personName(person.fullName)}
            </Button>
            <span className="ops-small">{person.ticketStatus}</span>
          </li>
        ))}
      </ul>
      {more}
      {isComplete ? null : <GhostRows />}
    </PanelBody>
  );
}
