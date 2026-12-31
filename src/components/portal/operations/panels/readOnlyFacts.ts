import { fullDay, personName, type TripReader } from "@/lib/portal/tripNeeds";
import type { Profile } from "../../travel/externalTourManagers/profileTypes";
import { callWord, recorded, visaWord } from "../people/peopleWords";
import type { Manager } from "../useManagers";
import type { Person } from "../useTrip";
import type { useVisaRecord } from "./usePerson";

/** What the read-only panels say of a person and of a tour manager, by the reader's rights. */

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

/** Staff are colleagues: their phone and email are for whoever may choose them for a trip. */
export const staffManagerFacts = (
  { base, email, phone }: Pick<Manager, "base" | "email" | "phone">,
  { canChooseTourManager }: Pick<TripReader, "canChooseTourManager">
): (readonly [string, string])[] => [
  ["Based in", base],
  ...(canChooseTourManager
    ? ([
        ["Phone", phone],
        ["Email", email],
      ] as const)
    : []),
];
type Contact = Pick<Profile, "destinations" | "email" | "phone">;
/** Outside people are reached by whoever sees them. */
export const outsideManagerFacts = (
  profile: Contact | null | undefined
): (readonly [string, string])[] => [
  ["Knows", profile?.destinations.join(", ") ?? ""],
  ["Phone", profile?.phone ?? ""],
  ["Email", profile?.email ?? ""],
];
