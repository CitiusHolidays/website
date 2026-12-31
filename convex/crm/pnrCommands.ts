import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { RuntimeObject } from "../lib/runtimeValues";
import { chosenFlight } from "./bookingFlights";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import {
  assertBulkDeleteMutationBatch,
  createActivity,
  deleteEntityNotifications,
  PERMISSIONS,
  type PortalAccess,
  requireStaff,
} from "./lib";
import {
  type E2eOwnershipActor,
  insertWithE2eOwnership,
  patchWithE2eOwnership,
} from "./lib/e2eOwnership";
import { mapInBoundedBatches } from "./paginationPolicy";
import { assertTotalSeatsAllowed, assertTotalSeatsFit } from "./pnrSeatRules";
import { assertStillAsSeen, type SeenValues, seenLink, seenNumber, seenText } from "./seenValues";
import { recountIssuedSeats } from "./ticketStatusPolicy";
import { assertPnrInGroup, loadWritableJob, requireWritableJob } from "./tourManagerGroupScope";

export async function handleCreatePnr(
  ctx: MutationCtx,
  args: {
    airline: string;
    fareType?: string;
    flightGroupId?: string;
    jobCardId: string;
    pnrCode: string;
    route: string;
    totalSeats: number;
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TICKETING);
  const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
  if (!jobCardId) {
    throw new ConvexError("Invalid Job Card id");
  }
  const writable = await loadWritableJob(ctx, access, jobCardId);
  if (!writable) {
    throw new ConvexError("Job Card not found or not assigned to you");
  }
  const { job, scope } = writable;
  assertTotalSeatsAllowed(args.totalSeats);
  const flightGroupId = await chosenFlight(ctx, scope, jobCardId, { raw: args.flightGroupId });
  const now = Date.now();
  const id = await ctx.db.insert("pnrs", {
    airline: args.airline.trim(),
    createdAt: now,
    createdBy: access.authUserId ?? "unknown",
    fareType: args.fareType?.trim() || "",
    flightGroupId: flightGroupId ?? undefined,
    issuedSeats: 0,
    jobCardId,
    pnrCode: args.pnrCode.trim().toUpperCase(),
    route: args.route.trim(),
    status: "Active",
    totalSeats: args.totalSeats,
    updatedAt: now,
  });
  await scheduleCrmMetricSync(ctx, "pnrs", String(id));
  await createActivity(ctx, access, {
    action: "created",
    entityId: id,
    entityType: "pnr",
    message: `${args.pnrCode.trim().toUpperCase()} added to ${job.jobCode}`,
  });
  return { id };
}

/** Adds the PNR that a passenger sheet names, with a seat for each ticket the sheet makes on it. */
export async function insertImportedPnr(
  ctx: MutationCtx,
  pnr: Pick<Doc<"pnrs">, "airline" | "fareType" | "jobCardId" | "pnrCode" | "route"> & {
    seats: number;
  },
  now: number,
  actor: E2eOwnershipActor
) {
  const { pnrCode, seats, ...details } = pnr;
  const pnrId = await insertWithE2eOwnership(
    ctx,
    "pnrs",
    {
      ...details,
      createdAt: now,
      createdBy: actor.authUserId ?? "unknown",
      issuedSeats: 0,
      pnrCode: pnrCode.trim().toUpperCase(),
      status: "Active",
      totalSeats: Math.max(1, seats),
      updatedAt: now,
    },
    actor
  );
  await scheduleCrmMetricSync(ctx, "pnrs", String(pnrId), actor);
  return pnrId;
}

/** Keeps a PNR's seats true after a sheet brought tickets: Total Seats grows to cover them. */
export async function syncPnrSeatsAfterImport(
  ctx: MutationCtx,
  pnrId: Id<"pnrs">,
  now: number,
  actor: E2eOwnershipActor
) {
  const pnr = await ctx.db.get("pnrs", pnrId);
  if (!pnr) {
    return;
  }
  const issued = await recountIssuedSeats(ctx, pnrId, now, actor);
  if (issued > (pnr.totalSeats ?? 0)) {
    await patchWithE2eOwnership(ctx, "pnrs", pnrId, { totalSeats: issued }, actor);
  }
  await scheduleCrmMetricSync(ctx, "pnrs", String(pnrId), actor);
}

export async function handleUpdatePnr(
  ctx: MutationCtx,
  args: {
    airline?: string;
    fareType?: string;
    flightGroupId?: string;
    pnrCode?: string;
    pnrId: string;
    route?: string;
    seen?: SeenValues;
    status?: string;
    totalSeats?: number;
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TICKETING);
  const pnrId = ctx.db.normalizeId("pnrs", args.pnrId);
  if (!pnrId) {
    throw new ConvexError("Invalid PNR id");
  }
  const pnr = await ctx.db.get("pnrs", pnrId);
  if (!pnr) {
    throw new ConvexError("PNR not found");
  }
  const { scope } = await requireWritableJob(ctx, access, pnr.jobCardId);
  await assertPnrInGroup(ctx, access, scope, pnr);
  const flight = pnr.flightGroupId ? await ctx.db.get("flightGroups", pnr.flightGroupId) : null;
  const flightGroupId = await chosenFlight(ctx, scope, pnr.jobCardId, {
    current: pnr.flightGroupId ? flight : undefined,
    raw: args.flightGroupId,
  });
  if (args.pnrCode !== undefined && !args.pnrCode.trim()) {
    throw new ConvexError("PNR code is required");
  }
  assertTotalSeatsAllowed(args.totalSeats);
  assertStillAsSeen(args, {
    airline: seenText("Airline", pnr.airline),
    fareType: seenText("Fare Type", pnr.fareType),
    flightGroupId: seenLink("Flight", pnr.flightGroupId, flight?.name),
    pnrCode: seenText("PNR", pnr.pnrCode),
    route: seenText("Route", pnr.route),
    totalSeats: seenNumber("Total Seats", pnr.totalSeats),
  });

  await assertTotalSeatsFit(ctx, pnr, args.totalSeats);

  const patch: RuntimeObject = { updatedAt: Date.now() };
  if (args.pnrCode !== undefined) {
    patch.pnrCode = args.pnrCode.trim().toUpperCase();
  }
  if (args.airline !== undefined) {
    patch.airline = args.airline.trim();
  }
  if (args.route !== undefined) {
    patch.route = args.route.trim();
  }
  if (args.fareType !== undefined) {
    patch.fareType = args.fareType.trim();
  }
  if (flightGroupId !== undefined) {
    patch.flightGroupId = flightGroupId ?? undefined;
  }
  if (args.totalSeats !== undefined) {
    patch.totalSeats = args.totalSeats;
  }
  if (args.status !== undefined) {
    patch.status = args.status.trim();
  }

  await ctx.db.patch("pnrs", pnrId, patch);
  await scheduleCrmMetricSync(ctx, "pnrs", String(pnrId));
  await createActivity(ctx, access, {
    action: "updated",
    entityId: pnrId,
    entityType: "pnr",
    message: `${(args.pnrCode ?? pnr.pnrCode).trim().toUpperCase()} updated`,
  });
  return { id: pnrId };
}

export async function deletePnrRecord(ctx: MutationCtx, access: PortalAccess, pnrId: Id<"pnrs">) {
  const pnr = await ctx.db.get("pnrs", pnrId);
  if (!pnr) {
    throw new ConvexError("PNR not found");
  }
  const { scope } = await requireWritableJob(ctx, access, pnr.jobCardId);
  await assertPnrInGroup(ctx, access, scope, pnr);
  await Promise.all([
    createActivity(ctx, access, {
      action: "deleted",
      entityId: pnrId,
      entityType: "pnr",
      message: `${pnr.pnrCode} deleted`,
    }),
    deleteEntityNotifications(ctx, "pnr", pnrId),
    ctx.db.delete("pnrs", pnrId),
    scheduleCrmMetricSync(ctx, "pnrs", String(pnrId)),
    ctx.scheduler.runAfter(0, internal.crm.ticketing.continuePnrCleanup, {
      pnrId: String(pnrId),
      stage: "tickets",
    }),
  ]);
}

export async function handleRemovePnr(ctx: MutationCtx, args: { pnrId: string }) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TICKETING);
  const pnrId = ctx.db.normalizeId("pnrs", args.pnrId);
  if (!pnrId) {
    throw new ConvexError("Invalid PNR id");
  }
  await deletePnrRecord(ctx, access, pnrId);
  return { id: pnrId };
}

export async function handleRemoveManyPnrs(ctx: MutationCtx, args: { pnrIds: string[] }) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TICKETING);
  assertBulkDeleteMutationBatch(args.pnrIds.length);
  const ids: Id<"pnrs">[] = [];
  for (const raw of args.pnrIds) {
    const pnrId = ctx.db.normalizeId("pnrs", raw);
    if (!pnrId) {
      throw new ConvexError("Invalid PNR id");
    }
    ids.push(pnrId);
  }
  await mapInBoundedBatches(ids, async (pnrId) => await deletePnrRecord(ctx, access, pnrId), 4);
  return { deletedCount: ids.length };
}
