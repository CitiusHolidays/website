import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { RuntimeObject } from "../lib/runtimeValues";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import { assertJobCardChildRelations, normalizeOptionalChildId } from "./jobCardRelations";
import {
  assertBulkDeleteMutationBatch,
  createActivity,
  deleteEntityNotifications,
  flushDeferredNotificationCleanup,
  type NotificationEntityIdentity,
  PERMISSIONS,
  type PortalAccess,
  requireStaff,
} from "./lib";
import { mapInBoundedBatches } from "./paginationPolicy";
import { assertNewSeatsAreFree, sameSeat, seatClaim } from "./pnrSeatRules";
import { assertStillAsSeen, type SeenValues, seenLink, seenText } from "./seenValues";
import {
  assertTravellersInGroup,
  loadWritableJob,
  requireWritableJob,
} from "./tourManagerGroupScope";

export const MAX_TICKETS_PER_TRAVELLER_SEAT_PROPAGATION = 64;

/** A seat and a ticket belong together unless they name two different PNRs. */
const onSamePnr = (left: Id<"pnrs"> | undefined, right: Id<"pnrs"> | undefined) =>
  !(left && right) || left === right;

/** Puts an assigned seat on the traveller's tickets, and answers with those as they stood before. */
export async function updateTravellerTicketSeats(
  ctx: MutationCtx,
  args: {
    jobCardId: Id<"jobCards">;
    /** A ticket that keeps the seat it has. */
    keeps?: (ticket: Doc<"tickets">) => boolean;
    pnrId?: Id<"pnrs">;
    seatNumber: string;
    travellerId: Id<"travellers">;
    updatedAt: number;
  }
) {
  const held = await ctx.db
    .query("tickets")
    .withIndex("by_travellerId", (q) => q.eq("travellerId", args.travellerId))
    .take(MAX_TICKETS_PER_TRAVELLER_SEAT_PROPAGATION + 1);
  if (held.length > MAX_TICKETS_PER_TRAVELLER_SEAT_PROPAGATION) {
    throw new ConvexError(
      "The seat was not saved, because this traveller has too many tickets. Ask an Admin to look at them."
    );
  }
  if (held.some((ticket) => ticket.jobCardId !== args.jobCardId)) {
    throw new ConvexError("Traveller ticket relation crosses the selected Job Card");
  }
  const tickets = held.filter(
    (ticket) => onSamePnr(ticket.pnrId, args.pnrId) && !args.keeps?.(ticket)
  );
  await Promise.all(
    tickets.map(async (ticket) => {
      await ctx.db.patch("tickets", ticket._id, {
        seatNumber: args.seatNumber,
        updatedAt: args.updatedAt,
      });
      await scheduleCrmMetricSync(ctx, "tickets", String(ticket._id));
    })
  );
  return tickets;
}

/**
 * Takes the seat of a row that no longer assigns it off the traveller's tickets. A seat typed on
 * the ticket since stays, and so does one that another row still assigns to them.
 */
async function releaseTicketSeat(ctx: MutationCtx, seat: Doc<"seatAllocations">, now: number) {
  const { travellerId } = seat;
  if (!travellerId || seat.status !== "Assigned") {
    return;
  }
  const [tickets, rows] = await Promise.all([
    ctx.db
      .query("tickets")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
      .collect(),
    ctx.db
      .query("seatAllocations")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
      .collect(),
  ]);
  const stillAssigned = rows.filter(
    (row) => row.status === "Assigned" && sameSeat(row.seatNumber, seat.seatNumber)
  );
  await Promise.all(
    tickets.map(async (ticket) => {
      if (
        !(sameSeat(ticket.seatNumber, seat.seatNumber) && onSamePnr(ticket.pnrId, seat.pnrId)) ||
        stillAssigned.some((row) => onSamePnr(ticket.pnrId, row.pnrId))
      ) {
        return;
      }
      await ctx.db.patch("tickets", ticket._id, { seatNumber: "", updatedAt: now });
      await scheduleCrmMetricSync(ctx, "tickets", String(ticket._id));
    })
  );
}

/**
 * Brings the tickets in line with a seat row that was just written, and keeps the PNR's seats apart.
 * An edit that does not say the seat (`saysSeat`) leaves the tickets that had it from this row alone:
 * another seat on them was typed there since.
 */
async function applySeatToTickets(
  ctx: MutationCtx,
  id: Id<"seatAllocations">,
  {
    now,
    previous,
    saysSeat = true,
  }: { now: number; previous?: Doc<"seatAllocations">; saysSeat?: boolean }
) {
  if (previous) {
    await releaseTicketSeat(ctx, previous, now);
  }
  const seat = await ctx.db.get("seatAllocations", id);
  if (!seat) {
    return;
  }
  const { jobCardId, pnrId, seatNumber, travellerId } = seat;
  const tickets =
    travellerId && seat.status === "Assigned"
      ? await updateTravellerTicketSeats(ctx, {
          jobCardId,
          keeps: (ticket) =>
            !saysSeat &&
            previous?.status === "Assigned" &&
            previous.travellerId === travellerId &&
            onSamePnr(ticket.pnrId, previous.pnrId),
          pnrId,
          seatNumber,
          travellerId,
          updatedAt: now,
        })
      : [];
  await assertNewSeatsAreFree(ctx, {
    after: [seatClaim(seat), ...tickets.map((ticket) => seatClaim({ ...ticket, seatNumber }))],
    before: [previous ? seatClaim(previous) : null, ...tickets.map(seatClaim)],
  });
}

export async function handleSaveSeatAllocation(
  ctx: MutationCtx,
  args: {
    jobCardId: string;
    notes?: string;
    pnrId?: string;
    seatNumber: string;
    status: "Available" | "Held" | "Assigned" | "Blocked";
    travellerId?: string;
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TICKETING);
  const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
  const travellerId = args.travellerId ? ctx.db.normalizeId("travellers", args.travellerId) : null;
  const pnrId = args.pnrId ? ctx.db.normalizeId("pnrs", args.pnrId) : null;
  if (!jobCardId) {
    throw new ConvexError("Invalid Job Card id");
  }
  if (args.travellerId && !travellerId) {
    throw new ConvexError("Invalid traveller id");
  }
  if (args.pnrId && !pnrId) {
    throw new ConvexError("Invalid PNR id");
  }
  const writable = await loadWritableJob(ctx, access, jobCardId);
  if (!writable) {
    throw new ConvexError("Job Card not found or not assigned to you");
  }
  await assertTravellersInGroup(ctx, writable.scope, travellerId);
  await assertJobCardChildRelations(ctx, jobCardId, { pnrId, travellerId });
  const now = Date.now();
  const id = await ctx.db.insert("seatAllocations", {
    createdAt: now,
    createdBy: access.authUserId ?? "unknown",
    jobCardId,
    notes: args.notes?.trim() || "",
    pnrId: pnrId ?? undefined,
    seatNumber: args.seatNumber.trim().toUpperCase(),
    status: args.status,
    travellerId: travellerId ?? undefined,
    updatedAt: now,
  });
  await applySeatToTickets(ctx, id, { now });
  await createActivity(ctx, access, {
    action: "saved",
    entityId: id,
    entityType: "seatAllocation",
    message: `Seat ${args.seatNumber.trim().toUpperCase()} saved`,
  });
  return { id };
}

export async function handleUpdateSeatAllocation(
  ctx: MutationCtx,
  args: {
    notes?: string;
    pnrId?: string;
    seatAllocationId: string;
    seatNumber?: string;
    seen?: SeenValues;
    status?: "Available" | "Held" | "Assigned" | "Blocked";
    travellerId?: string;
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TICKETING);
  const id = ctx.db.normalizeId("seatAllocations", args.seatAllocationId);
  if (!id) {
    throw new ConvexError("Invalid seat allocation id");
  }
  const seat = await ctx.db.get("seatAllocations", id);
  if (!seat) {
    throw new ConvexError("Seat allocation not found");
  }
  const { scope } = await requireWritableJob(ctx, access, seat.jobCardId);
  await assertTravellersInGroup(ctx, scope, seat.travellerId, args.travellerId ?? seat.travellerId);
  if (args.seatNumber !== undefined && !args.seatNumber.trim()) {
    throw new ConvexError("Seat number is required");
  }
  assertStillAsSeen(args, {
    notes: seenText("Notes", seat.notes),
    pnrId: seenLink("PNR", seat.pnrId),
    seatNumber: seenText("Seat Number", seat.seatNumber),
    status: seenText("Status", seat.status),
    travellerId: seenLink("Traveller", seat.travellerId),
  });

  const travellerId = normalizeOptionalChildId(ctx, "travellers", args.travellerId);
  if (args.travellerId && !travellerId) {
    throw new ConvexError("Invalid traveller id");
  }
  const pnrId = normalizeOptionalChildId(ctx, "pnrs", args.pnrId);
  if (args.pnrId && !pnrId) {
    throw new ConvexError("Invalid PNR id");
  }

  await assertJobCardChildRelations(ctx, seat.jobCardId, {
    pnrId: pnrId === undefined ? seat.pnrId : pnrId,
    travellerId: travellerId === undefined ? seat.travellerId : travellerId,
  });

  const now = Date.now();
  const nextSeatNumber = args.seatNumber?.trim().toUpperCase() ?? seat.seatNumber;
  const patch: RuntimeObject = { updatedAt: now };
  if (travellerId !== undefined) {
    patch.travellerId = travellerId ?? undefined;
  }
  if (pnrId !== undefined) {
    patch.pnrId = pnrId ?? undefined;
  }
  if (args.seatNumber !== undefined) {
    patch.seatNumber = nextSeatNumber;
  }
  if (args.status !== undefined) {
    patch.status = args.status;
  }
  if (args.notes !== undefined) {
    patch.notes = args.notes.trim();
  }

  await ctx.db.patch("seatAllocations", id, patch);
  const saysSeat = args.seatNumber !== undefined;
  await applySeatToTickets(ctx, id, { now, previous: seat, saysSeat });

  await createActivity(ctx, access, {
    action: "updated",
    entityId: id,
    entityType: "seatAllocation",
    message: `Seat ${nextSeatNumber} updated`,
  });
  return { id };
}

export async function deleteSeatAllocationRecord(
  ctx: MutationCtx,
  access: PortalAccess,
  id: Id<"seatAllocations">,
  deferredNotifications?: NotificationEntityIdentity[]
) {
  const seat = await ctx.db.get("seatAllocations", id);
  if (!seat) {
    throw new ConvexError("Seat allocation not found");
  }
  const { scope } = await requireWritableJob(ctx, access, seat.jobCardId);
  await assertTravellersInGroup(ctx, scope, seat.travellerId);
  await Promise.all([
    createActivity(ctx, access, {
      action: "deleted",
      entityId: id,
      entityType: "seatAllocation",
      message: `Seat ${seat.seatNumber} deleted`,
    }),
    deleteEntityNotifications(ctx, "seatAllocation", id, deferredNotifications),
    ctx.db.delete("seatAllocations", id),
  ]);
  await releaseTicketSeat(ctx, seat, Date.now());
}

export async function handleRemoveSeatAllocation(
  ctx: MutationCtx,
  args: { seatAllocationId: string }
) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TICKETING);
  const id = ctx.db.normalizeId("seatAllocations", args.seatAllocationId);
  if (!id) {
    throw new ConvexError("Invalid seat allocation id");
  }
  await deleteSeatAllocationRecord(ctx, access, id);
  return { id };
}

export async function handleRemoveManySeatAllocations(
  ctx: MutationCtx,
  args: { seatAllocationIds: string[] }
) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TICKETING);
  assertBulkDeleteMutationBatch(args.seatAllocationIds.length);
  const ids: Id<"seatAllocations">[] = [];
  for (const raw of args.seatAllocationIds) {
    const id = ctx.db.normalizeId("seatAllocations", raw);
    if (!id) {
      throw new ConvexError("Invalid seat allocation id");
    }
    ids.push(id);
  }
  const notifications: NotificationEntityIdentity[] = [];
  await mapInBoundedBatches(
    ids,
    async (id) => await deleteSeatAllocationRecord(ctx, access, id, notifications),
    4
  );
  await flushDeferredNotificationCleanup(ctx, notifications);
  return { deletedCount: ids.length };
}
