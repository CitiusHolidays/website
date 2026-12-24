import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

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
const MONTHS = "janfebmaraprmayjunjulaugsepoctnovdec";

/** "Thu 1 Oct" on a trip that starts in late September 2026 is 2026-10-01. Null when it is no date. */
export function flightDate(label: string, tripStart: string | undefined): string | null {
  const text = label.trim();
  if (ISO_DATE.test(text)) {
    return text;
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

export const isOwnSeat = (status: Doc<"seatAllocations">["status"]) =>
  status === "Assigned" || status === "Held";

/**
 * The flight groups that are a traveller's. A seat assigned to them says so. For a day with no such
 * seat it is their Travel Batch's flight, or else the trip's. Two on the same day, or a trip flight
 * that already seats other travellers but not them, do not say which is theirs: then none is shown,
 * which is better than the wrong one.
 */
export function ownFlightGroups<
  Group extends Pick<Doc<"flightGroups">, "_id" | "departureDate" | "travelBatchId">,
>(
  groups: readonly Group[],
  seats: { mine: ReadonlySet<string>; others: ReadonlySet<string> },
  travelBatchId: Id<"travelBatches"> | undefined
): Group[] {
  const seated = groups.filter((group) => seats.mine.has(String(group._id)));
  const seatedDates = new Set(seated.map((group) => group.departureDate));
  const byDate = new Map<string, Group[]>();
  for (const group of groups) {
    const candidate = !group.travelBatchId || group.travelBatchId === travelBatchId;
    if (candidate && !seatedDates.has(group.departureDate)) {
      byDate.set(group.departureDate, [...(byDate.get(group.departureDate) ?? []), group]);
    }
  }
  const unseated = [...byDate.values()].flatMap((sameDay) => {
    const ownBatch = sameDay.filter((group) => group.travelBatchId);
    const [only, another] = ownBatch.length > 0 ? ownBatch : sameDay;
    return another || (!only.travelBatchId && seats.others.has(String(only._id))) ? [] : [only];
  });
  return [...seated, ...unseated];
}

/**
 * Who has a seat on which flight, in the sets `ownFlightGroups` asks for: each traveller's own, and
 * every flight that seats anyone.
 */
export function flightSeats(
  seats: readonly Pick<Doc<"seatAllocations">, "flightGroupId" | "status" | "travellerId">[]
) {
  const others = new Set<string>();
  const seatsOf = new Map<Id<"travellers">, Set<string>>();
  for (const { flightGroupId, status, travellerId } of seats) {
    if (flightGroupId && travellerId) {
      others.add(String(flightGroupId));
      if (isOwnSeat(status)) {
        const own = seatsOf.get(travellerId) ?? new Set<string>();
        seatsOf.set(travellerId, own.add(String(flightGroupId)));
      }
    }
  }
  return { others, seatsOf };
}

/**
 * The travellers whose app shows no flight, by the rule of `ownFlightGroups`. `groups` and `seats`
 * are all of the Job Card's.
 */
export function travellersWithoutFlight<
  Traveller extends Pick<Doc<"travellers">, "_id" | "travelBatchId">,
>(
  travellers: readonly Traveller[],
  groups: readonly Doc<"flightGroups">[],
  seats: readonly Pick<Doc<"seatAllocations">, "flightGroupId" | "status" | "travellerId">[]
): Traveller[] {
  const { others, seatsOf } = flightSeats(seats);
  const none: ReadonlySet<string> = new Set();
  return travellers.filter(
    ({ _id, travelBatchId }) =>
      ownFlightGroups(groups, { mine: seatsOf.get(_id) ?? none, others }, travelBatchId).length ===
      0
  );
}

function flightDay(label: string, tripStart: string | undefined) {
  const date = flightDate(label, tripStart);
  return { date, dateLabel: date ? null : textOrNull(label) };
}

/** One flight in a traveller's words, one row per flown leg. */
export function flightLegs(
  group: Doc<"flightGroups">,
  segments: readonly Doc<"flightSegments">[],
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
  const [groups, seats] = await Promise.all([
    ctx.db
      .query("flightGroups")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
      .take(MAX_ROWS),
    ctx.db
      .query("seatAllocations")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", traveller._id))
      .take(MAX_ROWS),
  ]);
  const mine = new Set(
    seats
      .filter((seat) => isOwnSeat(seat.status))
      .flatMap((seat) => (seat.flightGroupId ? [String(seat.flightGroupId)] : []))
  );
  // Only a flight of the whole trip asks whether it seats someone else; see ownFlightGroups.
  const tripWide = groups.filter((group) => !group.travelBatchId);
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
  const others = new Set(
    tripWide.flatMap((group, index) => (seated[index] ? [String(group._id)] : []))
  );
  const own = ownFlightGroups(groups, { mine, others }, traveller.travelBatchId);
  const legs = await Promise.all(
    own.map(async (group) => {
      const segments = await ctx.db
        .query("flightSegments")
        .withIndex("by_flightGroupId", (q) => q.eq("flightGroupId", group._id))
        .take(MAX_ROWS);
      return flightLegs(group, segments, tripStart);
    })
  );
  return legs.sort((a, b) => (a[0]?.date ?? "9999").localeCompare(b[0]?.date ?? "9999")).flat();
}
