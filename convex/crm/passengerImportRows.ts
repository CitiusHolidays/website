import { ConvexError, type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { propertiesWhen } from "../lib/runtimeValues";
import {
  buildGuestIndex,
  importedPassportMessage,
  isNameOnlyKey,
  PassportMergeNeeded,
  planImportedPassport,
  processImportRows,
  summarizeRoomTypesFromRows,
} from "./importProcessor";
import type { internalPassengerImportRow } from "./importRowValidators";
import { passportHashesOf } from "./importWorkerPolicy";
import type { PortalAccess } from "./lib";
import {
  matchSheetRows,
  type sheetMateValidator,
  type sheetPassportNumberValidator,
} from "./passengerImportMatching";
import { canManagePassengerKinds } from "./passengerKindPolicy";
import { requireWritableJob } from "./tourManagerGroupScope";

type PassengerImportRow = Infer<typeof internalPassengerImportRow>;

export const importErrorResultValidator = v.object({
  id: v.string(),
  kind: v.union(v.literal("retryable"), v.literal("terminal")),
  message: v.string(),
  sourceRowNumber: v.optional(v.number()),
  sourceSheet: v.optional(v.string()),
});

export const importRowResultValidator = v.object({
  disposition: v.union(v.literal("created"), v.literal("updated"), v.literal("failed")),
  fullName: v.string(),
  id: v.string(),
  message: v.optional(v.string()),
  sourceRowNumber: v.optional(v.number()),
  sourceSheet: v.optional(v.string()),
});

export const importBatchStatusValidator = v.union(
  v.literal("processing"),
  v.literal("completed"),
  v.literal("retryable")
);

export const passengerImportBatchResultValidator = v.object({
  accepted: v.number(),
  batchId: v.string(),
  created: v.number(),
  errors: v.array(importErrorResultValidator),
  failed: v.number(),
  processed: v.number(),
  remaining: v.number(),
  roomSummary: v.record(v.string(), v.number()),
  rowResults: v.array(importRowResultValidator),
  status: importBatchStatusValidator,
  updated: v.number(),
});

export type PassengerImportPreview = Awaited<ReturnType<typeof previewPassengerImportRowsHandler>>;

export async function previewPassengerImportRowsHandler(
  ctx: QueryCtx,
  args: {
    access: PortalAccess;
    jobCardId: Id<"jobCards">;
    /** The numbers on the rows of the same sheet that come in other batches. */
    otherPassportNumbers?: Infer<typeof sheetPassportNumberValidator>[];
    /** The rows of those batches that share a name with a row here. */
    otherRows?: Infer<typeof sheetMateValidator>[];
    rows: PassengerImportRow[];
  }
) {
  if (
    !canManagePassengerKinds(
      args.access,
      args.rows.map((row) => row.importKind ?? "passenger")
    )
  ) {
    throw new ConvexError("FORBIDDEN");
  }
  const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
  if (!jobCardId) {
    throw new ConvexError("Invalid Job Card id");
  }
  const { scope } = await requireWritableJob(ctx, args.access, jobCardId);
  const index = await buildGuestIndex(ctx, jobCardId, scope);
  const matches = await matchSheetRows(index, {
    mates: args.otherRows ?? [],
    otherPassportNumbers: args.otherPassportNumbers ?? [],
    rows: args.rows,
  });
  const results = await Promise.all(
    args.rows.map(async (row, position) => {
      const { match, refusal } = matches[position];
      const guest = {
        id: row.id,
        travellerId: match?._id ?? null,
        travellerName: match?.fullName ?? "",
      };
      if (refusal) {
        return { ...guest, action: "refuse" as const, message: refusal };
      }
      const saved = match ? index.passports.get(match._id) : undefined;
      const message =
        saved && importedPassportMessage(row, match, saved, await planImportedPassport(row, saved));
      return {
        ...guest,
        action: match ? ("update" as const) : ("create" as const),
        ...propertiesWhen(message, () => ({ message })),
      };
    })
  );
  return {
    roomSummary: summarizeRoomTypesFromRows(args.rows),
    rows: results,
  };
}

async function resolveBoundedTravellerMatch(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  row: PassengerImportRow,
  expectedTravellerId?: Id<"travellers">
) {
  if (expectedTravellerId) {
    const expected = await ctx.db.get("travellers", expectedTravellerId);
    if (!(expected && String(expected.jobCardId) === String(jobCardId))) {
      throw new ConvexError("Passenger import match no longer belongs to the selected Job Card");
    }
    return expected;
  }
  for (const passportHash of passportHashesOf(row)) {
    // biome-ignore lint/performance/noAwaitInLoops: the second hash counts only when the first finds nobody.
    const passport = await ctx.db
      .query("passportDetails")
      .withIndex("by_passportNumberHash", (q) => q.eq("passportNumberHash", passportHash))
      .first();
    const traveller = passport ? await ctx.db.get("travellers", passport.travellerId) : null;
    if (traveller && String(traveller.jobCardId) === String(jobCardId)) {
      return traveller;
    }
  }
  // A key that holds only the name says no more than the name, which the preview has gone by.
  if (isNameOnlyKey(row)) {
    return null;
  }
  return await ctx.db
    .query("travellers")
    .withIndex("by_jobCardId_importKey", (q) =>
      q.eq("jobCardId", jobCardId).eq("importKey", row.importKey)
    )
    .unique();
}

/**
 * Saves one row. When the row changes only some of the guest's saved passport details, nothing is
 * written and the saved payload comes back: the action merges the two and sends the row again with
 * `mergedPassportPayload`.
 */
export async function commitPassengerImportRowHandler(
  ctx: MutationCtx,
  args: {
    access: PortalAccess;
    expectedTravellerId?: Id<"travellers">;
    jobCardId: Id<"jobCards">;
    mergedPassportPayload?: string;
    row: PassengerImportRow;
  }
) {
  const importKind = args.row.importKind ?? "passenger";
  if (!canManagePassengerKinds(args.access, [importKind])) {
    throw new ConvexError("FORBIDDEN");
  }
  const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
  if (!jobCardId) {
    throw new ConvexError("Invalid Job Card id");
  }
  const { job, scope } = await requireWritableJob(ctx, args.access, jobCardId);
  const match = await resolveBoundedTravellerMatch(
    ctx,
    jobCardId,
    args.row,
    args.expectedTravellerId
  );
  const matchIndex = {
    byImportKey: new Map<string, Doc<"travellers">>(),
    byNormalizedName: new Map<string, Doc<"travellers">>(),
    byPassportHash: new Map<string, Doc<"travellers">>(),
  };
  if (match) {
    matchIndex.byImportKey.set(args.row.importKey, match);
  }
  let result: Awaited<ReturnType<typeof processImportRows>>;
  try {
    result = await processImportRows(ctx, {
      access: args.access,
      failFast: true,
      job,
      jobCardId,
      matchIndex,
      mergedPassportPayload: args.mergedPassportPayload,
      rows: [args.row],
      scope,
    });
  } catch (error) {
    // It is thrown before the row's first write, so there is nothing to undo.
    if (error instanceof PassportMergeNeeded) {
      return { mergePassportWith: error.storedPayload };
    }
    throw error;
  }
  const [travellerId] = result.committedTravellerIds;
  if (!travellerId) {
    throw new ConvexError("Passenger import row did not commit");
  }
  const { committedTravellerIds: _committedTravellerIds, ...publicResult } = result;
  return { ...publicResult, travellerId };
}
