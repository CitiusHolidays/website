import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { formatDisplayDate } from "@/lib/formatDate";

/** What the PNR, ticket and seat forms are told of a Job Card's flights. */
export type BookingFlights = FunctionReturnType<typeof api.crm.ticketing.listBookingFlights>;
export type BookingFlight = BookingFlights["flights"][number];
/** While the list loads there is none. */
type Loaded = BookingFlights | undefined;

const weekday = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short" });

/** "Thu 01/10/2026", or the sheet's own words when they hold no date the app can read. */
export function flightDayText(day: string | null, words: string) {
  return day ? `${weekday.format(new Date(`${day}T00:00:00Z`))} ${formatDisplayDate(day)}` : words;
}

/**
 * Every stop in order, "BOM-DPS-BOM". The itinerary's own route has only its two ends, which for a
 * flight there and back are the same place.
 */
export function flightStops({ legs, route }: Pick<BookingFlight, "legs" | "route">) {
  const [first] = legs;
  return first ? [first.origin, ...legs.map((leg) => leg.destination)].join("-") : route;
}

/** What tells one flight from another: when it leaves and its number, then its stops, airline and group. */
export function flightWords(flight: BookingFlight) {
  const [first] = flight.legs;
  const when = first
    ? [flightDayText(first.day, first.dateLabel), first.departTime].filter(Boolean).join(", ")
    : "";
  return {
    departs: [when, first?.flightNumber || flight.airline].filter(Boolean).join(" · "),
    goes: [flightStops(flight), first?.flightNumber && flight.airline, flight.name]
      .filter(Boolean)
      .join(" · "),
  };
}

export interface FlightChoice {
  disabled?: boolean;
  flight?: BookingFlight;
  label?: string;
  value: string;
}

/**
 * The flights of the chosen Job Card. A saved flight that cannot be chosen here stays selected and
 * named, so a list that is loading or partial never reads as a booking without a flight.
 */
export function flightChoices(
  booking: Loaded,
  { flightGroupId, jobCardId }: { flightGroupId?: string; jobCardId?: string }
): FlightChoice[] {
  const loading = Boolean(jobCardId) && !booking;
  const choices: FlightChoice[] = [
    { label: jobCardId ? "No flight" : "Select job card first…", value: "" },
    ...(booking?.flights ?? [])
      .filter(({ canChoose, id }) => canChoose || id === flightGroupId)
      .map((flight) => ({ disabled: !flight.canChoose, flight, value: flight.id })),
  ];
  if (flightGroupId && !choices.some(({ value }) => value === flightGroupId)) {
    const label = loading ? "Loading flight…" : "Current flight (not in this list)";
    choices.push({ disabled: true, label, value: flightGroupId });
  } else if (loading) {
    choices.push({ disabled: true, label: "Loading flights…", value: "loading" });
  }
  return choices;
}

/** One line under the flight of a PNR: what choosing it does, or why there is none to choose. */
export function flightHelp(booking: Loaded, flightGroupId?: string) {
  if (flightGroupId) {
    const count = booking?.travellerCount;
    const who = count ? `The ${count === 1 ? "traveller" : `${count} travellers`}` : "Travellers";
    return `${who} on this booking will see this flight in their app.`;
  }
  if (!booking || booking.flights.some(({ canChoose }) => canChoose)) {
    return "";
  }
  return booking.flights.length > 0
    ? "This Job Card has no flight for your group."
    : "No flights on this Job Card yet. Use Import Flights on the Flights & PNR page.";
}

/** The flight of the PNR a ticket or seat is on, broken where a half-width field would split a route. */
export function pnrFlightLine(booking: Loaded) {
  if (!booking) {
    return "Loading flight…";
  }
  const { flights, pnrFlightId } = booking;
  if (!pnrFlightId) {
    return "This PNR has no flight yet.";
  }
  const flight = flights.find(({ id }) => id === pnrFlightId);
  if (!flight) {
    return "Current flight (not in this list)";
  }
  const { departs, goes } = flightWords(flight);
  return `Flight: ${departs}\n${goes}`;
}
