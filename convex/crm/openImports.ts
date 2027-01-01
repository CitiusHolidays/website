import { ConvexError, type Infer, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, mutation, query } from "../_generated/server";
import { getVisibleJob } from "./jobCardVisibility";
import { createActivity, PERMISSIONS, requireStaff } from "./lib";
import { patchWithE2eOwnership } from "./lib/e2eOwnership";
import { OPERATION_STALL_THRESHOLD_MS } from "./operationTimePolicy";
import { canManagePassengerKinds } from "./passengerKindPolicy";

/**
 * Sheets that are not wholly in: the browser sends a sheet in parts, so closing its page stops it.
 * The import's own record knows how many people the sheet has and how many are in. Its `openState`
 * says whether parts are still coming, so a trip never looks finished while half of it is missing.
 * It goes once every part is in, or once staff say the sheet is finished as it is.
 */

type Operation = Doc<"passengerImportOperations">;

/** Looked at a little after an import counts as stalled, so the look finds it so. */
const LOOK_AGAIN_MS = OPERATION_STALL_THRESHOLD_MS + 5000;
const SHOWN_PER_TRIP = 10;
const SHOWN_IN_ALL = 200;

export const openSheetValidator = v.object({
  id: v.id("passengerImportOperations"),
  importKinds: v.array(v.string()),
  /** People of the sheet who are on the trip now. */
  isIn: v.number(),
  /** People of it who were tried and not saved. The import says why, and somebody has to put it right. */
  refused: v.number(),
  startedAt: v.number(),
  /** Blank when that person is no longer on the staff list. */
  startedByName: v.string(),
  /** `under_way`: parts still come in. `stopped`: none came for two minutes. */
  state: v.union(v.literal("under_way"), v.literal("stopped")),
  /** People in the whole sheet. */
  total: v.number(),
});
export type OpenSheet = Infer<typeof openSheetValidator>;

async function present(ctx: QueryCtx, operation: Operation): Promise<OpenSheet> {
  const staff = operation.initiatedByStaffId
    ? await ctx.db.get("staffUsers", operation.initiatedByStaffId)
    : null;
  return {
    id: operation._id,
    importKinds: operation.importKinds,
    isIn: operation.created + operation.updated,
    refused: operation.failed,
    startedAt: operation.startedAt,
    startedByName: staff?.name ?? "",
    state: operation.openState ?? "stopped",
    total: operation.total,
  };
}

/** A page closed after the last part never called its sheet complete. Everybody is in, so it is. */
const isMissingPeople = ({ created, total, updated }: Operation) => created + updated < total;

/** The sheets of one trip that are not wholly in, for whoever may see the trip. */
export async function openSheetsOf(ctx: QueryCtx, jobCardId: Id<"jobCards">) {
  const rows = await ctx.db
    .query("passengerImportOperations")
    .withIndex("by_jobCardId_and_openState", (q) =>
      q.eq("jobCardId", jobCardId).gt("openState", undefined)
    )
    .take(SHOWN_PER_TRIP);
  return await Promise.all(rows.filter(isMissingPeople).map((row) => present(ctx, row)));
}

/** The same for every trip at once, by Job Card: one read for a list of trips. */
export async function openSheetsByTrip(ctx: QueryCtx) {
  const open = await ctx.db
    .query("passengerImportOperations")
    .withIndex("by_openState", (q) => q.gt("openState", undefined))
    .take(SHOWN_IN_ALL);
  const rows = open.filter(isMissingPeople);
  const byTrip = new Map<Id<"jobCards">, OpenSheet[]>();
  const sheets = await Promise.all(rows.map((row) => present(ctx, row)));
  for (const [index, { jobCardId }] of rows.entries()) {
    byTrip.set(jobCardId, [...(byTrip.get(jobCardId) ?? []), sheets[index]]);
  }
  return byTrip;
}

/** A part of the sheet is coming in: the sheet is open, and somebody looks whether more follow. */
export async function noteSheetUnderWay(ctx: MutationCtx, operation: Operation) {
  if (operation.openState === "under_way" || operation.status === "completed") {
    return;
  }
  await patchWithE2eOwnership(
    ctx,
    "passengerImportOperations",
    operation._id,
    { openState: "under_way" },
    { authUserId: operation.initiatedBy }
  );
  await ctx.scheduler.runAfter(LOOK_AGAIN_MS, internal.crm.openImports.lookAgain, {
    lookedFrom: Date.now(),
    operationId: operation._id,
  });
}

/** Marks a sheet stopped once nothing came for two minutes; looks again while parts come in. */
export const lookAgain = internalMutation({
  args: { lookedFrom: v.number(), operationId: v.id("passengerImportOperations") },
  handler: async (ctx, args) => {
    const operation = await ctx.db.get("passengerImportOperations", args.operationId);
    if (operation?.openState !== "under_way") {
      return null;
    }
    // Picked again after a pause, its last part is old while the next one is on its way.
    const lastSign = Math.max(operation.updatedAt, args.lookedFrom);
    if (Date.now() - lastSign > OPERATION_STALL_THRESHOLD_MS) {
      await ctx.db.patch("passengerImportOperations", operation._id, { openState: "stopped" });
      return null;
    }
    // Counted from the last part, so a sheet reads as stopped two minutes after it, not four.
    await ctx.scheduler.runAt(lastSign + LOOK_AGAIN_MS, internal.crm.openImports.lookAgain, {
      lookedFrom: args.lookedFrom,
      operationId: operation._id,
    });
    return null;
  },
  returns: v.null(),
});

/**
 * Every part of this sheet is in. Somebody else may have started the very same sheet on this trip
 * and stopped: their people are in now as well.
 */
export async function closeSameSheet(ctx: MutationCtx, operation: Operation) {
  const open = await ctx.db
    .query("passengerImportOperations")
    .withIndex("by_jobCardId_and_openState", (q) =>
      q.eq("jobCardId", operation.jobCardId).gt("openState", undefined)
    )
    .collect();
  await Promise.all(
    open
      .filter((row) => row._id !== operation._id && row.sourceDigest === operation.sourceDigest)
      .map((row) =>
        ctx.db.patch("passengerImportOperations", row._id, {
          completedAt: Date.now(),
          openState: undefined,
          status: "partial",
        })
      )
  );
}

/** The sheets of a trip that are not wholly in, oldest state first. */
export const listOpenSheets = query({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_TRAVELLERS);
    const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
    if (!(jobCardId && (await getVisibleJob(ctx, access, jobCardId)))) {
      throw new ConvexError("FORBIDDEN");
    }
    return await openSheetsOf(ctx, jobCardId);
  },
  returns: v.array(openSheetValidator),
});

/** Staff say that the sheet is finished as it is. Choosing the same sheet again opens it again. */
export const finishSheetAsItIs = mutation({
  args: { operationId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx);
    const id = ctx.db.normalizeId("passengerImportOperations", args.operationId);
    const operation = id ? await ctx.db.get("passengerImportOperations", id) : null;
    const job = operation && (await getVisibleJob(ctx, access, operation.jobCardId));
    if (!(operation && job && canManagePassengerKinds(access, operation.importKinds))) {
      throw new ConvexError("FORBIDDEN");
    }
    if (operation.openState === undefined) {
      return null;
    }
    if (operation.openState === "under_way") {
      throw new ConvexError("This sheet is still coming in. Wait until it is in or has stopped.");
    }
    await patchWithE2eOwnership(ctx, "passengerImportOperations", operation._id, {
      completedAt: Date.now(),
      openState: undefined,
      status: "partial",
      updatedAt: Date.now(),
    });
    await createActivity(ctx, access, {
      action: "updated",
      entityId: operation.jobCardId,
      entityType: "jobCard",
      message: `Sheet left as it is for ${job.jobCode}: ${operation.created + operation.updated} of ${operation.total} people are in`,
    });
    return null;
  },
  returns: v.null(),
});
