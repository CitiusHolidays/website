"use node";

import { createHash } from "node:crypto";
import { makeFunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { mergePassportPayloads } from "../lib/encryption";
import { propertiesWhen } from "../lib/runtimeValues";
import { passengerImportBatchCount, passengerImportBatchRowCount } from "./importBatchPolicy";
import {
  chunkRows,
  IMPORT_BATCH_SIZE,
  type InternalPassengerImportRow,
  mergeRoomSummaries,
  type PublicPassengerImportRow,
  preparePassengerRows,
  sheetPassportNumbers,
} from "./importRows";
import {
  classifyImportError,
  GUEST_ON_ANOTHER_ROW_MESSAGE,
  IMPORT_CONFLICT_MESSAGE,
  type ImportBatchResult,
  passportHashesOf,
  publicImportErrorMessage,
  resumeImportBatch,
  rowIndexOf,
  SAME_NAME_GUESTS_MESSAGE,
  stableImportBatchId,
  summarizeImportBatchResults,
} from "./importWorkerPolicy";
import type { PortalAccess } from "./lib";
import { sameTravellerName, sharedNameKeys } from "./lib/travellerNames";
import type { RecordPassengerImportBatchArgs } from "./passengerImportOperations";
import type {
  claimPassengerImportOperationBatchHandler,
  getPassengerImportBatchResultHandler,
} from "./passengerImportReceipts";
import type {
  commitPassengerImportRowHandler,
  PassengerImportMatchDecision,
  PassengerImportOperationBatch,
  PassengerImportPreview,
} from "./passengerImportRows";

const SOURCE_DIGEST_PATTERN = /^[0-9a-f]{64}$/i;
const ACTIVE_BATCH_RETRY_INTERVAL_MS = 250;
const ACTIVE_BATCH_RETRY_LIMIT = 80;
/** A merge is asked for again only when someone changes the same passport in between. */
const PASSPORT_MERGE_ATTEMPTS = 4;
const PASSPORT_KEEPS_CHANGING_MESSAGE =
  "This guest's passport details changed while the row was saved. Retry the import.";

const recordPassengerImportOperationBatchRef = makeFunctionReference<
  "mutation",
  RecordPassengerImportBatchArgs,
  null
>("crm/imports:recordPassengerImportOperationBatch");
const beginPassengerImportOperationRef = makeFunctionReference<
  "mutation",
  {
    access: PortalAccess;
    batchTotal: number;
    importKinds: string[];
    jobCardId: Id<"jobCards">;
    sourceDigest: string;
    total: number;
  },
  Id<"passengerImportOperations">
>("crm/imports:beginPassengerImportOperation");
const resolveImportedGuardianLinksRef = makeFunctionReference<
  "mutation",
  { access: PortalAccess; jobCardId: Id<"jobCards"> },
  GuardianImportLinkResult
>("crm/imports:resolveImportedGuardianLinks");
const completePassengerImportOperationRef = makeFunctionReference<
  "mutation",
  { operationId: Id<"passengerImportOperations"> },
  null
>("crm/imports:completePassengerImportOperation");

interface PassengerImportOperationManifest {
  batchIndex: number;
  batchTotal: number;
  complete: boolean;
  importKinds: string[];
  sourceDigest: string;
  total: number;
}

export interface PassengerImportCommitArgs {
  jobCardId: Id<"jobCards">;
  operation?: PassengerImportOperationManifest;
  /** The passport numbers on the rows of the same sheet that come in other batches. */
  otherPassportNumbers?: string[];
  rows: PublicPassengerImportRow[];
}

type PassengerImportCommitSummary = ReturnType<typeof summarizeImportBatchResults>;
export interface GuardianImportLinkResult {
  linked: number;
  warnings: Array<{
    fullName: string;
    message: string;
    sourceRowNumber?: number;
    sourceSheet?: string;
    travellerId?: Id<"travellers">;
  }>;
}
export type PassengerImportCommitResult = PassengerImportCommitSummary & {
  batches: Array<{
    batchId: string;
    errors: Array<{ id: string; kind: "retryable" | "terminal"; message: string }>;
    status: string;
  }>;
  guardianLinks: GuardianImportLinkResult;
  operationId: Id<"passengerImportOperations">;
  total: number;
};

type PassengerRowCommit = Awaited<ReturnType<typeof commitPassengerImportRowHandler>>;
type CommittedPassengerRow = Extract<PassengerRowCommit, { travellerId: Id<"travellers"> }>;
type PassengerImportBatchClaim = Awaited<
  ReturnType<typeof claimPassengerImportOperationBatchHandler>
>;
type StoredPassengerImportBatch = Awaited<ReturnType<typeof getPassengerImportBatchResultHandler>>;

/**
 * What the batch knows about the Job Card's guests: what the preview found, kept up to date with
 * the rows it has committed since. Each row's preview match stays its own; only rows that previewed
 * with nobody can follow an earlier row of this batch by name or import key.
 */
interface RowMatchState {
  /** All same-batch guests by passport number, one entry per row that wrote one. */
  batchNumberMatches: Map<
    string,
    Array<{ row: InternalPassengerImportRow; travellerId: Id<"travellers"> }>
  >;
  byImportKey: Map<string, Id<"travellers">>;
  /** The guest each row means by its name alone. */
  meant: Map<string, Id<"travellers">>;
  /** Every guest each row can mean by its name; one row can name several. */
  named: Map<string, Set<Id<"travellers">>>;
  /** The guest the preview matched to each row by its own passport number. */
  numberMatches: Map<string, Id<"travellers">>;
  /** Why the preview refused a row. Nothing an earlier row of the batch does makes it safe. */
  refused: Map<string, string>;
  rows: InternalPassengerImportRow[];
  /** The guests whose own number was on the sheet and saved before this batch. */
  withNumberOnSheet: Set<Id<"travellers">>;
}

function matchStateFrom(
  preview: PassengerImportPreview,
  rows: InternalPassengerImportRow[]
): RowMatchState {
  const state: RowMatchState = {
    batchNumberMatches: new Map(),
    byImportKey: new Map(),
    meant: new Map(),
    named: new Map(),
    numberMatches: new Map(),
    refused: new Map(),
    rows,
    withNumberOnSheet: new Set(preview.guestsWithNumberOnSheet),
  };
  const rowById = new Map(rows.map((row) => [row.id, row]));
  for (const { action, basis, id, message, sameNameTravellerIds, travellerId } of preview.rows) {
    const row = rowById.get(id);
    if (!row) {
      continue;
    }
    state.named.set(id, new Set(sameNameTravellerIds));
    if (action === "refuse" && message) {
      state.refused.set(id, message);
    }
    if (!travellerId) {
      continue;
    }
    if (basis === "importKey") {
      state.byImportKey.set(row.importKey, travellerId);
    } else if (basis === "passport") {
      state.numberMatches.set(id, travellerId);
    } else {
      state.meant.set(id, travellerId);
    }
  }
  return state;
}

function operationKinds(rows: PublicPassengerImportRow[]) {
  return Array.from(new Set(rows.map((row) => String(row.importKind ?? "passenger")))).sort();
}

function assertOperationManifest(args: PassengerImportCommitArgs, kinds: string[]) {
  if (!args.operation) {
    return;
  }
  const { batchIndex, batchTotal, complete, importKinds, sourceDigest, total } = args.operation;
  const normalizedKinds = Array.from(new Set(importKinds.map(String))).sort();
  const normalizedKindSet = new Set(normalizedKinds);
  const valid =
    [batchIndex, batchTotal, total].every(Number.isSafeInteger) &&
    total >= 1 &&
    batchTotal === passengerImportBatchCount(total) &&
    batchIndex >= 0 &&
    batchIndex < batchTotal &&
    complete === (batchIndex === batchTotal - 1) &&
    args.rows.length === passengerImportBatchRowCount(total, batchIndex) &&
    SOURCE_DIGEST_PATTERN.test(sourceDigest) &&
    kinds.every((kind) => normalizedKindSet.has(kind));
  if (!valid) {
    throw new ConvexError("Invalid passenger import operation manifest");
  }
}

function assertPreparedRowIdentities(rows: InternalPassengerImportRow[]) {
  const rowIds = new Set<string>();
  const importKeys = new Set<string>();
  const sourcePositions = new Set<string>();
  for (const row of rows) {
    const rowId = row.id.trim();
    const importKey = row.importKey.trim();
    const sourceSheet = row.sourceSheet.trim();
    const sourcePosition = `${sourceSheet}:${row.sourceRowNumber}`;
    const identityIsValid =
      rowId &&
      importKey &&
      sourceSheet &&
      Number.isSafeInteger(row.sourceRowNumber) &&
      row.sourceRowNumber >= 1;
    const identityIsUnique = !(
      rowIds.has(rowId) ||
      importKeys.has(importKey) ||
      sourcePositions.has(sourcePosition)
    );
    if (!(identityIsValid && identityIsUnique)) {
      throw new ConvexError("Passenger import rows require unique row and source identities");
    }
    rowIds.add(rowId);
    importKeys.add(importKey);
    sourcePositions.add(sourcePosition);
  }
}

export function preparePassengerImportCommit(args: PassengerImportCommitArgs) {
  if (args.rows.length > IMPORT_BATCH_SIZE) {
    throw new ConvexError(`Passenger import batches cannot exceed ${IMPORT_BATCH_SIZE} rows`);
  }
  if (args.rows.length === 0) {
    throw new ConvexError("Passenger import requires at least one row");
  }
  const kinds = operationKinds(args.rows);
  assertOperationManifest(args, kinds);
  const preparedRows = preparePassengerRows(args.rows);
  assertPreparedRowIdentities(preparedRows);
  return { kinds, preparedRows };
}

function emptyBatchResult(batchId: string, accepted: number): ImportBatchResult {
  return {
    accepted,
    batchId,
    created: 0,
    errors: [],
    failed: 0,
    processed: 0,
    remaining: accepted,
    roomSummary: {},
    rowResults: [],
    status: "processing",
    updated: 0,
  };
}

/** The guests of this batch an earlier exact-name row gave this row's passport number. */
function batchNumberMatchIds(state: RowMatchState, row: InternalPassengerImportRow) {
  return new Set(
    passportHashesOf(row).flatMap((passportHash) =>
      (state.batchNumberMatches.get(passportHash) ?? [])
        .filter((candidate) => sameTravellerName(candidate.row, row))
        .map((candidate) => candidate.travellerId)
    )
  );
}

/**
 * The guest a row means, by number, by import key and then by name, as the preview found them or an
 * earlier row of the batch made them. Two kinds of row are refused, because the wrong guest could
 * lose their details: one that only its name ties to several guests, and one with a number nobody
 * has for a guest whose own number is on another row.
 */
function expectedTravellerId(state: RowMatchState, row: InternalPassengerImportRow) {
  const refusal = state.refused.get(row.id);
  if (refusal) {
    throw new ConvexError(refusal);
  }
  const previewNumber = state.numberMatches.get(row.id);
  if (previewNumber) {
    return previewNumber;
  }
  const batchNumberMatches = batchNumberMatchIds(state, row);
  if (batchNumberMatches.size === 1) {
    return [...batchNumberMatches][0];
  }
  const keyed = state.byImportKey.get(row.importKey);
  if (!keyed && (batchNumberMatches.size > 1 || (state.named.get(row.id)?.size ?? 0) > 1)) {
    throw new ConvexError(SAME_NAME_GUESTS_MESSAGE);
  }
  const match = keyed ?? state.meant.get(row.id);
  if (match && row.passportNumberHash && state.withNumberOnSheet.has(match)) {
    throw new ConvexError(GUEST_ON_ANOTHER_ROW_MESSAGE);
  }
  return match;
}

/** A committed row can add a guest or give one another name, which other rows then have too. */
function recordGuestName(
  state: RowMatchState,
  saved: InternalPassengerImportRow,
  travellerId: Id<"travellers">
) {
  const keys = sharedNameKeys(saved);
  for (const row of state.rows) {
    if ([...sharedNameKeys(row)].some((key) => keys.has(key))) {
      state.named.set(row.id, (state.named.get(row.id) ?? new Set()).add(travellerId));
    }
    if (sameTravellerName(row, saved)) {
      state.meant.set(row.id, travellerId);
    }
  }
}

function recordSuccessfulRow(
  state: RowMatchState,
  result: ImportBatchResult,
  row: InternalPassengerImportRow,
  rowResult: CommittedPassengerRow
) {
  result.created += rowResult.created;
  result.updated += rowResult.updated;
  result.processed += rowResult.processed;
  result.remaining -= rowResult.processed;
  result.rowResults = (result.rowResults ?? []).concat(rowResult.rowResults);
  result.roomSummary = mergeRoomSummaries(result.roomSummary, rowResult.roomSummary);
  recordGuestName(state, row, rowResult.travellerId);
  if (row.passportNumberHash) {
    const entry = { row, travellerId: rowResult.travellerId };
    for (const passportHash of passportHashesOf(row)) {
      state.batchNumberMatches.set(passportHash, [
        ...(state.batchNumberMatches.get(passportHash) ?? []),
        entry,
      ]);
    }
  }
}

function failedRowResult(row: InternalPassengerImportRow, message: string) {
  return {
    disposition: "failed" as const,
    fullName: row.fullName.trim(),
    // The report finds the row by the id it was sent with.
    id: row.id,
    message,
    sourceRowNumber: row.sourceRowNumber,
    sourceSheet: row.sourceSheet,
  };
}

function recordFailedRow(
  result: ImportBatchResult,
  batchId: string,
  rowIndex: number,
  row: InternalPassengerImportRow,
  cause: unknown
) {
  const kind = classifyImportError(cause);
  const message = publicImportErrorMessage(cause);
  const rowId = `${batchId}:row:${rowIndex}`;
  result.failed += 1;
  if (kind === "terminal") {
    result.processed += 1;
    result.remaining -= 1;
  }
  result.errors.push({ id: rowId, kind, message });
  result.rowResults = (result.rowResults ?? []).concat(failedRowResult(row, message));
}

/**
 * Commits one row, merging its passport details with the saved ones whenever the transaction finds
 * that the row changes only some of them.
 */
async function commitRow(
  ctx: ActionCtx,
  args: {
    access: PortalAccess;
    jobCardId: Id<"jobCards">;
    matchDecision: PassengerImportMatchDecision;
    operationBatch: PassengerImportOperationBatch;
    row: InternalPassengerImportRow;
  }
): Promise<CommittedPassengerRow> {
  let mergedPassportPayload: string | undefined;
  for (let attempt = 0; attempt < PASSPORT_MERGE_ATTEMPTS; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each attempt merges what the last one found.
    const result: PassengerRowCommit = await ctx.runMutation(
      internal.crm.imports.commitPassengerImportRow,
      { ...args, ...propertiesWhen(mergedPassportPayload, () => ({ mergedPassportPayload })) }
    );
    if ("conflictMessage" in result) {
      throw new ConvexError(result.conflictMessage);
    }
    if (result.mergePassportWith === undefined) {
      return result;
    }
    mergedPassportPayload = mergePassportPayloads(
      result.mergePassportWith,
      args.row.encryptedPassportPayload ?? ""
    );
  }
  throw new ConvexError(PASSPORT_KEEPS_CHANGING_MESSAGE);
}

async function commitPreparedRow(
  ctx: ActionCtx,
  access: PortalAccess,
  jobCardId: Id<"jobCards">,
  batchId: string,
  batchIndex: number,
  operationId: Id<"passengerImportOperations">,
  rowIndex: number,
  row: InternalPassengerImportRow,
  state: RowMatchState,
  result: ImportBatchResult
) {
  try {
    const matchId = expectedTravellerId(state, row);
    const rowResult = await commitRow(ctx, {
      access,
      jobCardId,
      matchDecision: matchId ? { action: "update", travellerId: matchId } : { action: "create" },
      operationBatch: { batchId, batchIndex, operationId },
      row,
    });
    recordSuccessfulRow(state, result, row, rowResult);
  } catch (error) {
    recordFailedRow(result, batchId, rowIndex, row, error);
  }
}

async function recordBatchResult(
  ctx: ActionCtx,
  jobCardId: Id<"jobCards">,
  operationId: Id<"passengerImportOperations">,
  batchIndex: number,
  batch: InternalPassengerImportRow[],
  result: ImportBatchResult
) {
  // SAFETY: the preceding guard restricts result.status to completed or retryable.
  const status = result.status as "completed" | "retryable";
  const conflictedRowIds = result.errors.flatMap(({ id, message }) => {
    if (message !== IMPORT_CONFLICT_MESSAGE) {
      return [];
    }
    const row = batch[rowIndexOf(result.batchId, id)];
    return row ? [row.id] : [];
  });
  await ctx.runMutation(internal.crm.imports.finalizePassengerImportBatch, {
    accepted: result.accepted,
    batchId: result.batchId,
    created: result.created,
    errors: result.errors,
    failed: result.failed,
    jobCardId,
    operationId,
    processed: result.processed,
    remaining: result.remaining,
    roomSummary: result.roomSummary,
    status,
    updated: result.updated,
  });
  await ctx.runMutation(recordPassengerImportOperationBatchRef, {
    accepted: result.accepted,
    batchId: result.batchId,
    batchIndex,
    conflictedRowIds,
    created: result.created,
    errorSummary: result.errors.reduce(
      (counts, error) => {
        counts[error.kind] += 1;
        return counts;
      },
      { retryable: 0, terminal: 0 }
    ),
    failed: result.failed,
    // Row mutations already recorded each introduced passport in its own batch transaction.
    introducedPassports: [],
    operationId,
    processed: result.processed,
    remaining: result.remaining,
    roomSummary: result.roomSummary,
    status,
    updated: result.updated,
  });
}

async function processClaimedBatch(
  ctx: ActionCtx,
  access: PortalAccess,
  jobCardId: Id<"jobCards">,
  operationId: Id<"passengerImportOperations">,
  batchIndex: number,
  batchId: string,
  batch: InternalPassengerImportRow[],
  otherPassportNumbers: ReturnType<typeof sheetPassportNumbers>
) {
  const claimBatch = async (attempt: number): Promise<PassengerImportBatchClaim> => {
    const claim: PassengerImportBatchClaim = await ctx.runMutation(
      internal.crm.imports.claimPassengerImportOperationBatch,
      {
        batchId,
        batchIndex,
        operationId,
        rowCount: batch.length,
      }
    );
    if (claim.mode !== "wait") {
      return claim;
    }
    if (attempt >= ACTIVE_BATCH_RETRY_LIMIT) {
      throw new ConvexError("Passenger import batch is still processing");
    }
    await new Promise<void>((resolve) => setTimeout(resolve, ACTIVE_BATCH_RETRY_INTERVAL_MS));
    return claimBatch(attempt + 1);
  };
  const claim = await claimBatch(1);
  const earlier: StoredPassengerImportBatch =
    claim.mode === "process"
      ? null
      : await ctx.runQuery(internal.crm.imports.getPassengerImportBatchResult, {
          batchId,
          jobCardId,
          operationId,
          replay: claim.mode === "replay",
        });
  // No row that failed is taken for a saved one: the report gets those again, too.
  const failedBefore = (errors: ImportBatchResult["errors"]) =>
    errors.flatMap(({ id, message }) => {
      const row = batch[rowIndexOf(batchId, id)];
      return row ? [failedRowResult(row, message)] : [];
    });
  if (claim.mode === "replay") {
    if (earlier?.status !== "completed") {
      throw new ConvexError("Completed passenger import receipt has no completed batch ledger");
    }
    return { ...earlier, rowResults: failedBefore(earlier.errors) };
  }
  const resumed = earlier && resumeImportBatch(earlier, batch.length);
  const receiptConflictedRowIds = (earlier?.errors ?? []).flatMap(({ id, message }) => {
    if (message !== IMPORT_CONFLICT_MESSAGE) {
      return [];
    }
    const row = batch[rowIndexOf(batchId, id)];
    return row ? [row.id] : [];
  });

  const preview: PassengerImportPreview = await ctx.runQuery(
    internal.crm.imports.previewPassengerImportRows,
    {
      access,
      ...propertiesWhen(receiptConflictedRowIds.length > 0, () => ({
        conflictedRowIds: receiptConflictedRowIds,
      })),
      jobCardId,
      operationId,
      otherPassportNumbers,
      rows: batch,
    }
  );
  const state = matchStateFrom(preview, batch);
  const result = resumed ? resumed.result : emptyBatchResult(batchId, batch.length);
  result.rowResults = failedBefore(result.errors);
  for (const [rowIndex, row] of batch.entries()) {
    if (resumed && !resumed.rowIndexes.has(rowIndex)) {
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: dependent identity matches must commit in source order.
    await commitPreparedRow(
      ctx,
      access,
      jobCardId,
      batchId,
      batchIndex,
      operationId,
      rowIndex,
      row,
      state,
      result
    );
  }
  result.status = result.remaining > 0 ? "retryable" : "completed";
  await recordBatchResult(ctx, jobCardId, operationId, batchIndex, batch, result);
  return result;
}

/**
 * Guardian references can point at any row of the sheet, so they resolve only after the final
 * batch commits. A failed sweep does not undo the committed rows; it is reported as one warning
 * and the references stay pending for the next import or a manual link.
 */
export async function resolveGuardianLinksAfterFinalBatch(
  ctx: ActionCtx,
  access: PortalAccess,
  args: PassengerImportCommitArgs
): Promise<GuardianImportLinkResult> {
  if (args.operation && !args.operation.complete) {
    return { linked: 0, warnings: [] };
  }
  try {
    return await ctx.runMutation(resolveImportedGuardianLinksRef, {
      access,
      jobCardId: args.jobCardId,
    });
  } catch (error) {
    console.error("Failed to resolve imported guardian links:", error);
    return {
      linked: 0,
      warnings: [
        {
          fullName: "",
          message: `Guardians were not linked: ${publicImportErrorMessage(error)}`,
        },
      ],
    };
  }
}

async function logCompletedImport(
  ctx: ActionCtx,
  access: PortalAccess,
  args: PassengerImportCommitArgs,
  kinds: string[],
  importedCount: number
) {
  if (args.operation && !args.operation.complete) {
    return;
  }
  try {
    await ctx.runMutation(internal.crm.imports.logPassengerImportActivity, {
      access,
      importedCount,
      importKind: kinds[0] ?? "passenger",
      jobCardId: args.jobCardId,
    });
  } catch (activityError) {
    console.error("Failed to log completed passenger import:", activityError);
  }
}

export async function commitPassengerImportAction(
  ctx: ActionCtx,
  access: PortalAccess,
  args: PassengerImportCommitArgs
): Promise<PassengerImportCommitResult> {
  const { kinds, preparedRows } = preparePassengerImportCommit(args);
  const batches = chunkRows(preparedRows, IMPORT_BATCH_SIZE);
  const manifest = args.operation;
  const firstBatchIndex = manifest ? manifest.batchIndex : 0;
  const batchIds = batches.map((batch, index) =>
    stableImportBatchId(args.jobCardId, firstBatchIndex + index, batch)
  );
  const sourceDigest = manifest
    ? manifest.sourceDigest
    : createHash("sha256")
        .update(`${args.jobCardId}:${batchIds.join(":")}`)
        .digest("hex");
  const operationId = await ctx.runMutation(beginPassengerImportOperationRef, {
    access,
    batchTotal: manifest ? manifest.batchTotal : batches.length,
    importKinds: kinds,
    jobCardId: args.jobCardId,
    sourceDigest,
    total: manifest ? manifest.total : preparedRows.length,
  });
  const batchResults: ImportBatchResult[] = [];
  const otherPassportNumbers = sheetPassportNumbers(args.otherPassportNumbers);
  for (const [index, batch] of batches.entries()) {
    const batchIndex = firstBatchIndex + index;
    const batchId = batchIds[index] ?? stableImportBatchId(args.jobCardId, batchIndex, batch);
    // biome-ignore lint/performance/noAwaitInLoops: import batches preserve manifest order.
    const result = await processClaimedBatch(
      ctx,
      access,
      args.jobCardId,
      operationId,
      batchIndex,
      batchId,
      batch,
      otherPassportNumbers
    );
    batchResults.push(result);
  }
  const summary = summarizeImportBatchResults(batchResults);
  await ctx.runMutation(completePassengerImportOperationRef, { operationId });
  const guardianLinks = await resolveGuardianLinksAfterFinalBatch(ctx, access, args);
  await logCompletedImport(ctx, access, args, kinds, summary.created + summary.updated);
  return {
    ...summary,
    batches: batchResults.map(({ batchId, errors, status }) => ({
      batchId,
      errors: errors.map(({ id, kind, message }) => ({ id, kind, message })),
      status,
    })),
    guardianLinks,
    operationId,
    total: preparedRows.length,
  };
}
