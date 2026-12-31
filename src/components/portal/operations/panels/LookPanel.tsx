"use client";

import { personName } from "@/lib/portal/tripNeeds";
import { useOperations } from "../operationsContext";
import { PanelBody, PanelMessage, type TripPanelProps } from "./panelParts";
import { lookFacts } from "./readOnlyFacts";
import { usePerson, useVisaRecord } from "./usePerson";

export function Facts({ facts }: { facts: readonly (readonly [string, string])[] }) {
  return (
    <dl className="ops-facts">
      {facts.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value || "Not recorded"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A person as plain lines, for somebody who may look and not change. */
export function LookPanel({ id }: TripPanelProps) {
  const { reader } = useOperations();
  const person = usePerson(id);
  const visa = useVisaRecord(id);
  if (!person) {
    return (
      <PanelMessage busy={person === undefined}>
        {person === undefined ? "Opening…" : "This person is not on the trip any more."}
      </PanelMessage>
    );
  }
  return (
    <PanelBody
      title={personName(person.fullName)}
      why="You can look, but only Operations can change this."
    >
      <Facts facts={lookFacts(person, visa, reader)} />
    </PanelBody>
  );
}
