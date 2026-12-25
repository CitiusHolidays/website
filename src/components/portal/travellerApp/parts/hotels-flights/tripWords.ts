import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { formatDisplayDate } from "@/lib/formatDate";
import { jobPnrsHref, travellerTicketsHref } from "@/lib/portal/ticketingHrefs";
import type { Hotel } from "./hotelFields";

/** Stays and flights in words: as this page says them, and as the app does. */

export type TripFlights = FunctionReturnType<typeof api.crm.travellerAppParts.flights>;
export type Flight = TripFlights["flights"][number];
type Leg = Flight["legs"][number];

const DAY_MS = 86_400_000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const inUtc = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
const DAY = inUtc({ day: "numeric" });
const DAY_AND_MONTH = inUtc({ day: "numeric", month: "short" });
const MONTH = inUtc({ month: "short", year: "numeric" });
const WEEKDAY = inUtc({ weekday: "short" });

const dayOf = (date: string | null) => (date && ISO_DATE.test(date) ? new Date(date) : null);
const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en-IN")} ${count === 1 ? one : many}`;
const travellers = (count: number) => plural(count, "traveller");

function nights({ checkInDate, checkOutDate }: Hotel) {
  const [from, to] = [dayOf(checkInDate), dayOf(checkOutDate)];
  const count = from && to ? Math.round((to.getTime() - from.getTime()) / DAY_MS) : 0;
  return count > 0 ? plural(count, "night") : "";
}

/** "14/01/2027 to 18/01/2027" */
function stayDates({ checkInDate, checkOutDate }: Hotel) {
  if (checkInDate && checkOutDate) {
    return `${formatDisplayDate(checkInDate)} to ${formatDisplayDate(checkOutDate)}`;
  }
  if (checkInDate) {
    return `from ${formatDisplayDate(checkInDate)}`;
  }
  return checkOutDate ? `until ${formatDisplayDate(checkOutDate)}` : "no dates yet";
}

/** "Srinagar, 14/01/2027 to 18/01/2027, 4 nights" */
export function stayLine(hotel: Hotel) {
  const line = [hotel.city, stayDates(hotel), nights(hotel)].filter(Boolean).join(", ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** "14 to 18 Jan", "30 Jan to 2 Feb": the app's short form. */
function appDates({ checkInDate, checkOutDate }: Hotel) {
  const [from, to] = [dayOf(checkInDate), dayOf(checkOutDate)];
  if (from && to) {
    const start = MONTH.format(from) === MONTH.format(to) ? DAY : DAY_AND_MONTH;
    return `${start.format(from)} to ${DAY_AND_MONTH.format(to)}`;
  }
  return from ? `From ${DAY_AND_MONTH.format(from)}` : "";
}

/** "Srinagar · 14 to 18 Jan, 4 nights" */
export const appStayLine = (hotel: Hotel) =>
  [hotel.city, [appDates(hotel), nights(hotel)].filter(Boolean).join(", ")]
    .filter(Boolean)
    .join(" · ");

/** "Mumbai to Srinagar", or the route as the sheet has it. */
export const legRoute = ({ from, to }: Leg, route: string) =>
  from && to ? `${from} to ${to}` : route;

/** "14/01/2027, 08:15 to 11:05" */
export function legTimes({ arriveTime, date, dateLabel, departTime }: Leg) {
  const times =
    departTime && arriveTime
      ? `${departTime} to ${arriveTime}`
      : departTime || (arriveTime ? `lands ${arriveTime}` : "");
  return [date ? formatDisplayDate(date) : (dateLabel ?? "No date yet"), times]
    .filter(Boolean)
    .join(", ");
}

/** "Thu, 14 Jan · lands 11:05" */
export function appLegLine({ arriveTime, date, dateLabel }: Leg) {
  const day = dayOf(date);
  return [
    day ? `${WEEKDAY.format(day)}, ${DAY_AND_MONTH.format(day)}` : dateLabel,
    arriveTime ? `lands ${arriveTime}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

const dayFlown = ({ id, legs: [leg] }: Flight) => leg?.date ?? leg?.dateLabel ?? id;

/**
 * The flights on the phone of one traveller, of `groupId` where the trip has groups. Travellers of
 * one group can have different flights on a day, or two that connect; this is one for each day.
 */
export function phoneFlights(flights: readonly Flight[], groupId: string | undefined) {
  if (flights.some(({ seenBy }) => seenBy === null)) {
    return {
      caption: "Flights are left out: this trip is too large to say whose is whose.",
      shown: [],
    };
  }
  const seen = flights.filter(({ seenIn }) => seenIn.some((id) => !groupId || id === groupId));
  const ofDay = new Map<string, Flight>();
  for (const flight of seen) {
    const other = ofDay.get(dayFlown(flight));
    if (!other || (flight.seenBy ?? 0) > (other.seenBy ?? 0)) {
      ofDay.set(dayFlown(flight), flight);
    }
  }
  return {
    caption:
      ofDay.size < seen.length
        ? "Some days have more than one flight. Each traveller sees their own; this phone shows one a day."
        : null,
    shown: [...ofDay.values()],
  };
}

const NEEDS_NEW_TICKET = "If they still fly, they need a new ticket.";

export interface HiddenWords {
  /** When others miss the flight for `text`: those whose ticket was cancelled or seat released. */
  cancelled: string | null;
  href: string;
  link: string;
  text: string;
  title: string;
}

/** Why some travellers do not see a flight, and what staff do first. */
export function hiddenWords(flight: Flight, jobCardId: string): HiddenWords | null {
  const { cancelled: gone, hiddenBy, isFor, seenBy } = flight;
  if (!hiddenBy || seenBy === null || isFor === null) {
    return null;
  }
  const who = seenBy === 0 ? "Travellers" : travellers(isFor - seenBy);
  const title = `${who} can't see this flight${seenBy === 0 ? " yet" : ""}.`;
  const cancelled =
    gone && hiddenBy !== "cancelled"
      ? `${gone.toLocaleString("en-IN")} of them instead had a ticket cancelled or seat released. ${NEEDS_NEW_TICKET}`
      : null;
  if (hiddenBy === "bookings") {
    return {
      cancelled,
      href: travellerTicketsHref(jobCardId),
      link: "Open tickets",
      text: "A seat or ticket also puts them on another flight that day, and the two don't connect.",
      title,
    };
  }
  if (hiddenBy === "cancelled") {
    return {
      cancelled,
      href: travellerTicketsHref(jobCardId),
      link: "Open tickets",
      text: `Their ticket was cancelled or their seat released. ${NEEDS_NEW_TICKET}`,
      title,
    };
  }
  return {
    cancelled,
    href: jobPnrsHref(jobCardId),
    link: "Open PNRs",
    text: {
      newBooking: "Their new booking has no flight yet. Choose the flight on their PNR.",
      sameDay: "Another flight leaves the same day. Choose each traveller's flight on their PNR.",
      seats: "It has seats for others, not for them. Choose this flight on their PNR.",
    }[hiddenBy],
    title,
  };
}
