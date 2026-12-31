import { ConvexError, type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { propertiesWhen } from "../lib/runtimeValues";
import {
  batchIndexFromServerId,
  currentIntroductions,
  currentNumberHash,
  importKeysOf,
  numberHashOfBefore,
  passportHashesOf,
} from "./earlierImportValues";
import { guestIndexOf, type ImportGuest, readGuestIndex } from "./importGuests";
import { ChangedSinceCheck } from "./importLateUpload";
import {
  fitsByNameParts,
  isBatchNamed,
  PassportMergeNeeded,
  previewUpdate,
  processImportRows,
  rowRepeatsGuest,
  savedByNewRow,
  summarizeRoomTypesFromRows,
} from "./importProcessor";
import { removedRows } from "./importRemovedGuests";
import type { internalPassengerImportRow } from "./importRowValidators";
import {
  ALREADY_THERE_MESSAGE,
  IMPORT_CONFLICT_MESSAGE,
  IMPORT_PROVENANCE_INCOMPLETE_MESSAGE,
  removedGuestMessage,
  SAME_NAME_GUESTS_MESSAGE,
} from "./importWorkerPolicy";
import type { PortalAccess } from "./lib";
import { patchWithE2eOwnership } from "./lib/e2eOwnership";
import { storedLastFours } from "./lib/passportFields";
import { fullNameKey, sameTravellerName } from "./lib/travellerNames";
import {
  guestsByNumber,
  matchSheetRows,
  numberMatchOf,
  type sheetMateValidator,
  type sheetPassportNumberValidator,
  wasIntroducedForName,
} from "./passengerImportMatching";
import { type IntroducedPassport, mergeIntroducedPassports } from "./passengerImportOperations";
import { canManagePassengerKinds } from "./passengerKindPolicy";
import { passportDetailsOf, payloadNumberHash } from "./passportDetailsWrite";
import { keepOldValue, oldValue } from "./personalHashKept";
import {
  requireWritableJob,
  type TravellerGroupScope,
  travellerInGroupScope,
} from "./tourManagerGroupScope";

type PassengerImportRow = Infer<typeof internalPassengerImportRow>;
type SheetPassportNumber = Infer<typeof sheetPassportNumberValidator>;

export const importErrorResultValidator = v.object({
  id: v.string(),
  kind: v.union(v.literal("retryable"), v.literal("terminal")),
  message: v.string(),
  sourceRowNumber: v.optional(v.number()),
  sourceSheet: v.optional(v.string()),
});

export const importRowResultValidator = v.object({
  disposition: v.union(
    v.literal("created"),
    v.literal("updated"),
    v.literal("failed"),
    v.literal("leftOut")
  ),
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
  createdBefore: v.optional(v.number()),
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

/** The server's match decision for one row, carried into the row mutation. */
export const passengerImportMatchDecisionValidator = v.union(
  v.object({ action: v.literal("create") }),
  v.object({ action: v.literal("update"), travellerId: v.id("travellers") })
);
export type PassengerImportMatchDecision = Infer<typeof passengerImportMatchDecisionValidator>;

/** The operation batch whose introduced-passport provenance a row mutation records. */
export const passengerImportOperationBatchValidator = v.object({
  batchId: v.string(),
  batchIndex: v.number(),
  operationId: v.id("passengerImportOperations"),
});
export type PassengerImportOperationBatch = Infer<typeof passengerImportOperationBatchValidator>;

/** The import operation a preview belongs to: the given one, or the sheet's earlier operation. */
async function previewOperationId(
  ctx: QueryCtx,
  access: PortalAccess,
  jobCardId: Id<"jobCards">,
  args: {
    earlierSourceDigests?: string[];
    operationId?: Id<"passengerImportOperations">;
    sourceDigest?: string;
  }
) {
  if (args.operationId) {
    return args.operationId;
  }
  const { earlierSourceDigests = [], sourceDigest } = args;
  if (!sourceDigest) {
    return null;
  }
  const initiatedBy = access.authUserId ?? access.email;
  const operations = await Promise.all(
    [sourceDigest, ...earlierSourceDigests].map((digest) =>
      ctx.db
        .query("passengerImportOperations")
        .withIndex("by_initiatedBy_jobCardId_sourceDigest", (q) =>
          q.eq("initiatedBy", initiatedBy).eq("jobCardId", jobCardId).eq("sourceDigest", digest)
        )
        .unique()
    )
  );
  return operations.find((operation) => operation !== null)?._id ?? null;
}

interface OperationProvenance {
  conflictedRowIds: Set<string>;
  /** The batches that keep their own refused rows, by their batch ID. */
  conflictsKept: Set<string>;
  introducedPassports: IntroducedPassport[];
  provenanceIncomplete: boolean;
}

/** Every passport number this operation gave a guest, and whether its receipt proves it. */
async function introducedPassportsOf(
  ctx: QueryCtx,
  access: PortalAccess,
  operationId: Id<"passengerImportOperations"> | null,
  jobCardId: Id<"jobCards">
): Promise<OperationProvenance> {
  if (!operationId) {
    return {
      conflictedRowIds: new Set(),
      conflictsKept: new Set(),
      introducedPassports: [],
      provenanceIncomplete: false,
    };
  }
  const operation = await ctx.db.get("passengerImportOperations", operationId);
  if (
    !operation ||
    String(operation.jobCardId) !== String(jobCardId) ||
    operation.initiatedBy !== (access.authUserId ?? access.email)
  ) {
    return {
      conflictedRowIds: new Set(),
      conflictsKept: new Set(),
      introducedPassports: [],
      provenanceIncomplete: false,
    };
  }
  const batches = await ctx.db
    .query("passengerImportOperationBatches")
    .withIndex("by_operationId", (q) => q.eq("operationId", operationId))
    .collect();
  return {
    conflictedRowIds: new Set(batches.flatMap((batch) => batch.conflictedRowIds ?? [])),
    conflictsKept: new Set(
      batches.flatMap((batch) => (batch.conflictedRowIds ? [batch.batchId] : []))
    ),
    introducedPassports: await currentIntroductions(
      batches.flatMap((batch) => batch.introducedPassports ?? [])
    ),
    provenanceIncomplete:
      operation.provenanceTracked !== true ||
      batches.some((batch) => batch.introducedPassports === undefined),
  };
}

/** The groups that these rows name and the Job Card does not have, with how many guests name each. */
async function groupsOfSheet(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  rows: PassengerImportRow[],
  scope: TravellerGroupScope
) {
  const guests = new Map<string, number>();
  for (const { importKind, travelBatchReference } of rows) {
    const name = importKind === "traveller" && travelBatchReference?.trim();
    if (name) {
      guests.set(name, (guests.get(name) ?? 0) + 1);
    }
  }
  const names = [...guests.keys()];
  if (names.length === 0) {
    return { groupsNotFound: [], groupsOnJobCard: [] };
  }
  const batches = await ctx.db
    .query("travelBatches")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .collect();
  return {
    groupsNotFound: names
      .filter((name) => !batches.some((batch) => isBatchNamed(batch, name)))
      .map((name) => ({ guests: guests.get(name) ?? 0, name })),
    groupsOnJobCard: batches
      .filter(({ _id }) => travellerInGroupScope(scope, { travelBatchId: _id }))
      .map(({ batchCode, destination, travelStartDate }) => ({
        code: batchCode,
        label: [batchCode, destination, travelStartDate].filter(Boolean).join(", "),
      })),
  };
}

export async function previewPassengerImportRowsHandler(
  ctx: QueryCtx,
  args: {
    access: PortalAccess;
    /** The batch the receipt of `conflictedRowIds` belongs to. */
    batchId?: string;
    /** Refused rows of an earlier receipt, for a batch from before the batches kept their own. */
    conflictedRowIds?: string[];
    earlierSourceDigests?: string[];
    /** The Job Card's guests, page by page (`listImportGuests`). Without them they are read here. */
    guestPages?: ImportGuest[][];
    jobCardId: Id<"jobCards">;
    /** The operation whose introduced passports stay refused for other names. */
    operationId?: Id<"passengerImportOperations">;
    /** The numbers on the rows of the same sheet that come in other batches. */
    otherPassportNumbers?: SheetPassportNumber[];
    /** The rows of those batches that share a name with a row here. */
    otherRows?: Infer<typeof sheetMateValidator>[];
    rows: PassengerImportRow[];
    /** The sheet's digest, to find the operation the same sheet already started. */
    sourceDigest?: string;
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
  const { job, scope } = await requireWritableJob(ctx, args.access, jobCardId);
  const operationId = await previewOperationId(ctx, args.access, jobCardId, args);
  const { conflictedRowIds, conflictsKept, introducedPassports, provenanceIncomplete } =
    await introducedPassportsOf(ctx, args.access, operationId, jobCardId);
  // A receipt is only written at the end of a run, so the batch knows better which row is still refused.
  const fromReceipt = conflictsKept.has(args.batchId ?? "") ? [] : (args.conflictedRowIds ?? []);
  const createConflictedRowIds = new Set([...conflictedRowIds, ...fromReceipt]);
  const index = args.guestPages
    ? guestIndexOf(ctx, args.guestPages)
    : await readGuestIndex(ctx, jobCardId, scope);
  const { guestsWithNumberOnSheet, matches } = await matchSheetRows(index, {
    conflictRowIds: createConflictedRowIds,
    introducedPassports,
    mates: args.otherRows ?? [],
    otherPassportNumbers: args.otherPassportNumbers ?? [],
    provenanceIncomplete,
    rows: args.rows,
  });
  const unopenedGuests = [...index.unopened];
  if (unopenedGuests.length > 0) {
    return { guestsWithNumberOnSheet: [], roomSummary: {}, rows: [], unopenedGuests };
  }
  const [removed, groups] = await Promise.all([
    removedRows(
      ctx,
      jobCardId,
      args.rows.filter((_row, position) => !(matches[position].match || matches[position].refusal))
    ),
    groupsOfSheet(ctx, jobCardId, args.rows, scope),
  ]);
  const results = await Promise.all(
    args.rows.map(async (row, position) => {
      const { basis, match, note, refusal, sameNameTravellerIds } = matches[position];
      const removedAt = removed.get(row.id);
      const isRemoved = removedAt !== undefined;
      const guest = {
        basis,
        id: row.id,
        ...propertiesWhen(isRemoved, () => ({ isRemoved })),
        sameNameTravellerIds,
        travellerId: match?._id ?? null,
        travellerName: match?.fullName ?? "",
      };
      if (refusal) {
        return { ...guest, action: "refuse" as const, message: refusal };
      }
      if (isRemoved && !row.choice?.addRemoved) {
        return {
          ...guest,
          action: "refuse" as const,
          message: removedGuestMessage(removedAt),
          saved: await savedByNewRow(ctx, jobCardId, row),
        };
      }
      const [stored, passport] = match
        ? await Promise.all([ctx.db.get("travellers", match._id), index.passportOf(match._id)])
        : [null, null];
      if (!stored) {
        return {
          ...guest,
          action: "create" as const,
          saved: await savedByNewRow(ctx, jobCardId, row),
          ...propertiesWhen(note, () => ({ message: note })),
        };
      }
      const update = await previewUpdate(ctx, row, stored, job, passport);
      const message = [note, update.message].filter(Boolean).join(" ");
      return {
        ...guest,
        action: "update" as const,
        check: update.check,
        ...propertiesWhen(update.changes.length > 0, () => ({ changes: update.changes })),
        ...propertiesWhen(update.differences.length > 0, () => ({
          differences: update.differences,
        })),
        ...propertiesWhen(!update.isNews, () => ({ isUnchanged: true })),
        ...propertiesWhen(message, () => ({ message })),
        saved: update.saved,
      };
    })
  );
  return {
    ...groups,
    guestsWithNumberOnSheet,
    roomSummary: summarizeRoomTypesFromRows(
      results.flatMap((row) =>
        "saved" in row && row.action !== "refuse" ? [{ roomType: row.saved.roomType }] : []
      )
    ),
    rows: results,
  };
}

function matchDecisionOf(args: {
  expectedTravellerId?: Id<"travellers">;
  matchDecision?: PassengerImportMatchDecision;
}): PassengerImportMatchDecision | null {
  const { expectedTravellerId, matchDecision } = args;
  if (matchDecision) {
    if (matchDecision.action === "create") {
      if (expectedTravellerId) {
        throw new ConvexError("Passenger import match decision conflicts with its traveller");
      }
      return matchDecision;
    }
    if (expectedTravellerId && expectedTravellerId !== matchDecision.travellerId) {
      throw new ConvexError("Passenger import match decision conflicts with its traveller");
    }
    return matchDecision;
  }
  return expectedTravellerId ? { action: "update", travellerId: expectedTravellerId } : null;
}

async function rawPassportMatch(
  ctx: MutationCtx,
  args: {
    introducedPassports: readonly IntroducedPassport[];
    jobCardId: Id<"jobCards">;
    row: PassengerImportRow;
  }
) {
  const { introducedPassports, jobCardId, row } = args;
  const passports = (
    await Promise.all(
      passportHashesOf(row).map((passportHash) =>
        ctx.db
          .query("passportDetails")
          .withIndex("by_passportNumberHash", (q) => q.eq("passportNumberHash", passportHash))
          .collect()
      )
    )
  ).flat();
  const travellers = await Promise.all(
    passports.map((passport) => ctx.db.get("travellers", passport.travellerId))
  );
  const seen = new Set<Id<"travellers">>();
  const holders: Doc<"travellers">[] = [];
  for (const traveller of travellers) {
    if (
      !traveller ||
      String(traveller.jobCardId) !== String(jobCardId) ||
      seen.has(traveller._id) ||
      wasIntroducedForName(introducedPassports, traveller, row, row)
    ) {
      continue;
    }
    seen.add(traveller._id);
    holders.push(traveller);
  }
  return numberMatchOf(holders, row);
}

/**
 * The guest saved with the row's import key. Several have it only when something went wrong, and
 * then staff must say which one is meant, unless one is outside the caller's group: that is refused
 * without telling that there are more.
 */
async function importKeyMatch(
  ctx: MutationCtx,
  {
    jobCardId,
    row,
    scope,
  }: { jobCardId: Id<"jobCards">; row: PassengerImportRow; scope: TravellerGroupScope }
) {
  const found = await Promise.all(
    importKeysOf(row).map((importKey) =>
      ctx.db
        .query("travellers")
        .withIndex("by_jobCardId_importKey", (q) =>
          q.eq("jobCardId", jobCardId).eq("importKey", importKey)
        )
        .take(2)
    )
  );
  const holders = found.flat();
  const outside = holders.find((holder) => !travellerInGroupScope(scope, holder));
  if (holders.length > 1 && !outside) {
    throw new ConvexError(SAME_NAME_GUESTS_MESSAGE);
  }
  return outside ?? holders[0] ?? null;
}

function provenanceRefusesMatch(
  provenanceIncomplete: boolean,
  row: PassengerImportRow,
  holder: Doc<"travellers">
) {
  return provenanceIncomplete && Boolean(row.passportNumberHash) && !sameTravellerName(holder, row);
}

function assertKnownProvenance(
  provenanceIncomplete: boolean,
  row: PassengerImportRow,
  holder: Doc<"travellers">
) {
  if (provenanceRefusesMatch(provenanceIncomplete, row, holder)) {
    throw new ConvexError(IMPORT_PROVENANCE_INCOMPLETE_MESSAGE);
  }
}

async function resolveCreateTravellerMatch(
  ctx: MutationCtx,
  args: {
    access: PortalAccess;
    introducedPassports: readonly IntroducedPassport[];
    job: Doc<"jobCards">;
    jobCardId: Id<"jobCards">;
    operationBatch?: PassengerImportOperationBatch;
    provenanceIncomplete: boolean;
    row: PassengerImportRow;
    scope: TravellerGroupScope;
  }
): Promise<Doc<"travellers"> | null | { conflictMessage: string }> {
  const {
    access,
    introducedPassports,
    job,
    jobCardId,
    operationBatch,
    provenanceIncomplete,
    row,
    scope,
  } = args;
  // An explicit create refuses a same-Job-Card holder the caller's group cannot see, and never
  // updates a holder that appeared inside its group after the preview.
  const rawMatch = await rawPassportMatch(ctx, { introducedPassports, jobCardId, row });
  const holder = rawMatch ?? (await importKeyMatch(ctx, { jobCardId, row, scope }));
  if (!holder) {
    return null;
  }
  if (!travellerInGroupScope(scope, holder)) {
    return holder;
  }
  if (rawMatch) {
    assertKnownProvenance(provenanceIncomplete, row, rawMatch);
  }
  if (await rowRepeatsGuest(ctx, row, holder, job)) {
    return holder;
  }
  if (operationBatch) {
    await recordConflictedRow(ctx, {
      access,
      jobCardId,
      operationBatch,
      rowId: row.id,
    });
    return { conflictMessage: IMPORT_CONFLICT_MESSAGE };
  }
  throw new ConvexError(IMPORT_CONFLICT_MESSAGE);
}

async function resolveLegacyTravellerMatch(
  ctx: MutationCtx,
  args: {
    introducedPassports: readonly IntroducedPassport[];
    jobCardId: Id<"jobCards">;
    provenanceIncomplete: boolean;
    row: PassengerImportRow;
    scope: TravellerGroupScope;
  }
) {
  const { introducedPassports, jobCardId, provenanceIncomplete, row, scope } = args;
  const index = await readGuestIndex(ctx, jobCardId, scope);
  const holder = numberMatchOf(await guestsByNumber(index, introducedPassports)(row, row), row);
  const inScopeMatch = holder && (await ctx.db.get("travellers", holder._id));
  if (inScopeMatch) {
    assertKnownProvenance(provenanceIncomplete, row, inScopeMatch);
    return inScopeMatch;
  }
  const rawMatch = await rawPassportMatch(ctx, { introducedPassports, jobCardId, row });
  if (!rawMatch) {
    return await importKeyMatch(ctx, { jobCardId, row, scope });
  }
  if (travellerInGroupScope(scope, rawMatch)) {
    assertKnownProvenance(provenanceIncomplete, row, rawMatch);
  }
  return rawMatch;
}

async function resolveBoundedTravellerMatch(
  ctx: MutationCtx,
  args: {
    access: PortalAccess;
    decision: PassengerImportMatchDecision | null;
    job: Doc<"jobCards">;
    jobCardId: Id<"jobCards">;
    operationBatch?: PassengerImportOperationBatch;
    row: PassengerImportRow;
    scope: TravellerGroupScope;
  }
) {
  const { access, decision, job, jobCardId, operationBatch, row, scope } = args;
  const { introducedPassports, provenanceIncomplete } = await introducedPassportsOf(
    ctx,
    access,
    operationBatch?.operationId ?? null,
    jobCardId
  );
  if (decision?.action === "update") {
    const expected = await ctx.db.get("travellers", decision.travellerId);
    if (!(expected && String(expected.jobCardId) === String(jobCardId))) {
      throw new ConvexError(
        "This guest left the Job Card while the sheet was being saved, so the row was not saved. Import the sheet again."
      );
    }
    if (
      provenanceRefusesMatch(provenanceIncomplete, row, expected) &&
      (await travellerHeldPassportNumber(ctx, expected._id, row))
    ) {
      throw new ConvexError(IMPORT_PROVENANCE_INCOMPLETE_MESSAGE);
    }
    return expected;
  }
  const matchArgs = { introducedPassports, jobCardId, provenanceIncomplete, row, scope };
  return decision?.action === "create"
    ? await resolveCreateTravellerMatch(ctx, {
        ...matchArgs,
        access,
        job,
        ...propertiesWhen(operationBatch, () => ({ operationBatch })),
      })
    : await resolveLegacyTravellerMatch(ctx, matchArgs);
}

async function travellerHeldPassportNumber(
  ctx: MutationCtx,
  travellerId: Id<"travellers">,
  row: PassengerImportRow
) {
  if (!row.passportNumberHash) {
    return false;
  }
  const details = await passportDetailsOf(ctx, travellerId);
  if (!details) {
    return false;
  }
  if ((await currentNumberHash(details.passportNumberHash)) === row.passportNumberHash) {
    return true;
  }
  const lastFours = new Set(storedLastFours(row.passportLastFour ?? ""));
  const possible =
    !(details.passportNumberHash && details.lastFour) ||
    (details.lastFour !== undefined && lastFours.has(details.lastFour));
  return possible && (await payloadNumberHash(details.encryptedPayload)) === row.passportNumberHash;
}

async function heldPassportNumberBeforeCommit(
  ctx: MutationCtx,
  args: {
    match: Doc<"travellers"> | null;
    operationBatch?: PassengerImportOperationBatch;
    row: PassengerImportRow;
  }
) {
  const { match, operationBatch, row } = args;
  return operationBatch && row.passportNumberHash && match
    ? await travellerHeldPassportNumber(ctx, match._id, row)
    : false;
}

function isConflictMatch(
  match: Doc<"travellers"> | null | { conflictMessage: string }
): match is { conflictMessage: string } {
  return match !== null && "conflictMessage" in match;
}

async function claimedOperationBatch(
  ctx: MutationCtx,
  args: {
    access: PortalAccess;
    jobCardId: Id<"jobCards">;
    operationBatch: PassengerImportOperationBatch;
  }
) {
  const { access, jobCardId, operationBatch } = args;
  const { batchId, batchIndex, operationId } = operationBatch;
  const operation = await ctx.db.get("passengerImportOperations", operationId);
  const initiatedBy = access.authUserId ?? access.email;
  if (
    !operation ||
    String(operation.jobCardId) !== String(jobCardId) ||
    operation.initiatedBy !== initiatedBy
  ) {
    throw new ConvexError("Passenger import operation does not match the selected Job Card");
  }
  if (!Number.isSafeInteger(batchIndex) || batchIndex < 0) {
    throw new ConvexError("Invalid passenger import batch position");
  }
  let batch = await ctx.db
    .query("passengerImportOperationBatches")
    .withIndex("by_operationId_batchIndex", (q) =>
      q.eq("operationId", operationId).eq("batchIndex", batchIndex)
    )
    .unique();
  if (!batch) {
    const legacyBatches = await ctx.db
      .query("passengerImportOperationBatches")
      .withIndex("by_operationId", (q) => q.eq("operationId", operationId))
      .collect();
    batch =
      legacyBatches.find(
        (candidate) =>
          (candidate.batchIndex ?? batchIndexFromServerId(candidate.batchId)) === batchIndex
      ) ?? null;
  }
  if (!batch || batch.batchId !== batchId || batch.operationId !== operationId) {
    throw new ConvexError("Passenger import batch position was not claimed");
  }
  return { batch, operation };
}

async function recordIntroducedPassport(
  ctx: MutationCtx,
  args: {
    access: PortalAccess;
    jobCardId: Id<"jobCards">;
    operationBatch: PassengerImportOperationBatch;
    passportNumberHash: string;
    passportNumberHashBefore?: string;
    travellerId: Id<"travellers">;
  }
) {
  const { access, jobCardId, operationBatch, passportNumberHash, travellerId } = args;
  const { batch, operation } = await claimedOperationBatch(ctx, {
    access,
    jobCardId,
    operationBatch,
  });
  const introducedPassports = mergeIntroducedPassports(batch.introducedPassports, [
    { passportNumberHash, travellerId },
  ]);
  await patchWithE2eOwnership(
    ctx,
    "passengerImportOperationBatches",
    batch._id,
    { introducedPassports },
    { authUserId: operation.initiatedBy }
  );
  const saved = batch.introducedPassports ?? [];
  if (introducedPassports.length > saved.length) {
    const kept = await oldValue(ctx, "batches", batch._id);
    const added = {
      passportNumberHash: args.passportNumberHashBefore ?? passportNumberHash,
      travellerId,
    };
    await keepOldValue(ctx, "batches", batch._id, {
      after: { batchId: batch.batchId, introducedPassports },
      before: {
        batchId: kept?.before.batchId ?? batch.batchId,
        introducedPassports: [...(kept?.before.introducedPassports ?? saved), added],
      },
    });
  }
  if (batch.introducedPassports === undefined) {
    await patchWithE2eOwnership(
      ctx,
      "passengerImportOperations",
      operationBatch.operationId,
      { provenanceTracked: false },
      { authUserId: operation.initiatedBy }
    );
  }
}

/** Keeps a create-conflicted row refused on retry until its conflict is resolved. */
async function recordConflictedRow(
  ctx: MutationCtx,
  args: {
    access: PortalAccess;
    jobCardId: Id<"jobCards">;
    operationBatch: PassengerImportOperationBatch;
    rowId: string;
  }
) {
  const { access, jobCardId, operationBatch, rowId } = args;
  const { batch, operation } = await claimedOperationBatch(ctx, {
    access,
    jobCardId,
    operationBatch,
  });
  const conflictedRowIds = batch.conflictedRowIds ?? [];
  if (conflictedRowIds.includes(rowId)) {
    return;
  }
  await patchWithE2eOwnership(
    ctx,
    "passengerImportOperationBatches",
    batch._id,
    { conflictedRowIds: [...conflictedRowIds, rowId] },
    { authUserId: operation.initiatedBy }
  );
}

/** Says so when somebody else's upload added this very guest after the preview. */
function rowResultsOf<Row extends { message?: string }>(
  rowResults: Row[],
  decision: PassengerImportMatchDecision | null,
  match: Doc<"travellers"> | null
): Row[] {
  return decision?.action === "create" && match
    ? rowResults.map((row) => ({ ...row, message: row.message ?? ALREADY_THERE_MESSAGE }))
    : rowResults;
}

/**
 * Lets go of a refusal in the transaction that saves its row. Left to the batch result, a crash
 * before that would make the retry refuse the row for the guest it has just saved itself.
 */
async function forgetConflictedRow(
  ctx: MutationCtx,
  args: Parameters<typeof recordConflictedRow>[1]
) {
  const { access, jobCardId, operationBatch, rowId } = args;
  const { batch, operation } = await claimedOperationBatch(ctx, {
    access,
    jobCardId,
    operationBatch,
  });
  if (!batch.conflictedRowIds?.includes(rowId)) {
    return;
  }
  await patchWithE2eOwnership(
    ctx,
    "passengerImportOperationBatches",
    batch._id,
    { conflictedRowIds: batch.conflictedRowIds.filter((id) => id !== rowId) },
    { authUserId: operation.initiatedBy }
  );
}

/** What the save looks its one guest up in: what the preview decided is what is saved. */
function matchIndexOf(
  row: PassengerImportRow,
  match: Doc<"travellers"> | null,
  decision: PassengerImportMatchDecision | null
) {
  const matchIndex = {
    byImportKey: new Map<string, Doc<"travellers">>(),
    byNormalizedName: new Map<string, Doc<"travellers">>(),
    byPassportHash: new Map<string, Doc<"travellers">>(),
  };
  if (match) {
    if (match.importKey) {
      matchIndex.byImportKey.set(match.importKey, match);
    }
    // What the preview decided is what is saved, also for a guest whose name gets another part.
    if (decision?.action === "update" || fitsByNameParts(row, match)) {
      matchIndex.byImportKey.set(row.importKey, match);
    }
    matchIndex.byNormalizedName.set(fullNameKey(match), match);
    if (row.passportNumberHash) {
      matchIndex.byPassportHash.set(row.passportNumberHash, match);
    }
  }
  return matchIndex;
}

/**
 * Saves one row. When the row changes only some of the guest's saved passport details, nothing is
 * written and the saved payload comes back: the action merges the two and sends the row again with
 * `mergedPassportPayload`. When the row commits for an operation batch, its introduced-passport
 * provenance is written in the same transaction as the traveller and passport. A create conflict
 * on an operation batch records the refused row on the batch in the same transaction and returns
 * its message instead of writing the row.
 */
export async function commitPassengerImportRowHandler(
  ctx: MutationCtx,
  args: {
    access: PortalAccess;
    expectedTravellerId?: Id<"travellers">;
    initialPnrSeats?: ReadonlyArray<{ pnrCode: string; seatCount: number }>;
    jobCardId: Id<"jobCards">;
    matchDecision?: PassengerImportMatchDecision;
    mergedPassportPayload?: string;
    operationBatch?: PassengerImportOperationBatch;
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
  const decision = matchDecisionOf(args);
  const match = await resolveBoundedTravellerMatch(ctx, {
    access: args.access,
    decision,
    job,
    jobCardId,
    operationBatch: args.operationBatch,
    row: args.row,
    scope,
  });
  if (isConflictMatch(match)) {
    return match;
  }
  const heldPassportNumberBefore = await heldPassportNumberBeforeCommit(ctx, {
    match,
    operationBatch: args.operationBatch,
    row: args.row,
  });
  const matchIndex = matchIndexOf(args.row, match, decision);
  let result: Awaited<ReturnType<typeof processImportRows>>;
  try {
    result = await processImportRows(ctx, {
      access: args.access,
      failFast: true,
      initialPnrSeats: args.initialPnrSeats,
      job,
      jobCardId,
      matchIndex,
      mergedPassportPayload: args.mergedPassportPayload,
      rows: [args.row],
      scope,
    });
  } catch (error) {
    // Both are thrown before the row's first write, so there is nothing to undo.
    if (error instanceof PassportMergeNeeded) {
      return { mergePassportWith: error.storedPayload };
    }
    if (error instanceof ChangedSinceCheck) {
      return { changedSinceCheck: error.message };
    }
    throw error;
  }
  const [travellerId] = result.committedTravellerIds;
  if (!travellerId) {
    throw new ConvexError("Passenger import row did not commit");
  }
  if (args.operationBatch) {
    await forgetConflictedRow(ctx, {
      access: args.access,
      jobCardId,
      operationBatch: args.operationBatch,
      rowId: args.row.id,
    });
  }
  if (
    args.operationBatch &&
    args.row.passportNumberHash &&
    (result.created === 1 || (result.updated === 1 && !heldPassportNumberBefore))
  ) {
    await recordIntroducedPassport(ctx, {
      access: args.access,
      jobCardId,
      operationBatch: args.operationBatch,
      passportNumberHash: args.row.passportNumberHash,
      passportNumberHashBefore: numberHashOfBefore(args.row),
      travellerId,
    });
  }
  const { committedTravellerIds: _committedTravellerIds, ...publicResult } = result;
  return {
    ...publicResult,
    rowResults: rowResultsOf(result.rowResults, decision, match),
    travellerId,
  };
}
