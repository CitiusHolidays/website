import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { flightDayText } from "./bookingFlights";

/** The flights with bookings that a flight sheet would change, as the server lists them. */
export type BookedFlightChanges = FunctionReturnType<
  typeof api.crm.imports.listBookedFlightChanges
>;
type BookedFlightChange = BookedFlightChanges[number];
type Itinerary = BookedFlightChange["now"];
type Leg = Itinerary["legs"][number];

const NONE = "None";

/** "Thu 11/02/2027, 02:40 to 11:25 · SY 1 · BOM to DPS" */
function legWords(leg: Leg | undefined) {
  if (!leg) {
    return NONE;
  }
  const times = [leg.departTime, leg.arriveTime].filter(Boolean).join(" to ");
  return [
    [flightDayText(leg.day, leg.dateLabel), times].filter(Boolean).join(", "),
    // On a phone a number is not broken from its airline code.
    leg.flightNumber.replace(/\s+/g, "\u00a0"),
    `${leg.origin || "?"} to ${leg.destination || "?"}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

const groupWords = ({ group }: Itinerary) => (group ? `Only ${group}` : "Whole trip");

/** What differs, before and after: the group, then each leg that is not the same. */
export function changedLines({ becomes, now }: BookedFlightChange) {
  const legs = now.legs.length >= becomes.legs.length ? now.legs : becomes.legs;
  return [
    [groupWords(now), groupWords(becomes)],
    ...legs.map((_, index) => [legWords(now.legs[index]), legWords(becomes.legs[index])]),
  ].flatMap(([before, after]) => (before === after ? [] : [{ after, before }]));
}
