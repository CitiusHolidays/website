"use client";

import { fullDay, personName, type TripReader } from "@/lib/portal/tripNeeds";
import { useOperations } from "../operationsContext";
import { callWord, recorded, visaWord } from "../people/peopleWords";
import type { Person } from "../useTrip";
import { PanelBody, PanelMessage, type TripPanelProps } from "./panelParts";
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

/** Who answers for a child, and for whom an adult does. Nothing for everybody else. */
function guardianFacts({ guardianOf, guardianSheetReferences, guardians, isMinor }: Person) {
  const names = (people: readonly { fullName: string }[]) =>
    people.map(({ fullName }) => personName(fullName)).join(", ");
  if (isMinor) {
    const known = names(guardians) || guardianSheetReferences.join(", ");
    return [["Guardian", known || "Nobody yet"] as const];
  }
  return guardianOf.length > 0 ? [["Guardian of", names(guardianOf)] as const] : [];
}

type VisaRecord = ReturnType<typeof useVisaRecord>;

/** The lines of a person for somebody who may only look. No passport words. */
export function lookFacts(
  person: Person,
  visa: VisaRecord,
  { seesRooming }: Pick<TripReader, "seesRooming">
): (readonly [string, string])[] {
  return [
    [
      "Visa",
      person.visaRequired
        ? visaWord(person.visaStatus)
        : recorded(person, "visaRequired", "Not needed"),
    ],
    ...(visa
      ? [
          [
            "Visa appointment",
            visa.appointmentDate ? fullDay(visa.appointmentDate) : "No date yet",
          ] as const,
        ]
      : []),
    ...(visa?.notes ? [["Visa notes", visa.notes] as const] : []),
    ["Ticket", person.ticketStatus],
    ["Welcome call", callWord(person.callingStatus)],
    [
      "Kind of room",
      person.notRecordedFields.includes("roomType")
        ? `${person.roomType}, not confirmed`
        : person.roomType,
    ],
    ["Food", recorded(person, "foodPreference", person.foodPreference)],
    ["Leaves from", person.travelHub],
    ["Sex", person.gender],
    ...guardianFacts(person),
    ["Phone", person.contactNo],
    ["Email", person.email],
    ...(seesRooming ? [["Special requests", person.specialRequests] as const] : []),
  ];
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
