import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { isOnBooking } from "../lib/travellerFlights";

/** One traveller's seat on one PNR. */
interface SeatClaim {
  pnrId: Id<"pnrs">;
  seatNumber: string;
  travellerId: Id<"travellers">;
}

type SeatRow = Pick<Doc<"seatAllocations">, "pnrId" | "seatNumber" | "status" | "travellerId">;
type TicketRow = Pick<Doc<"tickets">, "pnrId" | "seatNumber" | "ticketStatus" | "travellerId">;

export const sameSeat = (left: string | undefined, right: string | undefined) =>
  (left ?? "").trim().toUpperCase() === (right ?? "").trim().toUpperCase();

/** The seat a row gives its traveller: none on a cancelled ticket, or on a free or blocked seat. */
export function seatClaim(row: SeatRow | TicketRow): SeatClaim | null {
  const { pnrId, travellerId } = row;
  const seatNumber = (row.seatNumber ?? "").trim().toUpperCase();
  return pnrId && travellerId && seatNumber && isOnBooking(row)
    ? { pnrId, seatNumber, travellerId }
    : null;
}

/**
 * Refuses a write that gives a traveller a seat another traveller already has on the same PNR.
 * Call it after the write, with the seats held before it: two who shared a seat before the rule
 * can still be edited, and one of them moved.
 */
export async function assertNewSeatsAreFree(
  ctx: MutationCtx,
  { after, before }: { after: (SeatClaim | null)[]; before: (SeatClaim | null)[] }
) {
  const key = (claim: SeatClaim) => `${claim.pnrId}|${claim.travellerId}|${claim.seatNumber}`;
  const held = new Set(before.flatMap((claim) => (claim ? [key(claim)] : [])));
  const added = new Map(
    after.flatMap((claim) => (claim && !held.has(key(claim)) ? [[key(claim), claim]] : []))
  );
  await Promise.all(
    [...added.values()].map(async ({ pnrId, seatNumber, travellerId }) => {
      const [pnr, tickets, seats] = await Promise.all([
        ctx.db.get("pnrs", pnrId),
        ctx.db
          .query("tickets")
          .withIndex("by_pnrId", (q) => q.eq("pnrId", pnrId))
          .collect(),
        ctx.db
          .query("seatAllocations")
          .withIndex("by_pnrId", (q) => q.eq("pnrId", pnrId))
          .collect(),
      ]);
      const isTaken = (row: SeatRow | TicketRow) => {
        const other = seatClaim(row);
        return (
          other !== null && other.travellerId !== travellerId && other.seatNumber === seatNumber
        );
      };
      const place =
        (seats.some(isTaken) && "given to") || (tickets.some(isTaken) && "on the ticket of");
      if (place) {
        throw new ConvexError(
          `Seat ${seatNumber} on PNR ${pnr?.pnrCode} is already ${place} another traveller. Choose another seat, or free that one first.`
        );
      }
    })
  );
}

/** The number itself, for a new PNR and for an edited one. */
export function assertTotalSeatsAllowed(totalSeats: number | undefined) {
  if (totalSeats !== undefined && totalSeats < 0) {
    throw new ConvexError("Total seats cannot be negative");
  }
}

/** Counted from the tickets: `pnrs.issuedSeats` was left too high by deletes before December 2026. */
export async function countIssuedTickets(ctx: MutationCtx, pnrId: Id<"pnrs">) {
  const tickets = await ctx.db
    .query("tickets")
    .withIndex("by_pnrId", (q) => q.eq("pnrId", pnrId))
    .collect();
  return tickets.filter(({ ticketStatus }) => ticketStatus === "Issued").length;
}

/** Refuses the ticket just issued on a PNR when there was no seat left. Call it after the write. */
export async function assertIssuedTicketFits(ctx: MutationCtx, pnr: Doc<"pnrs">) {
  if ((await countIssuedTickets(ctx, pnr._id)) > pnr.totalSeats) {
    throw new ConvexError(
      `PNR ${pnr.pnrCode} has Total Seats set to ${pnr.totalSeats}, and every seat has an issued ticket. Raise its Total Seats first.`
    );
  }
}

/** Total Seats can't be lowered below the issued tickets. A PNR already over full can be raised. */
export async function assertTotalSeatsFit(
  ctx: MutationCtx,
  pnr: Doc<"pnrs">,
  totalSeats: number | undefined
) {
  if (totalSeats === undefined || totalSeats >= pnr.totalSeats) {
    return;
  }
  const issued = await countIssuedTickets(ctx, pnr._id);
  if (totalSeats < issued) {
    throw new ConvexError(
      `Total Seats can't be lower than the number of issued tickets on PNR ${pnr.pnrCode} (${issued}).`
    );
  }
}
