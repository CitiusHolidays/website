import { getPublicOffices } from "../../data/publicContacts";

/**
 * What an Arrival Pack holds: the facts the Account shows for one trip, and nothing else. Each is
 * picked by name, so a new field on a trip never reaches the file by itself.
 */
export interface ArrivalPack {
  dates: string;
  days: PackDay[];
  destination: string;
  flights: PackEntry[];
  /** The day plan as the office wrote it, when it is one text and not days. */
  planText: string;
  stays: PackEntry[];
  title: string;
  travellers: number | null;
}
export interface PackDay {
  /** The date as the office wrote it beside the day, or "". */
  date: string;
  day: string;
  details: string[];
  /** Known stop by stop when the days are stored; otherwise they are found in `text`. */
  stops?: PackStop[];
  text: string;
  title: string;
}
export interface PackStop {
  text: string;
  time: string | null;
}
interface PackEntry {
  day: string;
  detail: string;
  name: string;
}

interface ItineraryEntry {
  accommodation: string;
  day: string;
  desc: string;
  location: string;
  meals: string;
  title: string;
}
/** A trip booked on the site, as `bookings:getMyJourneyDetail` returns it. */
export interface BookedTrip {
  booking: { status: string; travelers: number };
  category: "cancelled" | "past" | "upcoming";
  trip: {
    endDate: string;
    itinerary: ItineraryEntry[];
    name: string;
    startDate: string;
  };
}
interface StoredDay {
  date: string | null;
  day: number;
  stops: PackStop[];
  title: string | null;
}
/** A trip confirmed by the office, as `customerConfirmedTrips:getMyConfirmedTripPackets` returns it. */
export interface ConfirmedTrip {
  confirmedPax?: number;
  destination: string;
  itinerary: { content: string; days?: StoredDay[]; title: string } | null;
  travelEndDate: string;
  travelStartDate: string;
}

/** How the Account tells a flight in a day plan. The pack and the page must agree. */
export const ITINERARY_FLIGHT = /flight|airport|arrival|departure/i;
/**
 * Where a day starts, as the installed apps read it (convex/lib/dayPlan.ts): "Day 2:", "Day 4-5 (7 Dec) -",
 * "Day 1 arrival", and "Day 1 & 2:", "Days 1 to 3:". With spaces round it a dash or a word makes a range
 * only before a mark, so that "Day 1 - 2 nights by the lake" stays one day.
 */
const DAY_HEADING =
  /^[-•*·\s]*(days?\s*\d{1,3}(?:[-–]\d{1,3}(?!\d|[:.]\d)|\s+(?:[-–&]|and|to)\s+\d{1,3}(?=\s*(?:[:.)([|–-]|$)))?)\s*(?:[([]([^)\]]*)[)\]])?\s*[:.)\-–—|]*\s*(.*)$/i;
/** A day that starts inside a line: "Day 1: Arrive. Day 2: Fort." */
const NEXT_DAY =
  /([.;!?])\s+(?=days?\s*\d{1,3}(?:\s*(?:[-–&]|and|to)\s*\d{1,3})?\s*(?:[([]|[:\-–—)]))/gi;
/** Stops with times, or several of them, are what happens that day and not its name. */
const SAYS_MORE = /^\d{1,2}[:.]\d{2}|[.!?]\s+\S/;
/** What fits under the day as its date: "14 February 2027", "9 Feb". Longer notes are details. */
const SHORT_DATE = /^(?=.*\d).{1,24}$/;
const LAST_FULL_STOP = /\.$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}/;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const LONG_DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
  year: "numeric",
});

function longDate(value: string) {
  const day = DATE_ONLY.exec(value)?.[0];
  return day ? LONG_DATE.format(new Date(`${day}T00:00:00Z`)) : "";
}

export function dateRange(start: string, end: string) {
  const [from, to] = [longDate(start), longDate(end)];
  if (!(from || to)) {
    return "Dates to follow";
  }
  return from && to && from !== to ? `${from} to ${to}` : from || to;
}

function dayFrom([, day = "", bracketed = "", rest = ""]: RegExpExecArray): PackDay {
  const note = longDate(bracketed) || bracketed.trim();
  const date = SHORT_DATE.test(note) ? note : "";
  const saysMore = SAYS_MORE.test(rest);
  return {
    date,
    day,
    details: note && !date ? [note] : [],
    text: saysMore ? rest : "",
    title: saysMore ? "" : rest.replace(LAST_FULL_STOP, ""),
  };
}

const dayFromStore = ({ date, day, stops, title }: StoredDay): PackDay => ({
  date: longDate(date ?? ""),
  day: `Day ${day}`,
  details: [],
  stops,
  text: "",
  title: title ?? "",
});

/** Splits a plan written as "Day 1: ..." into days. Any other text stays whole. */
function daysFromText(content: string): PackDay[] {
  const days: PackDay[] = [];
  for (const line of content.replace(NEXT_DAY, "$1\n").split("\n")) {
    const heading = DAY_HEADING.exec(line);
    const current = days.at(-1);
    if (heading) {
      days.push(dayFrom(heading));
    } else if (current) {
      current.text = `${current.text}\n${line}`.trim();
    } else if (line.trim()) {
      // Words before the first day would be lost, so the whole text is kept as it is.
      return [];
    }
  }
  return days;
}

/** Hotels in order, with the nights in a row at one hotel as one line. */
function staysOf(itinerary: ItineraryEntry[]) {
  const stays: (PackEntry & { firstDay: string; lastIndex: number })[] = [];
  for (const [index, { accommodation, day, location }] of itinerary.entries()) {
    const last = stays.at(-1);
    if (accommodation && last?.name === accommodation && last.lastIndex === index - 1) {
      last.day = `${last.firstDay} to ${day}`;
      last.lastIndex = index;
    } else if (accommodation) {
      stays.push({ day, detail: location, firstDay: day, lastIndex: index, name: accommodation });
    }
  }
  return stays.map(({ day, detail, name }) => ({ day, detail, name }));
}

/** The days of a trip booked on the site. */
export const daysOfBookedTrip = (itinerary: readonly ItineraryEntry[]): PackDay[] =>
  itinerary.map(({ accommodation, day, desc, location, meals, title }) => ({
    date: "",
    day,
    details: [location, accommodation, meals].filter(Boolean),
    text: desc,
    title,
  }));

/** A pack for a booked trip that is confirmed, still to come and has a day plan. */
export function packForBooking({ booking, category, trip }: BookedTrip): ArrivalPack | null {
  if (booking.status !== "confirmed" || category !== "upcoming" || trip.itinerary.length === 0) {
    return null;
  }
  return {
    dates: dateRange(trip.startDate, trip.endDate),
    days: daysOfBookedTrip(trip.itinerary),
    destination: "",
    flights: trip.itinerary
      .filter((entry) => ITINERARY_FLIGHT.test(`${entry.title} ${entry.desc}`))
      .map((entry) => ({ day: entry.day, detail: entry.location, name: entry.title })),
    planText: "",
    stays: staysOf(trip.itinerary),
    title: trip.name,
    travellers: booking.travelers,
  };
}

/** From the day after the trip's last, in India. */
export function isTripOver(
  { travelEndDate, travelStartDate }: Pick<ConfirmedTrip, "travelEndDate" | "travelStartDate">,
  now: number
) {
  return (
    (travelEndDate || travelStartDate) < new Date(now + IST_OFFSET_MS).toISOString().slice(0, 10)
  );
}

/** The published plan of a trip the office confirmed: its days, or the text when it has none. */
export function planOfConfirmedTrip({ itinerary }: Pick<ConfirmedTrip, "itinerary">) {
  const content = itinerary?.content.trim() ?? "";
  const days = itinerary?.days?.map(dayFromStore) ?? daysFromText(content);
  return { days, planText: days.length > 0 ? "" : content };
}

/** A pack for a trip the office confirmed, until its last day in India, once its plan is out. */
export function packForConfirmedTrip(trip: ConfirmedTrip, now: number): ArrivalPack | null {
  const content = trip.itinerary?.content.trim() ?? "";
  if (!content || isTripOver(trip, now)) {
    return null;
  }
  return {
    dates: dateRange(trip.travelStartDate, trip.travelEndDate),
    ...planOfConfirmedTrip(trip),
    destination: trip.destination,
    flights: [],
    stays: [],
    title: trip.itinerary?.title || trip.destination,
    travellers: trip.confirmedPax ?? null,
  };
}

const OFFICES = getPublicOffices("contact").map(({ address, city, dialPhone, displayPhone }) => ({
  address: address.contact,
  city,
  dialPhone,
  displayPhone,
}));

const NOT_IN_A_FILE_NAME = /[^a-z0-9]+/g;

export function arrivalPackFileName({ destination, title }: ArrivalPack) {
  const name = (destination || title)
    .toLowerCase()
    .replaceAll(NOT_IN_A_FILE_NAME, "-")
    .replaceAll(/^-|-$/g, "");
  return `citius-arrival-pack-${name || "trip"}.html`;
}

export { OFFICES as ARRIVAL_PACK_OFFICES };
