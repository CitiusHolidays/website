import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { flightDate } from "../lib/customerTripDetails";
import { isOnBooking } from "../lib/travellerFlights";
import { isTravelling } from "./fieldSync";
import { PERMISSIONS, type PortalAccess, requireStaff } from "./lib";
import { mapInBoundedBatches } from "./paginationPolicy";
import {
  assertInGroup,
  isPnrInGroup,
  loadWritableJob,
  type TravellerGroupScope,
  travellerInGroupScope,
} from "./tourManagerGroupScope";

/** The flight a PNR books: one imported itinerary, usually there and back. */

const MAX_FLIGHTS = 200;
const MAX_LEGS = 64;
/** With more tickets or seats than this on one PNR its travellers are not counted. */
const MAX_PNR_ROWS = 500;

const bookingFlightValidator = v.object({
  airline: v.string(),
  /** False for a flight outside the group of a person who has one group: they can read it only. */
  canChoose: v.boolean(),
  id: v.id("flightGroups"),
  legs: v.array(
    v.object({
      dateLabel: v.string(),
      /** YYYY-MM-DD, or null when the sheet's own words hold no date. */
      day: v.union(v.string(), v.null()),
      departTime: v.string(),
      destination: v.string(),
      flightNumber: v.string(),
      origin: v.string(),
    })
  ),
  name: v.string(),
  route: v.string(),
});

export const bookingFlightsResultValidator = v.object({
  flights: v.array(bookingFlightValidator),
  pnrFlightId: v.union(v.id("flightGroups"), v.null()),
  /** Null when no PNR was named, it is not the person's to change, or it has too many rows. */
  travellerCount: v.union(v.number(), v.null()),
});

/**
 * The flight a save names, checked: of the same Job Card, and in the writer's group. `undefined`
 * leaves the PNR as it is and "" takes its flight off. Changing a flight moves the PNR's travellers
 * from one itinerary to another, so the flight it had must be the writer's too.
 */
export async function chosenFlight(
  ctx: MutationCtx,
  scope: TravellerGroupScope,
  jobCardId: Id<"jobCards">,
  { current, raw }: { current?: Doc<"flightGroups"> | null; raw?: string }
): Promise<Id<"flightGroups"> | null | undefined> {
  if (raw === undefined) {
    return;
  }
  if (current !== undefined) {
    assertInGroup(scope, current);
  }
  const wanted = raw.trim();
  if (!wanted) {
    return null;
  }
  const flightId = ctx.db.normalizeId("flightGroups", wanted);
  const flight = flightId ? await ctx.db.get("flightGroups", flightId) : null;
  if (!flight || flight.jobCardId !== jobCardId) {
    throw new ConvexError("This flight is not on this Job Card. Choose another flight.");
  }
  assertInGroup(scope, flight);
  return flight._id;
}

/** The day a sheet names. A form shows it as a day, so "2027-02-31" is none. */
function departureDay(label: string, tripStart: string | undefined) {
  const day = flightDate(label, tripStart);
  const time = day ? Date.parse(day) : Number.NaN;
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(`${day}`) ? day : null;
}

async function readFlight(
  ctx: QueryCtx,
  group: Doc<"flightGroups">,
  job: Doc<"jobCards">,
  scope: TravellerGroupScope
) {
  const segments = await ctx.db
    .query("flightSegments")
    .withIndex("by_flightGroupId", (q) => q.eq("flightGroupId", group._id))
    .take(MAX_LEGS);
  return {
    airline: group.airline,
    canChoose: travellerInGroupScope(scope, group),
    id: group._id,
    legs: segments
      .sort((left, right) => left.segmentIndex - right.segmentIndex)
      .map((segment) => ({
        dateLabel: segment.dateLabel,
        day: departureDay(segment.dateLabel, job.travelStartDate),
        departTime: segment.departTime ?? "",
        destination: segment.destination,
        flightNumber: segment.flightNumber,
        origin: segment.origin,
      })),
    name: group.name,
    route: group.route,
  };
}

/** The travellers with a live ticket or an own seat on the PNR who are still on the trip. */
async function countTravellers(
  ctx: QueryCtx,
  access: PortalAccess,
  scope: TravellerGroupScope,
  pnr: Doc<"pnrs">
) {
  if (!(await isPnrInGroup(ctx, access, scope, pnr))) {
    return null;
  }
  const [tickets, seats] = await Promise.all([
    ctx.db
      .query("tickets")
      .withIndex("by_pnrId", (q) => q.eq("pnrId", pnr._id))
      .take(MAX_PNR_ROWS + 1),
    ctx.db
      .query("seatAllocations")
      .withIndex("by_pnrId", (q) => q.eq("pnrId", pnr._id))
      .take(MAX_PNR_ROWS + 1),
  ]);
  if (Math.max(tickets.length, seats.length) > MAX_PNR_ROWS) {
    return null;
  }
  const onBoard = [...tickets, ...seats].filter(isOnBooking);
  const ids = [...new Set(onBoard.flatMap(({ travellerId }) => travellerId ?? []))];
  const travellers = await mapInBoundedBatches(ids, (id) => ctx.db.get("travellers", id));
  return travellers.filter((traveller) => traveller && isTravelling(traveller)).length;
}

const firstDeparture = ({
  legs: [first],
}: {
  legs: { day: string | null; departTime: string }[];
}) => `${first?.day ?? "9999"} ${first?.departTime || "99"}`;

/**
 * What the PNR, ticket and seat forms need to know of a Job Card's flights: each flight, whether
 * this person may choose it, and for one PNR its flight and how many travellers are on it.
 */
export async function handleListBookingFlights(
  ctx: QueryCtx,
  args: { jobCardId: string; pnrId?: string }
) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TICKETING);
  const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
  const writable = jobCardId ? await loadWritableJob(ctx, access, jobCardId) : null;
  if (!writable) {
    return { flights: [], pnrFlightId: null, travellerCount: null };
  }
  const { job, scope } = writable;
  const groups = await ctx.db
    .query("flightGroups")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
    .take(MAX_FLIGHTS);
  const flights = await mapInBoundedBatches(groups, (group) => readFlight(ctx, group, job, scope));
  const pnrId = args.pnrId ? ctx.db.normalizeId("pnrs", args.pnrId) : null;
  const named = pnrId ? await ctx.db.get("pnrs", pnrId) : null;
  const pnr = named?.jobCardId === job._id ? named : null;
  return {
    flights: flights.sort((left, right) =>
      firstDeparture(left).localeCompare(firstDeparture(right))
    ),
    pnrFlightId: pnr?.flightGroupId ?? null,
    travellerCount: pnr ? await countTravellers(ctx, access, scope, pnr) : null,
  };
}
