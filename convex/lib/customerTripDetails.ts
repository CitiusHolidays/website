import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  flightsOfTraveller,
  flightsToCompare,
  journeyOf,
  knownFlights,
  leftFlights,
  MAX_FLIGHTS,
  MAX_LEGS,
  MAX_SEATS,
  MAX_TICKETS,
} from "./travellerFlights";

/**
 * What a traveller sees of their hotels, flights and local contacts (ADR 0020). Each is picked
 * field by field: never a PNR, a ticket number, a fare, another traveller, or the office's own
 * hotel instructions.
 */

type Ctx = QueryCtx | MutationCtx;

const MAX_ROWS = 200;
const DAY_MS = 86_400_000;
const nullableString = v.union(v.string(), v.null());

export const staysValidator = v.array(
  v.object({
    address: nullableString,
    checkInDate: nullableString,
    checkOutDate: nullableString,
    city: nullableString,
    id: v.id("hotels"),
    mapPlace: nullableString,
    name: v.string(),
    note: nullableString,
    phone: nullableString,
  })
);

export const flightsValidator = v.array(
  v.object({
    airline: v.string(),
    arriveTime: nullableString,
    /** YYYY-MM-DD, when the record gives a real one. */
    date: nullableString,
    /** The date as the airline sheet wrote it, when it is not a real date. */
    dateLabel: nullableString,
    departTime: nullableString,
    flightNumber: v.string(),
    from: nullableString,
    id: v.string(),
    to: nullableString,
  })
);

export const localContactsValidator = v.array(
  v.object({
    id: v.id("tripContacts"),
    name: v.string(),
    phone: v.string(),
    role: v.string(),
  })
);

const textOrNull = (value: string | undefined) => value?.trim() || null;

/** Hotels of the whole trip, and of the traveller's own Travel Batch, in the order of the stay. */
export async function tripStays(
  ctx: Ctx,
  jobCardId: Id<"jobCards">,
  travelBatchId: Id<"travelBatches"> | undefined
) {
  const hotels = await ctx.db
    .query("hotels")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(MAX_ROWS);
  return hotels
    .filter((hotel) => !hotel.travelBatchId || hotel.travelBatchId === travelBatchId)
    .sort((a, b) => (a.checkInDate || "9999").localeCompare(b.checkInDate || "9999"))
    .map((hotel) => ({
      address: textOrNull(hotel.address),
      checkInDate: textOrNull(hotel.checkInDate),
      checkOutDate: textOrNull(hotel.checkOutDate),
      city: textOrNull(hotel.city),
      id: hotel._id,
      mapPlace: textOrNull(hotel.mapPlace),
      name: hotel.name,
      note: textOrNull(hotel.travellerNote),
      phone: textOrNull(hotel.phone),
    }));
}

/** The contacts Operations marked for travellers. */
export async function localContacts(ctx: Ctx, jobCardId: Id<"jobCards">) {
  const contacts = await ctx.db
    .query("tripContacts")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(MAX_ROWS);
  return contacts
    .filter((contact) => contact.shownToTravellers)
    .map(({ _id, name, phone, role }) => ({ id: _id, name, phone, role }));
}

const BETWEEN_PLACES = /\s+-\s+/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_THEN_MONTH = /\b(\d{1,2})(?:st|nd|rd|th)?[\s-]*([a-z]{3})[a-z]*\.?(?:[\s,-]*(\d{4}))?/i;
/** "11/02/2027": day first, as the flight schedule reads it (`isoDayFromDisplayDate`). */
const WRITTEN_DATE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/;
const MONTHS = "janfebmaraprmayjunjulaugsepoctnovdec";

function writtenDate([, day, month, shortYear]: RegExpExecArray): string | null {
  const year = Number(shortYear) < 100 ? Number(shortYear) + 2000 : Number(shortYear);
  const date = new Date(Date.UTC(year, Number(month) - 1, Number(day)));
  // "31/02/2027" rolls over to March.
  const real = date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day);
  return real ? date.toISOString().slice(0, 10) : null;
}

/** "Thu 1 Oct" on a trip that starts in late September 2026 is 2026-10-01. Null when it is no date. */
export function flightDate(label: string, tripStart: string | undefined): string | null {
  const text = label.trim();
  if (ISO_DATE.test(text)) {
    return text;
  }
  const written = WRITTEN_DATE.exec(text);
  if (written) {
    return writtenDate(written);
  }
  const [, day, monthName, year] = DAY_THEN_MONTH.exec(text) ?? [];
  const month = monthName ? MONTHS.indexOf(monthName.toLowerCase()) / 3 : -1;
  const near = tripStart && ISO_DATE.test(tripStart) ? Date.parse(tripStart) : null;
  if (!Number.isInteger(month) || month < 0 || !(year || near)) {
    return null;
  }
  const at = (inYear: number) => Date.UTC(inYear, month, Number(day));
  const tripYear = new Date(near ?? 0).getUTCFullYear();
  const [time] = year
    ? [at(Number(year))]
    : [tripYear - 1, tripYear, tripYear + 1]
        .map(at)
        .sort((a, b) => Math.abs(a - (near ?? 0)) - Math.abs(b - (near ?? 0)));
  const date = new Date(time);
  // "31 Feb" rolls over to March, and a flight half a year from its trip is a wrong reading.
  const real = date.getUTCMonth() === month && date.getUTCDate() === Number(day);
  const close = near === null || Math.abs(time - near) < 120 * DAY_MS;
  return real && close ? date.toISOString().slice(0, 10) : null;
}

function flightDay(label: string, tripStart: string | undefined) {
  const date = flightDate(label, tripStart);
  return { date, dateLabel: date ? null : textOrNull(label) };
}

/** What the app takes from a flight, saved or about to be. */
export type FlightRow = Pick<
  Doc<"flightGroups">,
  "airline" | "departureDate" | "flightNumber" | "route" | "travelBatchId"
> & { _id: string };
export type FlightLegRow = Pick<
  Doc<"flightSegments">,
  | "airline"
  | "arriveTime"
  | "dateLabel"
  | "departTime"
  | "destination"
  | "flightNumber"
  | "origin"
  | "segmentIndex"
> & { _id: string };

/** One flight in a traveller's words, one row per flown leg. */
export function flightLegs(
  group: FlightRow,
  segments: readonly FlightLegRow[],
  tripStart: string | undefined
) {
  if (segments.length === 0) {
    const [from, to, ...more] = group.route.split(BETWEEN_PLACES);
    const simple = Boolean(from && to) && more.length === 0;
    return [
      {
        airline: group.airline,
        arriveTime: null,
        ...flightDay(group.departureDate, tripStart),
        departTime: null,
        flightNumber: group.flightNumber,
        from: simple ? textOrNull(from) : null,
        id: String(group._id),
        to: simple ? textOrNull(to) : null,
      },
    ];
  }
  return [...segments]
    .sort((a, b) => a.segmentIndex - b.segmentIndex)
    .map((segment) => ({
      airline: segment.airline,
      arriveTime: textOrNull(segment.arriveTime),
      ...flightDay(segment.dateLabel, tripStart),
      departTime: textOrNull(segment.departTime),
      flightNumber: segment.flightNumber,
      from: textOrNull(segment.origin),
      id: String(segment._id),
      to: textOrNull(segment.destination),
    }));
}

/**
 * The trip's flights one traveller's are chosen from. When there are more than are read, the booked
 * ones are fetched by id, so those are right at any size.
 */
async function flightsToChooseFrom(
  ctx: Ctx,
  jobCardId: Id<"jobCards">,
  known: ReadonlySet<Id<"flightGroups">>
) {
  const read = await ctx.db
    .query("flightGroups")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(MAX_FLIGHTS + 1);
  if (read.length <= MAX_FLIGHTS) {
    return read;
  }
  const listed = new Set(read.map(({ _id }) => _id));
  const booked = await Promise.all(
    [...known].flatMap((id) => (listed.has(id) ? [] : [ctx.db.get("flightGroups", id)]))
  );
  return [...read, ...booked.filter((flight) => flight?.jobCardId === jobCardId)].filter(
    (flight) => flight !== null
  );
}

/** A traveller's flights, one row per flown leg, in the order they are flown. */
export async function tripFlights(
  ctx: Ctx,
  job: Doc<"jobCards">,
  traveller: Doc<"travellers"> | null,
  tripStart: string | undefined
) {
  if (!traveller) {
    return [];
  }
  const [seats, tickets] = await Promise.all([
    ctx.db
      .query("seatAllocations")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", traveller._id))
      .take(MAX_SEATS + 1),
    ctx.db
      .query("tickets")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", traveller._id))
      .take(MAX_TICKETS + 1),
  ]);
  if (seats.length > MAX_SEATS || tickets.length > MAX_TICKETS) {
    // A booking that was not read may be on another flight, so none of them is certain.
    return [];
  }
  const pnrIds = new Set([...seats, ...tickets].flatMap((row) => row.pnrId ?? []));
  const pnrs = await Promise.all([...pnrIds].map((pnrId) => ctx.db.get("pnrs", pnrId)));
  const bookings = { pnrs: pnrs.filter((pnr) => pnr !== null), seats, tickets };
  const known = knownFlights(bookings).get(traveller._id) ?? new Set<Id<"flightGroups">>();
  const left = leftFlights(bookings).get(traveller._id) ?? new Set<Id<"flightGroups">>();
  const groups = await flightsToChooseFrom(ctx, job._id, known);
  // Only a flight of the whole trip that may be guessed asks whether it seats someone else.
  const tripWide =
    groups.length > MAX_FLIGHTS ? [] : groups.filter((group) => !group.travelBatchId);
  const seated = await Promise.all(
    tripWide.map((group) =>
      ctx.db
        .query("seatAllocations")
        .withIndex("by_flightGroupId_and_travellerId", (q) =>
          q.eq("flightGroupId", group._id).gt("travellerId", undefined)
        )
        .first()
    )
  );
  const others = new Set<string>(
    tripWide.flatMap((group, index) => (seated[index] ? [group._id] : []))
  );
  const records = { known, left, others };
  const compared = await Promise.all(
    flightsToCompare(groups, records, traveller.travelBatchId).map(async (group) => {
      const segments = await ctx.db
        .query("flightSegments")
        .withIndex("by_flightGroupId", (q) => q.eq("flightGroupId", group._id))
        .take(MAX_LEGS + 1);
      return { group, segments };
    })
  );
  if (compared.some(({ segments }) => segments.length > MAX_LEGS)) {
    return [];
  }
  const legs = new Map(
    compared.map(({ group, segments }) => [group._id, flightLegs(group, segments, tripStart)])
  );
  const legsOf = ({ _id }: Doc<"flightGroups">) => legs.get(_id) ?? [];
  const { shown } = flightsOfTraveller(groups, records, traveller.travelBatchId, legsOf);
  return journeyOf(shown, known, legsOf);
}
