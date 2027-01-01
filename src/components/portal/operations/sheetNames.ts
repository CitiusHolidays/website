import type { PassengerExportKind } from "@/lib/portal/passengerExportContract";

/** The sheets under Sheets on a trip, by the name that stands beside each Download. */
export const SHEETS: readonly { kind: PassengerExportKind; name: string; what: string }[] = [
  { kind: "traveller", name: "Traveller list", what: "Everyone, with rooms, food and guardians" },
  { kind: "passenger", name: "Passenger list", what: "For the airline or Ticketing" },
  { kind: "passport", name: "Passport sheet", what: "Numbers and dates" },
  { kind: "visa", name: "Visa sheet", what: "What the visa agent asks for" },
  { kind: "rooming", name: "Rooming list", what: "Who sleeps where, for the hotel" },
  {
    kind: "insurance",
    name: "Insurance sheet",
    what: "Names, birth dates and passport numbers",
  },
  {
    kind: "exceptions",
    name: "Passports to put right",
    what: "Missing, not compared, ended or ending soon",
  },
];
