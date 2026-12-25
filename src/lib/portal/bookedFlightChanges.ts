import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { flightDayText } from "./bookingFlights";

/** What a flight sheet changes for travellers with a booking, as the server lists it. */
export type BookedFlightChanges = NonNullable<
  FunctionReturnType<typeof api.crm.imports.listBookedFlightChanges>
>;
type BookedFlightChange = BookedFlightChanges["flights"][number];
type Itinerary = BookedFlightChange["becomes"];
type Leg = Itinerary["legs"][number];

const NONE = "None";

/** "Thu 11/02/2027, 02:40 to 11:25 · SY 1 · BOM to DPS", with the airline where that changes. */
function legWords(leg: Leg | undefined, withAirline: boolean) {
  if (!leg) {
    return NONE;
  }
  const times = [leg.departTime, leg.arriveTime].filter(Boolean).join(" to ");
  return [
    [flightDayText(leg.date, leg.dateLabel ?? ""), times].filter(Boolean).join(", "),
    withAirline && leg.airline,
    // On a phone a number is not broken from its airline code.
    leg.flightNumber.replace(/\s+/g, "\u00a0"),
    `${leg.from ?? "?"} to ${leg.to ?? "?"}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

const groupWords = ({ group }: Itinerary) => (group ? `Only ${group}` : "Whole trip");

/** What differs, before and after: the group, then each leg that is not the same. */
export function changedLines({ becomes, now }: BookedFlightChange) {
  const before = now?.legs ?? [];
  const legs = before.length >= becomes.legs.length ? before : becomes.legs;
  const group = now ? [[groupWords(now), groupWords(becomes)]] : [];
  return [
    ...group,
    ...legs.map((_, index) => {
      const [left, right] = [before[index], becomes.legs[index]];
      const withAirline = Boolean(left && right) && left.airline !== right.airline;
      return [legWords(left, withAirline), legWords(right, withAirline)];
    }),
  ].flatMap(([was, is]) => (was === is ? [] : [{ after: is, before: was }]));
}
