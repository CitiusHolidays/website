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
  IMPORT_CONFLICT_MESSAGE,
  IMPORT_PROVENANCE_INCOMPLETE_MESSAGE,
  passportHashesOf,
  SAME_NAME_GUESTS_MESSAGE,
} from "./importWorkerPolicy";
import type { PortalAccess } from "./lib";
import { patchWithE2eOwnership } from "./lib/e2eOwnership";
import { storedLastFours } from "./lib/passportFields";
import {
  fullNameKey,
  sameTravellerName,
  sharedNameKeys,
  type TravellerNames,
} from "./lib/travellerNames";
import { type IntroducedPassport, mergeIntroducedPassports } from "./passengerImportOperations";
import { batchIndexFromServerId } from "./passengerImportReceipts";
import { canManagePassengerKinds } from "./passengerKindPolicy";
import { passportDetailsOf, payloadNumberHash } from "./passportDetailsWrite";
import {
  requireWritableJob,
  type TravellerGroupScope,
  travellerInGroupScope,
} from "./tourManagerGroupScope";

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

/** A passport number on the sheet: the hashes it may be stored under, and its last four. */
export const sheetPassportNumberValidator = v.object({
  passportLastFour: v.optional(v.string()),
  passportNumberHash: v.optional(v.string()),
  passportNumberSpacedHash: v.optional(v.string()),
});
type SheetPassportNumber = Infer<typeof sheetPassportNumberValidator>;

function wasIntroducedForName(
  introducedPassports: readonly IntroducedPassport[],
  holder: Doc<"travellers">,
  passportNumberHash: string | undefined,
  names: TravellerNames
) {
  return (
    passportNumberHash !== undefined &&
    introducedPassports.some(
      (introduced) =>
        introduced.travellerId === holder._id &&
        introduced.passportNumberHash === passportNumberHash
    ) &&
    !sameTravellerName(holder, names)
  );
}

/**
 * Finds every guest holding a passport number. A record from before numbers were hashed without
 * their spaces tells its number only when it is opened, so those that could have it are, once
 * each. A number this import operation gave a guest of another name does not make them this row's
 * guest, so staff still have to correct the Job Card for the row to go through. A known holder
 * with the row's name already settles the row, so legacy records stay unopened.
 */
interface PassportNumberReader {
  holdsAnyOf: (
    saved: Doc<"passportDetails">,
    numbers: readonly SheetPassportNumber[]
  ) => Promise<boolean>;
  openedHash: (saved: Doc<"passportDetails">) => Promise<string | undefined>;
}

function sheetPassportFacts(numbers: readonly SheetPassportNumber[]) {
  const hashes = new Set<string>();
  const lastFours = new Set<string>();
  for (const number of numbers) {
    if (!number.passportNumberHash) {
      continue;
    }
    hashes.add(number.passportNumberHash);
    if (number.passportNumberSpacedHash) {
      hashes.add(number.passportNumberSpacedHash);
    }
    for (const lastFour of storedLastFours(number.passportLastFour ?? "")) {
      lastFours.add(lastFour);
    }
  }
  return { hashes, lastFours };
}

function passportNumberReader(): PassportNumberReader {
  const opened = new Map<Id<"travellers">, Promise<string | undefined>>();
  const openedHash = ({ encryptedPayload, travellerId }: Doc<"passportDetails">) => {
    const hash = opened.get(travellerId) ?? payloadNumberHash(encryptedPayload);
    opened.set(travellerId, hash);
    return hash;
  };
  const holdsAnyOf = async (
    saved: Doc<"passportDetails">,
    numbers: readonly SheetPassportNumber[]
  ) => {
    const { hashes, lastFours } = sheetPassportFacts(numbers);
    if (hashes.size === 0) {
      return false;
    }
    if (saved.passportNumberHash && hashes.has(saved.passportNumberHash)) {
      return true;
    }
    const possible = !(saved.passportNumberHash && saved.lastFour) || lastFours.has(saved.lastFour);
    return possible && hashes.has((await openedHash(saved)) ?? "");
  };
  return { holdsAnyOf, openedHash };
}

function guestsByNumber(
  index: GuestIndex,
  introducedPassports: readonly IntroducedPassport[],
  reader: PassportNumberReader = passportNumberReader()
) {
  const { openedHash } = reader;
  const knownHolders = (number: SheetPassportNumber) => {
    const holders: Doc<"travellers">[] = [];
    for (const passportHash of passportHashesOf(number)) {
      holders.push(...(index.byPassportHash.get(passportHash) ?? []));
    }
    return holders;
  };
  const legacyHolders = async (number: SheetPassportNumber) => {
    const { passportLastFour, passportNumberHash } = number;
    if (!passportNumberHash) {
      return [];
    }
    const lastFours = new Set(storedLastFours(passportLastFour ?? ""));
    const possible = [...index.passports.values()].filter(
      (saved) => !(saved.passportNumberHash && saved.lastFour) || lastFours.has(saved.lastFour)
    );
    const hashes = await Promise.all(possible.map(openedHash));
    return possible.flatMap((saved, position) => {
      const holder = index.byId.get(saved.travellerId);
      return hashes[position] === passportNumberHash && holder ? [holder] : [];
    });
  };
  return async (number: SheetPassportNumber, names?: TravellerNames) => {
    const { passportNumberHash } = number;
    const known = knownHolders(number);
    const eligible = (holder: Doc<"travellers">) =>
      names === undefined ||
      !wasIntroducedForName(introducedPassports, holder, passportNumberHash, names);
    const eligibleKnown = [...new Map(known.map((holder) => [holder._id, holder])).values()].filter(
      eligible
    );
    if (names !== undefined && eligibleKnown.some((holder) => sameTravellerName(holder, names))) {
      return eligibleKnown;
    }
    const legacy = await legacyHolders(number);
    const holders = new Map<Id<"travellers">, Doc<"travellers">>();
    for (const holder of [...known, ...legacy]) {
      holders.set(holder._id, holder);
    }
    return [...holders.values()].filter(eligible);
  };
}

/** The guest a row's number means when several guests hold it, preferring the one with its name. */
function numberMatchOf(holders: readonly Doc<"travellers">[], row: PassengerImportRow) {
  return holders.find((holder) => sameTravellerName(holder, row)) ?? holders[0] ?? null;
}

/** The import operation a preview belongs to: the given one, or the sheet's earlier operation. */
async function previewOperationId(
  ctx: QueryCtx,
  access: PortalAccess,
  jobCardId: Id<"jobCards">,
  args: { operationId?: Id<"passengerImportOperations">; sourceDigest?: string }
) {
  if (args.operationId) {
    return args.operationId;
  }
  const { sourceDigest } = args;
  if (!sourceDigest) {
    return null;
  }
  const initiatedBy = access.authUserId ?? access.email;
  const operation = await ctx.db
    .query("passengerImportOperations")
    .withIndex("by_initiatedBy_jobCardId_sourceDigest", (q) =>
      q.eq("initiatedBy", initiatedBy).eq("jobCardId", jobCardId).eq("sourceDigest", sourceDigest)
    )
    .unique();
  return operation?._id ?? null;
}

interface OperationProvenance {
  conflictedRowIds: Set<string>;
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
    introducedPassports: batches.flatMap((batch) => batch.introducedPassports ?? []),
    provenanceIncomplete:
      operation.provenanceTracked !== true ||
      batches.some((batch) => batch.introducedPassports === undefined),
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

function candidateGuestIdsOfRow(index: GuestIndex, row: PassengerImportRow) {
  const keyed = isNameOnlyKey(row) ? undefined : index.byImportKey.get(row.importKey);
  const { match: byName, named } = guestsOfName(index, row);
  const candidates = new Set<Id<"travellers">>();
  if (keyed) {
    candidates.add(keyed._id);
  }
  if (byName) {
    candidates.add(byName._id);
  }
  for (const id of named) {
    candidates.add(id);
  }
  return candidates;
}

/** The guest a row means and how they were found, or why nobody can tell. */
function guestOfRow(
  index: GuestIndex,
  row: PassengerImportRow,
  byNumber: Doc<"travellers"> | null,
  onOtherRows: Set<Id<"travellers">>,
  provenanceIncomplete: boolean,
  createConflicted: boolean
) {
  const keyed = isNameOnlyKey(row) ? undefined : index.byImportKey.get(row.importKey);
  const { match: byName, named } = guestsOfName(index, row);
  const found = byNumber ?? keyed;
  const match = found ?? byName;
  let refusal: string | undefined;
  if (createConflicted && match) {
    refusal = IMPORT_CONFLICT_MESSAGE;
  } else if (
    provenanceIncomplete &&
    byNumber &&
    row.passportNumberHash &&
    !sameTravellerName(byNumber, row)
  ) {
    refusal = IMPORT_PROVENANCE_INCOMPLETE_MESSAGE;
  } else if (!found && named.length > 1) {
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
    /** Rows refused as create conflicts before their operation batch recorded them. */
    conflictedRowIds?: string[];
    jobCardId: Id<"jobCards">;
    /** The operation whose introduced passports stay refused for other names. */
    operationId?: Id<"passengerImportOperations">;
    /** The numbers on the rows of the same sheet that come in other batches. */
    otherPassportNumbers?: SheetPassportNumber[];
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
  const { scope } = await requireWritableJob(ctx, args.access, jobCardId);
  const operationId = await previewOperationId(ctx, args.access, jobCardId, args);
  const { conflictedRowIds, introducedPassports, provenanceIncomplete } =
    await introducedPassportsOf(ctx, args.access, operationId, jobCardId);
  const createConflictedRowIds = new Set([...conflictedRowIds, ...(args.conflictedRowIds ?? [])]);
  const index = await buildGuestIndex(ctx, jobCardId, scope);
  const passportNumbers = passportNumberReader();
  const guestByNumber = guestsByNumber(index, introducedPassports, passportNumbers);
  const [numberHolders, otherNumberHolders] = await Promise.all([
    Promise.all(args.rows.map((row) => guestByNumber(row, row))),
    Promise.all((args.otherPassportNumbers ?? []).map((number) => guestByNumber(number))),
  ]);
  const guestsWithNumberOnSheet = new Set(
    [...numberHolders.flat(), ...otherNumberHolders.flat()].map((guest) => guest._id)
  );
  const weakCandidates = new Set<Id<"travellers">>();
  for (const [position, row] of args.rows.entries()) {
    if (!row.passportNumberHash || numberMatchOf(numberHolders[position] ?? [], row)) {
      continue;
    }
    for (const candidate of candidateGuestIdsOfRow(index, row)) {
      if (!guestsWithNumberOnSheet.has(candidate)) {
        weakCandidates.add(candidate);
      }
    }
  }
  if (weakCandidates.size > 0) {
    const sheetNumbers: SheetPassportNumber[] = [
      ...args.rows.map(({ passportLastFour, passportNumberHash, passportNumberSpacedHash }) => ({
        passportLastFour,
        passportNumberHash,
        passportNumberSpacedHash,
      })),
      ...(args.otherPassportNumbers ?? []),
    ];
    await Promise.all(
      [...weakCandidates].map(async (candidate) => {
        const saved = index.passports.get(candidate);
        if (saved && (await passportNumbers.holdsAnyOf(saved, sheetNumbers))) {
          guestsWithNumberOnSheet.add(candidate);
        }
      })
    );
  }
  const results = await Promise.all(
    args.rows.map(async (row, position) => {
      const { basis, match, refusal, sameNameTravellerIds } = guestOfRow(
        index,
        row,
        numberMatchOf(numberHolders[position] ?? [], row),
        guestsWithNumberOnSheet,
        provenanceIncomplete,
        createConflictedRowIds.has(row.id)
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
      (row.passportNumberHash !== undefined &&
        wasIntroducedForName(introducedPassports, traveller, row.passportNumberHash, row))
    ) {
      continue;
    }
    seen.add(traveller._id);
    holders.push(traveller);
  }
  return numberMatchOf(holders, row);
}

async function importKeyMatch(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  row: PassengerImportRow
) {
  return await ctx.db
    .query("travellers")
    .withIndex("by_jobCardId_importKey", (q) =>
      q.eq("jobCardId", jobCardId).eq("importKey", row.importKey)
    )
    .unique();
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
    jobCardId,
    operationBatch,
    provenanceIncomplete,
    row,
    scope,
  } = args;
  // An explicit create refuses a same-Job-Card holder the caller's group cannot see, and never
  // updates a holder that appeared inside its group after the preview.
  const rawMatch = await rawPassportMatch(ctx, { introducedPassports, jobCardId, row });
  const holder = rawMatch ?? (await importKeyMatch(ctx, jobCardId, row));
  if (!holder) {
    return null;
  }
  if (!travellerInGroupScope(scope, holder)) {
    return holder;
  }
  if (rawMatch) {
    assertKnownProvenance(provenanceIncomplete, row, rawMatch);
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
  const index = await buildGuestIndex(ctx, jobCardId, scope);
  const holders = await guestsByNumber(index, introducedPassports)(row, row);
  const inScopeMatch = numberMatchOf(holders, row);
  if (inScopeMatch) {
    assertKnownProvenance(provenanceIncomplete, row, inScopeMatch);
    return inScopeMatch;
  }
  const rawMatch = await rawPassportMatch(ctx, { introducedPassports, jobCardId, row });
  if (!rawMatch) {
    return await importKeyMatch(ctx, jobCardId, row);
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
    jobCardId: Id<"jobCards">;
    operationBatch?: PassengerImportOperationBatch;
    row: PassengerImportRow;
    scope: TravellerGroupScope;
  }
) {
  const { access, decision, jobCardId, operationBatch, row, scope } = args;
  const { introducedPassports, provenanceIncomplete } = await introducedPassportsOf(
    ctx,
    access,
    operationBatch?.operationId ?? null,
    jobCardId
  );
  if (decision?.action === "update") {
    const expected = await ctx.db.get("travellers", decision.travellerId);
    if (!(expected && String(expected.jobCardId) === String(jobCardId))) {
      throw new ConvexError("Passenger import match no longer belongs to the selected Job Card");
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
  if (details.passportNumberHash === row.passportNumberHash) {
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
      travellerId,
    });
  }
  const { committedTravellerIds: _committedTravellerIds, ...publicResult } = result;
  return { ...publicResult, travellerId };
}
