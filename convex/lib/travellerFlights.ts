import type { Doc, Id } from "../_generated/dataModel";

/**
 * Which flights of a trip are a traveller's (ADR 0020). The customer app, the Traveller app tab of
 * the Job Card and the PNR form all decide it here, so that staff read what the traveller reads.
 *
 * Known flights come first: the one a seat names itself, and the ones of the bookings the traveller
 * is on. Two known flights that share a day are both shown when they connect; otherwise the records
 * contradict each other and neither is shown. For the other days it is a guess: the flight of their
 * Travel Batch, or else the trip's, unless two leave that day or it already seats others and not
 * them. A flight they were taken off is not guessed. No flight is better than the wrong one.
 */

/**
 * The most rows of a kind the rule is decided from. The app reads one traveller's and staff read the
 * whole trip's, both one row past the limit: where a list is cut off nothing is guessed from it, and
 * whoever is within it for the trip is within it for each traveller.
 */
export const MAX_FLIGHTS = 200;
export const MAX_LEGS = 1000;
export const MAX_SEATS = 8000;
export const MAX_TICKETS = 4000;

type Seat = Pick<Doc<"seatAllocations">, "flightGroupId" | "pnrId" | "status" | "travellerId">;
type Ticket = Pick<Doc<"tickets">, "pnrId" | "ticketStatus" | "travellerId">;
type Group = Pick<Doc<"flightGroups">, "departureDate" | "travelBatchId"> & { _id: string };

/** What the rule reads of one flown leg; `date` is YYYY-MM-DD, or null when the sheet gives none. */
export interface FlightLeg {
  arriveTime: string | null;
  date: string | null;
  departTime: string | null;
  from: string | null;
  to: string | null;
}

const NOT_FLYING: ReadonlySet<Doc<"tickets">["ticketStatus"]> = new Set([
  "Cancelled",
  "Refund Pending",
  "Refunded",
] as const);

/** A seat or ticket that puts its traveller on the PNR it names. */
export function isOnBooking(row: Pick<Seat, "status"> | Pick<Ticket, "ticketStatus">) {
  return "ticketStatus" in row
    ? !NOT_FLYING.has(row.ticketStatus)
    : row.status === "Assigned" || row.status === "Held";
}

interface Bookings {
  pnrs: readonly Pick<Doc<"pnrs">, "_id" | "flightGroupId">[];
  seats: readonly Seat[];
  tickets: readonly Ticket[];
}

/** For each traveller, the flights that the seats and tickets which count name. */
function flightsNamed({ pnrs, seats, tickets }: Bookings, counts: (row: Seat | Ticket) => boolean) {
  const flightOfPnr = new Map(pnrs.map(({ _id, flightGroupId }) => [_id, flightGroupId]));
  const named = new Map<Id<"travellers">, Set<Id<"flightGroups">>>();
  const add = (row: Seat | Ticket, flightGroupId: Id<"flightGroups"> | undefined) => {
    if (row.travellerId && flightGroupId && counts(row)) {
      const own = named.get(row.travellerId) ?? new Set();
      named.set(row.travellerId, own.add(flightGroupId));
    }
  };
  for (const seat of seats) {
    add(seat, seat.flightGroupId);
  }
  for (const row of [...seats, ...tickets]) {
    add(row, row.pnrId && flightOfPnr.get(row.pnrId));
  }
  return named;
}

/** The flights the records name for each traveller, by seat or by booking. */
export const knownFlights = (bookings: Bookings) => flightsNamed(bookings, isOnBooking);

/**
 * A ticket that is cancelled or refunded, or a released seat: one that is Available again. A Blocked
 * seat is kept back by the office and says nothing of who flies.
 */
const isTakenOff = (row: Seat | Ticket) =>
  "ticketStatus" in row ? NOT_FLYING.has(row.ticketStatus) : row.status === "Available";

/** The flights each traveller was taken off. */
export const leftFlights = (bookings: Bookings) => flightsNamed(bookings, isTakenOff);

/** The travellers with a live ticket or seat that names no flight: one has yet to be chosen for it. */
export function awaitingFlight({ pnrs, seats, tickets }: Bookings) {
  const withFlight = new Set(pnrs.flatMap(({ _id, flightGroupId }) => (flightGroupId ? _id : [])));
  return new Set(
    [...seats, ...tickets].flatMap((row) =>
      row.travellerId &&
      isOnBooking(row) &&
      !(row.pnrId && withFlight.has(row.pnrId)) &&
      !("flightGroupId" in row && row.flightGroupId)
        ? row.travellerId
        : []
    )
  );
}

/** What the records say of one traveller, and `others`: every flight that seats somebody. */
export interface OwnRecords {
  known: ReadonlySet<string>;
  /** Flights they were taken off. */
  left: ReadonlySet<string>;
  others: ReadonlySet<string>;
}

/** Today's best guess for each departure day that no known flight has; none when there may be more. */
function guessedFlights<Flight extends Group>(
  groups: readonly Flight[],
  known: readonly Flight[],
  others: ReadonlySet<string>,
  travelBatchId: Id<"travelBatches"> | undefined
): Flight[] {
  if (groups.length > MAX_FLIGHTS) {
    return [];
  }
  const taken = new Set(known.map(({ departureDate }) => departureDate));
  const byDate = new Map<string, Flight[]>();
  for (const group of groups) {
    const candidate = !group.travelBatchId || group.travelBatchId === travelBatchId;
    if (candidate && !taken.has(group.departureDate)) {
      byDate.set(group.departureDate, [...(byDate.get(group.departureDate) ?? []), group]);
    }
  }
  return [...byDate.values()].flatMap((sameDay) => {
    const ownBatch = sameDay.filter((group) => group.travelBatchId);
    const [only, another] = ownBatch.length > 0 ? ownBatch : sameDay;
    return another || (!only.travelBatchId && others.has(only._id)) ? [] : [only];
  });
}

const IN_BRACKETS = /\(([^)]*)\)/g;
const AIRPORT_CODE = /^[a-z]{3}$/;
const LETTER = /\p{L}/u;
const SIGNS = /[^\p{L}\p{M}\p{N}]+/gu;
/** What stands where a place is missing, in small letters with one space for any signs between. */
const NO_PLACE = [
  // "T. B. A.", "Mumbai TBC", "To be fixed", "To follow later".
  /(?:^| )(?:t ?b ?[acdn]|to be|unknown|later)(?: |$)/,
  /confirm|await|pending|advise/,
  // "N / A", "Not known", "XXX".
  /^(?:n ?a|nil|none|not .*|[x ]+)$/,
];
function placeName(text: string) {
  const words = text.toLowerCase().replace(SIGNS, " ").trim();
  const isPlace = LETTER.test(words) && !NO_PLACE.some((missing) => missing.test(words));
  return isPlace ? words.replaceAll(" ", "") : "";
}

/** "Mumbai (BOM)" is the name "mumbai" and the code "bom"; "BOM" alone is both at once. */
function placeOf(text: string | null) {
  const words = text ?? "";
  const code = [...words.matchAll(IN_BRACKETS)]
    .map(([, inside]) => placeName(inside))
    .find((inside) => AIRPORT_CODE.test(inside));
  return { code, name: placeName(words.replace(IN_BRACKETS, "")) };
}

/** One airport, however the two sheets write it. A place that is not known is no place. */
function isSamePlace(left: string | null, right: string | null) {
  const [one, other] = [placeOf(left), placeOf(right)];
  if (one.code && other.code) {
    return one.code === other.code;
  }
  const names = [one.name, one.code].filter(Boolean);
  return names.some((name) => name === other.name || name === other.code);
}

const HALF_DAY = 720;
const DAY = 1440;
const CLOCK = /^(\d{1,2})(?:[:.h]?(\d{2})(?::\d{2})?)?(?!\d)/i;
const DIGIT = /\d/;
const NEXT_DAY = /\+\s*1\b/;
const HALF = /(?:^|[^a-z])([ap])\.?\s?m\b/gi;
/** 0.25 is what is left of 06:00 when a sheet's cell has lost its format. */
const PART_OF_A_DAY = /^0?\.\d/;

/**
 * Minutes after midnight of the day it leaves: "02:40", "0240", "2.40 PM", "2 PM", "01:10 (+1)".
 * Null for whatever can be read in two ways.
 */
export function minutesOf(time: string | null) {
  const text = time?.trim() ?? "";
  const [read, hours, minutes] = CLOCK.exec(text) ?? [];
  const rest = text.slice(read?.length ?? 0);
  const [half, another] = [...rest.matchAll(HALF)].map(([, letter]) => letter.toLowerCase());
  const later = rest.replace(NEXT_DAY, "");
  if (!(hours && (minutes || half)) || another || DIGIT.test(later) || PART_OF_A_DAY.test(text)) {
    return null;
  }
  if (Number(hours) > (minutes ? 23 : 12) || Number(minutes ?? 0) > 59) {
    return null;
  }
  return (
    (half ? Number(hours) % 12 : Number(hours)) * 60 +
    Number(minutes ?? 0) +
    (half === "p" ? HALF_DAY : 0) +
    (later === rest ? 0 : DAY)
  );
}

/** Nobody flies more legs than this in a day; with more, the records are taken to contradict. */
const MAX_LEGS_IN_A_DAY = 8;

/**
 * These legs of one day in the order one person can fly them, or null when nobody can: each lands
 * where the next leaves, and not after it leaves when both times are known. `flights` holds each
 * flight's legs in their own order.
 */
function chainOf<Leg extends FlightLeg>(
  flights: readonly (readonly Leg[])[],
  last?: Leg,
  clock = 0
): Leg[] | null {
  if (flights.every((legs) => legs.length === 0)) {
    return [];
  }
  for (const [index, [next, ...later]] of flights.entries()) {
    const leaves = minutesOf(next?.departTime ?? null) ?? clock;
    if (next && leaves >= clock && (!last || isSamePlace(last.to, next.from))) {
      const lands = minutesOf(next.arriveTime) ?? leaves;
      const rest = chainOf(
        flights.map((legs, other) => (other === index ? later : legs)),
        next,
        // A landing before the take-off is the next morning.
        lands < leaves ? lands + DAY : lands
      );
      if (rest) {
        return [next, ...rest];
      }
    }
  }
  return null;
}

/** The chain of one day's legs, unless there are more than anyone flies. */
const dayChain = <Leg extends FlightLeg>(flights: readonly (readonly Leg[])[]) =>
  flights.flat().length <= MAX_LEGS_IN_A_DAY ? chainOf(flights) : null;

const daysOf = (legs: readonly FlightLeg[]) => new Set(legs.flatMap(({ date }) => date ?? []));

/** The days on which two or more of these flights have a leg and do not connect. */
function contradictedDays(flights: readonly (readonly FlightLeg[])[]) {
  const days = new Set(flights.flatMap((legs) => [...daysOf(legs)]));
  return [...days].filter((day) => {
    const flown = flights
      .map((legs) => legs.filter(({ date }) => date === day))
      .filter((legs) => legs.length > 0);
    return flown.length > 1 && dayChain(flown) === null;
  });
}

export interface TravellerFlights<Flight> {
  /** Known flights that are not shown, because they contradict each other. */
  clashing: Flight[];
  /** Whether a known flight, shown or not, has one of this flight's days. */
  isTaken: (flight: Flight) => boolean;
  /** Flights the traveller was taken off, on days without a known one. */
  left: Flight[];
  shown: Flight[];
}

/**
 * The flights one traveller is shown, and the known ones that are not because they contradict each
 * other. `groups` are all of the Job Card's.
 */
export function flightsOfTraveller<Flight extends Group>(
  groups: readonly Flight[],
  { known, left, others }: OwnRecords,
  travelBatchId: Id<"travelBatches"> | undefined,
  legsOf: (flight: Flight) => readonly FlightLeg[]
): TravellerFlights<Flight> {
  const own = groups.filter((group) => known.has(group._id));
  const wasLeft = groups.filter(({ _id }) => left.has(_id));
  const guesses = guessedFlights(groups, own, others, travelBatchId).filter(
    ({ _id }) => !left.has(_id)
  );
  if (own.length === 0) {
    return { clashing: [], isTaken: () => false, left: wasLeft, shown: guesses };
  }
  const ownDates = new Set(own.map(({ departureDate }) => departureDate));
  const ownDays = daysOf(own.flatMap(legsOf));
  const isTaken = (flight: Flight) =>
    ownDates.has(flight.departureDate) ||
    legsOf(flight).some(({ date }) => date !== null && ownDays.has(date));
  const contradicted = new Set(contradictedDays(own.map(legsOf)));
  const clashes = (flight: Flight) =>
    legsOf(flight).some(({ date }) => date !== null && contradicted.has(date));
  return {
    clashing: own.filter(clashes),
    isTaken,
    left: wasLeft.filter((flight) => !isTaken(flight)),
    shown: [
      ...own.filter((flight) => !clashes(flight)),
      ...guesses.filter((flight) => !isTaken(flight)),
    ],
  };
}

/** The flights whose legs `flightsOfTraveller` may ask for, to read no others. */
export function flightsToCompare<Flight extends Group>(
  groups: readonly Flight[],
  { known, others }: Omit<OwnRecords, "left">,
  travelBatchId: Id<"travelBatches"> | undefined
): Flight[] {
  const own = groups.filter((group) => known.has(group._id));
  return [...own, ...guessedFlights(groups, own, others, travelBatchId)];
}

/**
 * The legs of several flights as one journey: by day, and on a day two flights share in the order
 * they connect. A leg whose day cannot be read stays behind the one before it, or before the first
 * that has a day; a flight without any day comes last.
 */
export function inOrderFlown<Leg extends FlightLeg>(flights: readonly (readonly Leg[])[]): Leg[] {
  const byDay = new Map<string, Leg[][]>();
  for (const legs of flights) {
    let day = legs.find(({ date }) => date)?.date ?? "9999";
    const own = new Map<string, Leg[]>();
    for (const leg of legs) {
      day = leg.date ?? day;
      own.set(day, [...(own.get(day) ?? []), leg]);
    }
    for (const [flownOn, flown] of own) {
      byDay.set(flownOn, [...(byDay.get(flownOn) ?? []), flown]);
    }
  }
  return [...byDay]
    .sort(([left], [right]) => left.localeCompare(right))
    .flatMap(([, flown]) => (flown.length > 1 && dayChain(flown)) || flown.flat());
}

/** The legs of the flights a traveller is shown, in the order their app lists them. */
export function journeyOf<Flight extends Group, Leg extends FlightLeg>(
  shown: readonly Flight[],
  known: ReadonlySet<string>,
  legsOf: (flight: Flight) => readonly Leg[]
): Leg[] {
  const flown = shown.map(legsOf);
  return shown.some(({ _id }) => known.has(_id))
    ? inOrderFlown(flown)
    : flown.sort((a, b) => (a[0]?.date ?? "9999").localeCompare(b[0]?.date ?? "9999")).flat();
}
