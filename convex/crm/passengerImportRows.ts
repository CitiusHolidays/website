import { ConvexError, type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { propertiesWhen } from "../lib/runtimeValues";
import {
  buildGuestIndex,
  fitsByNameParts,
  type GuestIndex,
  importedPassportMessage,
  isNameOnlyKey,
  PassportMergeNeeded,
  planImportedPassport,
  processImportRows,
  summarizeRoomTypesFromRows,
  type TravellerMatchBasis,
} from "./importProcessor";
import type { internalPassengerImportRow } from "./importRowValidators";
import {
  GUEST_ON_ANOTHER_ROW_MESSAGE,
  passportHashesOf,
  SAME_NAME_GUESTS_MESSAGE,
} from "./importWorkerPolicy";
import type { PortalAccess } from "./lib";
import { storedLastFours } from "./lib/passportFields";
import { fullNameKey, sharedNameKeys } from "./lib/travellerNames";
import { canManagePassengerKinds } from "./passengerKindPolicy";
import { payloadNumberHash } from "./passportDetailsWrite";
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

/** A passport number on the sheet: the hashes it may be stored under, and its last four. */
export const sheetPassportNumberValidator = v.object({
  passportLastFour: v.optional(v.string()),
  passportNumberHash: v.optional(v.string()),
  passportNumberSpacedHash: v.optional(v.string()),
});
type SheetPassportNumber = Infer<typeof sheetPassportNumberValidator>;

/**
 * Finds guests by passport number. A record from before numbers were hashed without their spaces
 * tells its number only when it is opened, so those that could have it are, once each.
 */
function guestsByNumber(index: GuestIndex) {
  const opened = new Map<Id<"travellers">, Promise<string | undefined>>();
  const openedHash = ({ encryptedPayload, travellerId }: Doc<"passportDetails">) => {
    const hash = opened.get(travellerId) ?? payloadNumberHash(encryptedPayload);
    opened.set(travellerId, hash);
    return hash;
  };
  return async (number: SheetPassportNumber) => {
    const { passportLastFour, passportNumberHash } = number;
    const known = passportHashesOf(number)
      .map((passportHash) => index.byPassportHash.get(passportHash))
      .find(Boolean);
    if (known || !passportNumberHash) {
      return known ?? null;
    }
    const lastFours = new Set(storedLastFours(passportLastFour ?? ""));
    const possible = [...index.passports.values()].filter(
      (saved) => !(saved.passportNumberHash && saved.lastFour) || lastFours.has(saved.lastFour)
    );
    const hashes = await Promise.all(possible.map(openedHash));
    const holder = possible[hashes.indexOf(passportNumberHash)];
    return (holder && index.byId.get(holder.travellerId)) ?? null;
  };
}

/**
 * The guests a row can mean by its name, and the one it does mean. A name-only import key is no
 * better than the name: it counts only while nobody has the row's full name now.
 */
function guestsOfName(index: GuestIndex, row: PassengerImportRow) {
  const named = new Map(
    [...sharedNameKeys(row)]
      .flatMap((key) => index.byName.get(key) ?? [])
      .map((guest) => [guest._id, guest])
  );
  const hasFullName = (guest: Doc<"travellers">) => fullNameKey(guest) === fullNameKey(row);
  const keyed = index.byImportKey.get(row.importKey);
  if (keyed && ![...named.values()].some(hasFullName)) {
    named.set(keyed._id, keyed);
  }
  const [only, ...others] = named.values();
  const isMeant = only && (hasFullName(only) || only === keyed || fitsByNameParts(row, only));
  return { match: isMeant && others.length === 0 ? only : null, named: [...named.keys()] };
}

/** The guest a row means and how they were found, or why nobody can tell. */
function guestOfRow(
  index: GuestIndex,
  row: PassengerImportRow,
  byNumber: Doc<"travellers"> | null,
  onOtherRows: Set<Id<"travellers">>
) {
  const keyed = isNameOnlyKey(row) ? undefined : index.byImportKey.get(row.importKey);
  const { match: byName, named } = guestsOfName(index, row);
  const found = byNumber ?? keyed;
  const match = found ?? byName;
  let refusal: string | undefined;
  if (!found && named.length > 1) {
    refusal = SAME_NAME_GUESTS_MESSAGE;
  } else if (!byNumber && match && row.passportNumberHash && onOtherRows.has(match._id)) {
    refusal = GUEST_ON_ANOTHER_ROW_MESSAGE;
  }
  let basis: TravellerMatchBasis = keyed ? "importKey" : "name";
  if (byNumber) {
    basis = "passport";
  }
  return { basis, match: refusal ? null : match, refusal, sameNameTravellerIds: named };
}

export async function previewPassengerImportRowsHandler(
  ctx: QueryCtx,
  args: {
    access: PortalAccess;
    jobCardId: Id<"jobCards">;
    /** The numbers on the rows of the same sheet that come in other batches. */
    otherPassportNumbers?: SheetPassportNumber[];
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
  const guestByNumber = guestsByNumber(index);
  const [byNumber, elsewhere] = await Promise.all([
    Promise.all(args.rows.map(guestByNumber)),
    Promise.all((args.otherPassportNumbers ?? []).map(guestByNumber)),
  ]);
  const guestsWithNumberOnSheet = new Set(
    [...byNumber, ...elsewhere].flatMap((guest) => (guest ? [guest._id] : []))
  );
  const results = await Promise.all(
    args.rows.map(async (row, position) => {
      const { basis, match, refusal, sameNameTravellerIds } = guestOfRow(
        index,
        row,
        byNumber[position],
        guestsWithNumberOnSheet
      );
      const guest = {
        basis,
        id: row.id,
        sameNameTravellerIds,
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
    guestsWithNumberOnSheet: [...guestsWithNumberOnSheet],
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
    if (fitsByNameParts(args.row, match)) {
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
