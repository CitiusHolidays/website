import { ConvexError, type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { hashPassportNumber } from "../lib/passportPayloadCrypto";
import { propertiesWhen } from "../lib/runtimeValues";
import {
  buildTravellerMatchIndex,
  findGuestByNameParts,
  findTravellerMatchInIndex,
  guestsByNameKey,
  PassportMergeNeeded,
  planImportedPassport,
  processImportRows,
  summarizeRoomTypesFromRows,
  travellerMatchBasis,
} from "./importProcessor";
import type { internalPassengerImportRow } from "./importRowValidators";
import { passportHashesOf, SAME_NAME_GUESTS_MESSAGE } from "./importWorkerPolicy";
import type { PortalAccess } from "./lib";
import { fullNameKey } from "./lib/travellerNames";
import { canManagePassengerKinds } from "./passengerKindPolicy";
import { readPassportPayload } from "./passportDetailsWrite";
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

type PreviewMatchIndex = Awaited<ReturnType<typeof buildTravellerMatchIndex>>;

/**
 * Which of these guests has the row's passport number in a record saved without its hash. Only
 * opening the record can tell.
 */
async function holderOfUnhashedNumber(
  passports: PreviewMatchIndex["passports"],
  travellerIds: Id<"travellers">[],
  passportNumberHash: string | undefined
) {
  if (!passportNumberHash) {
    return null;
  }
  const holders = await Promise.all(
    travellerIds.map(async (travellerId) => {
      const saved = passports.get(travellerId);
      const fields =
        saved && !saved.passportNumberHash
          ? await readPassportPayload(saved.encryptedPayload)
          : null;
      return fields?.number && (await hashPassportNumber(fields.number)) === passportNumberHash
        ? travellerId
        : null;
    })
  );
  return holders.find(Boolean) ?? null;
}

/** The guest a row means and how they were found, or that its name alone fits several guests. */
async function guestOfRow(ctx: QueryCtx, index: PreviewMatchIndex, row: PassengerImportRow) {
  const sameNameTravellerIds = index.guestsByFullName.get(fullNameKey(row)) ?? [];
  const found = findTravellerMatchInIndex(index, row);
  const basis = found ? travellerMatchBasis(index, row, found) : ("name" as const);
  if (!(basis === "name" && sameNameTravellerIds.length > 1)) {
    return {
      basis,
      isAmbiguous: false,
      match: found ?? findGuestByNameParts(index.guestsByName, row),
      sameNameTravellerIds,
    };
  }
  const holderId = await holderOfUnhashedNumber(
    index.passports,
    sameNameTravellerIds,
    row.passportNumberHash
  );
  return {
    basis: holderId ? ("passport" as const) : basis,
    isAmbiguous: !holderId,
    match: holderId && (await ctx.db.get("travellers", holderId)),
    sameNameTravellerIds,
  };
}

export async function previewPassengerImportRowsHandler(
  ctx: QueryCtx,
  args: { access: PortalAccess; jobCardId: Id<"jobCards">; rows: PassengerImportRow[] }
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
  const matchIndex = await buildTravellerMatchIndex(ctx, jobCardId, scope);
  const results = await Promise.all(
    args.rows.map(async (row) => {
      const { basis, isAmbiguous, match, sameNameTravellerIds } = await guestOfRow(
        ctx,
        matchIndex,
        row
      );
      if (isAmbiguous) {
        return {
          action: "refuse" as const,
          basis,
          id: row.id,
          message: SAME_NAME_GUESTS_MESSAGE,
          sameNameTravellerIds,
          travellerId: null,
          travellerName: "",
        };
      }
      const saved = match ? matchIndex.passports.get(match._id) : undefined;
      const message = saved && (await planImportedPassport(row, saved))?.message;
      return {
        action: match ? ("update" as const) : ("create" as const),
        basis,
        id: row.id,
        ...propertiesWhen(message, () => ({ message })),
        sameNameTravellerIds,
        travellerId: match?._id ?? null,
        travellerName: match ? match.fullName : "",
      };
    })
  );
  return { roomSummary: summarizeRoomTypesFromRows(args.rows), rows: results };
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
    if (match.importKey) {
      matchIndex.byImportKey.set(match.importKey, match);
    }
    if (findGuestByNameParts(guestsByNameKey([match]), args.row)) {
      matchIndex.byImportKey.set(args.row.importKey, match);
    }
    matchIndex.byNormalizedName.set(fullNameKey(match), match);
    if (args.row.passportNumberHash) {
      matchIndex.byPassportHash.set(args.row.passportNumberHash, match);
    }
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
