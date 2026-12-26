import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { groupDates } from "../customerApp";
import { type FlightLegRow, type FlightRow, flightLegs } from "../lib/customerTripDetails";
import {
  awaitingFlight,
  flightsOfTraveller,
  knownFlights,
  leftFlights,
  MAX_FLIGHTS,
  MAX_LEGS,
  MAX_SEATS,
  MAX_TICKETS,
  type TravellerFlights,
} from "../lib/travellerFlights";

/**
 * The flights every traveller of a trip has in the customer app, for staff. Decided by the rule the
 * app uses itself (`lib/travellerFlights.ts`), from one read of the trip's bookings. Each table is
 * read whole or not at all: a row left out could be somebody's flight.
 */

const MAX_BOOKED_PNRS = 1000;

const NONE: ReadonlySet<string> = new Set();

export interface FlightRecords {
  /** Travellers with a live ticket or seat whose PNR has no flight yet. */
  awaiting: ReturnType<typeof awaitingFlight>;
  /** Flights a PNR of the trip has. */
  booked: ReadonlySet<string>;
  /** The flights the records name for each traveller. */
  known: ReturnType<typeof knownFlights>;
  /** The flights each traveller was taken off. */
  left: ReturnType<typeof leftFlights>;
  /** Flights that seat somebody. */
  others: ReadonlySet<string>;
}
const NO_RECORDS: FlightRecords = {
  awaiting: new Set(),
  booked: NONE,
  known: new Map(),
  left: new Map(),
  others: NONE,
};

type Ctx = MutationCtx | QueryCtx;

/** The trip's PNRs that have a flight. A trip without one has no more rows read for them. */
const pnrsWithFlight = (ctx: Ctx, jobCardId: Id<"jobCards">) =>
  ctx.db
    .query("pnrs")
    .withIndex("by_jobCardId_and_flightGroupId", (q) =>
      q.eq("jobCardId", jobCardId).gt("flightGroupId", undefined)
    )
    .take(MAX_BOOKED_PNRS + 1);

/**
 * Who the trip's records put on which flight: at most 13,003 rows. `records` is null when there are
 * more than that.
 */
export async function readFlightRecords(
  ctx: Ctx,
  jobCardId: Id<"jobCards">
): Promise<{ records: FlightRecords | null; rowsRead: number }> {
  const [seats, pnrs] = await Promise.all([
    ctx.db
      .query("seatAllocations")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
      .take(MAX_SEATS + 1),
    pnrsWithFlight(ctx, jobCardId),
  ]);
  const tickets =
    pnrs.length > 0 ||
    seats.some(({ flightGroupId, status }) => flightGroupId && status === "Available")
      ? await ctx.db
          .query("tickets")
          .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
          .take(MAX_TICKETS + 1)
      : [];
  const whole =
    seats.length <= MAX_SEATS && pnrs.length <= MAX_BOOKED_PNRS && tickets.length <= MAX_TICKETS;
  return {
    records: whole
      ? {
          awaiting: awaitingFlight({ pnrs, seats, tickets }),
          booked: new Set(pnrs.flatMap(({ flightGroupId }) => flightGroupId ?? [])),
          known: knownFlights({ pnrs, seats, tickets }),
          left: leftFlights({ pnrs, seats, tickets }),
          others: new Set<string>(
            seats.flatMap(({ flightGroupId, travellerId }) =>
              flightGroupId && travellerId ? [flightGroupId] : []
            )
          ),
        }
      : null,
    rowsRead: seats.length + pnrs.length + tickets.length,
  };
}

export interface FlightView extends TravellerFlights<Doc<"flightGroups">> {
  /** A live ticket or seat of theirs has yet to get its flight. */
  isAwaiting: boolean;
}

export const readFlightLegs = (ctx: Ctx, jobCardId: Id<"jobCards">) =>
  ctx.db
    .query("flightSegments")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(MAX_LEGS + 1);

/** A trip's flights and legs, saved or as an import would leave them, and its Travel Batches. */
export interface TripItineraries<Flight extends FlightRow> {
  batches: readonly Doc<"travelBatches">[];
  flightGroups: readonly Flight[];
  job: Doc<"jobCards">;
  segments: readonly (FlightLegRow & { flightGroupId: string })[];
}

/**
 * The legs of a flight as travellers of one Travel Batch read them: a sheet's "Thu 11 Feb" takes its
 * year from their own first day, as in the app.
 */
export function legsReader<Flight extends FlightRow>({
  batches,
  job,
  segments,
}: Omit<TripItineraries<Flight>, "flightGroups">) {
  const batchOf = new Map(batches.map((batch) => [batch._id, batch]));
  const segmentsOf = new Map<string, FlightLegRow[]>();
  for (const segment of segments) {
    const own = segmentsOf.get(segment.flightGroupId) ?? [];
    segmentsOf.set(segment.flightGroupId, [...own, segment]);
  }
  const legs = new Map<string, ReturnType<typeof flightLegs>>();
  return (travelBatchId: Id<"travelBatches"> | undefined) => {
    const batch = (travelBatchId && batchOf.get(travelBatchId)) || null;
    const tripStart = groupDates(job, batch).travelStartDate ?? undefined;
    return (flight: Flight) => {
      const key = `${tripStart} ${flight._id}`;
      const own = legs.get(key) ?? flightLegs(flight, segmentsOf.get(flight._id) ?? [], tripStart);
      legs.set(key, own);
      return own;
    };
  };
}

/** What each traveller is shown. Travellers of one group with the same bookings are shown the same. */
export function viewsOf<Flight extends FlightRow>(
  trip: TripItineraries<Flight>,
  travellers: readonly Doc<"travellers">[],
  { awaiting, known, left, others }: FlightRecords
) {
  const legsFor = legsReader(trip);
  const views = new Map<string, TravellerFlights<Flight>>();
  const flights = new Set<string>(trip.flightGroups.map(({ _id }) => _id));
  return new Map(
    travellers.map(({ _id, travelBatchId }) => {
      const mine = known.get(_id) ?? NONE;
      const gone = left.get(_id) ?? NONE;
      const key = [travelBatchId, ...[...mine].sort(), "left", ...[...gone].sort()].join(" ");
      const view =
        views.get(key) ??
        flightsOfTraveller(
          trip.flightGroups,
          { known: mine, left: gone, others },
          travelBatchId,
          legsFor(travelBatchId)
        );
      views.set(key, view);
      // A PNR whose flight is gone has none.
      const isAwaiting = awaiting.has(_id) || [...mine].some((id) => !flights.has(id));
      return [_id, { ...view, isAwaiting }] as const;
    })
  );
}

/**
 * The trip's flights and what each traveller is shown of them; `views` is null when there is too
 * much to read. At most 14,205 rows, 1,001 fewer when the caller has read the legs.
 */
export async function readFlightViews(
  ctx: QueryCtx,
  {
    batches,
    job,
    segments,
    travelling,
  }: {
    batches: readonly Doc<"travelBatches">[];
    job: Doc<"jobCards">;
    segments?: readonly Doc<"flightSegments">[];
    travelling: readonly Doc<"travellers">[] | null;
  }
): Promise<{
  flightGroups: Doc<"flightGroups">[];
  rowsRead: number;
  views: Map<Id<"travellers">, FlightView> | null;
}> {
  const flightGroups = await ctx.db
    .query("flightGroups")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
    .take(MAX_FLIGHTS + 1);
  if (!travelling || flightGroups.length > MAX_FLIGHTS) {
    // A flight that was not read may be somebody's, so nobody is called without one.
    return { flightGroups, rowsRead: 0, views: null };
  }
  const { records, rowsRead } =
    flightGroups.length > 0
      ? await readFlightRecords(ctx, job._id)
      : { records: NO_RECORDS, rowsRead: 0 };
  // Days are compared only for a traveller whose flight the records name.
  const compared = records && records.known.size > 0;
  const legs = segments ?? (compared ? await readFlightLegs(ctx, job._id) : []);
  const readable = records && !(compared && legs.length > MAX_LEGS);
  return {
    flightGroups,
    rowsRead: rowsRead + (segments ? 0 : legs.length),
    views: readable
      ? viewsOf({ batches, flightGroups, job, segments: legs }, travelling, records)
      : null,
  };
}
