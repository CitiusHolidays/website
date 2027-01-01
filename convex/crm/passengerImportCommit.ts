"use node";

import { createHash } from "node:crypto";
import { makeFunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { keyedHash, keyedHashOfPlain, mergePassportPayloads } from "../lib/encryption";
import { failureName } from "../lib/failureName";
import { propertiesWhen } from "../lib/runtimeValues";
import { type EarlierImport, passportHashesOf } from "./earlierImportValues";
import { passengerImportBatchCount, passengerImportBatchRowCount } from "./importBatchPolicy";
import { CHANGED_SINCE_CHECK_MESSAGE, ChangedSinceCheck } from "./importLateUpload";
import { previewImportRows } from "./importPreview";
import { summarizeRoomTypesFromRows } from "./importProcessor";
import {
  chunkRows,
  IMPORT_BATCH_SIZE,
  type InternalPassengerImportRow,
  mergeRoomSummaries,
  type OtherRowsOfSheet,
  type PublicPassengerImportRow,
  type PublicSheetMate,
  prepareOtherRows,
  preparePassengerRows,
  rowsAsBefore,
} from "./importRows";
import type { RowChoice } from "./importSavedValues";
import {
  classifyImportError,
  earlierImportBatchId,
  IMPORT_CONFLICT_MESSAGE,
  type ImportBatchResult,
  isLeftOut,
  publicImportErrorMessage,
  reopenFailedRows,
  resumeImportBatch,
  rowIndexOf,
  SAME_NAME_GUESTS_MESSAGE,
  stableImportBatchId,
  summarizeImportBatchResults,
} from "./importWorkerPolicy";
import type { PortalAccess } from "./lib";
import { newPnrSeatsForRows } from "./lib/pnrSeatCounts";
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
const UPLOAD_ID_PATTERN = /^[\w-]{1,64}$/;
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
    earlier: EarlierImport;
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
  /** One press of the upload button; a retry of it sends the same. */
  uploadId?: string;
}

type RowCheck = NonNullable<InternalPassengerImportRow["check"]>;

export interface PassengerImportCommitArgs {
  /** What the check showed for each row of this request. */
  check?: { id: string; rows: RowCheck[] };
  /** What the person uploading chose, by row id. */
  choices?: Record<string, RowChoice>;
  /** Tickets every row of the sheet makes on each brand-new PNR, so all its batches agree. */
  initialPnrSeats?: Array<{ pnrCode: string; seatCount: number }>;
  jobCardId: Id<"jobCards">;
  operation?: PassengerImportOperationManifest;
  /** The passport numbers on the rows of the same sheet that come in other batches. */
  otherPassportNumbers?: string[];
  /** The rows of those batches that share a name with a row here. */
  otherRows?: PublicSheetMate[];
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

/** What the preview found for each row: the import saves what the import window showed. */
type PreviewedRows = Map<string, PassengerImportPreview["rows"][number]>;

/**
 * What rows committed earlier in this batch changed, so a row the preview could not know about yet
 * follows them: the guest an earlier same-name row gave its number to, and the guests written
 * under the name keys other rows of the batch share.
 */
interface RowMatchState {
  /** All same-batch guests by passport number, one entry per row that wrote one. */
  batchNumberMatches: Map<
    string,
    Array<{ row: InternalPassengerImportRow; travellerId: Id<"travellers"> }>
  >;
  /** Every guest this batch wrote or updated under a name key other rows share. */
  named: Map<string, Set<Id<"travellers">>>;
  rows: InternalPassengerImportRow[];
}

function matchStateFrom(rows: InternalPassengerImportRow[]): RowMatchState {
  return { batchNumberMatches: new Map(), named: new Map(), rows };
}

function operationKinds(rows: PublicPassengerImportRow[]) {
  return Array.from(new Set(rows.map((row) => String(row.importKind ?? "passenger")))).sort();
}

function assertOperationManifest(args: PassengerImportCommitArgs, kinds: string[]) {
  if (!args.operation) {
    return;
  }
  const { batchIndex, batchTotal, complete, importKinds, sourceDigest, total, uploadId } =
    args.operation;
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
    (uploadId === undefined || UPLOAD_ID_PATTERN.test(uploadId)) &&
    kinds.every((kind) => normalizedKindSet.has(kind));
  if (!valid) {
    throw new ConvexError("Invalid passenger import operation manifest");
  }
}

function assertRowIdentities(rows: PublicPassengerImportRow[]) {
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
  assertRowIdentities(args.rows);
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
 * The guest a row means: the preview's decision is authoritative for refused and update rows. A row
 * the preview adds only follows an earlier row of this batch when that row wrote the same guest
 * under the same name and passport number; several same-name guests written by this batch make its
 * name too ambiguous to add another.
 */
function expectedTravellerId(
  state: RowMatchState,
  previewed: PreviewedRows,
  row: InternalPassengerImportRow
) {
  const found = previewed.get(row.id);
  if (found?.action === "refuse") {
    throw new ConvexError(found.message ?? SAME_NAME_GUESTS_MESSAGE);
  }
  if (found?.action === "update" && found.travellerId) {
    return found.travellerId;
  }
  const batchNumberMatches = batchNumberMatchIds(state, row);
  if (batchNumberMatches.size === 1) {
    return [...batchNumberMatches][0];
  }
  if (batchNumberMatches.size > 1 || (state.named.get(row.id)?.size ?? 0) > 1) {
    throw new ConvexError(SAME_NAME_GUESTS_MESSAGE);
  }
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
    disposition: isLeftOut({ message }) ? ("leftOut" as const) : ("failed" as const),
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
  const isLate = cause instanceof ChangedSinceCheck;
  const kind = isLate ? "terminal" : classifyImportError(cause);
  const message = isLate ? cause.message : publicImportErrorMessage(cause);
  const rowId = `${batchId}:row:${rowIndex}`;
  result.failed += 1;
  if (kind === "terminal") {
    result.processed += 1;
    result.remaining -= 1;
  }
  result.errors.push({ id: rowId, kind, message: isLate ? CHANGED_SINCE_CHECK_MESSAGE : message });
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
    initialPnrSeats?: Array<{ pnrCode: string; seatCount: number }>;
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
    if (result.changedSinceCheck !== undefined) {
      throw new ChangedSinceCheck(result.changedSinceCheck);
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
  previewed: PreviewedRows,
  initialPnrSeats: Array<{ pnrCode: string; seatCount: number }>,
  result: ImportBatchResult
) {
  try {
    const matchId = expectedTravellerId(state, previewed, row);
    const rowResult = await commitRow(ctx, {
      access,
      ...propertiesWhen(initialPnrSeats.length > 0, () => ({ initialPnrSeats })),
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
  result: ImportBatchResult,
  uploadId?: string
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
    createdBefore: result.createdBefore,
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
    uploadId,
  });
}

async function processClaimedBatch(
  ctx: ActionCtx,
  access: PortalAccess,
  jobCardId: Id<"jobCards">,
  operationId: Id<"passengerImportOperations">,
  batchIndex: number,
  batchId: string,
  earlierBatchIds: string[],
  batch: InternalPassengerImportRow[],
  otherRowsOfSheet: OtherRowsOfSheet,
  initialPnrSeats: Array<{ pnrCode: string; seatCount: number }>,
  uploadId?: string
) {
  const claimBatch = async (attempt: number): Promise<PassengerImportBatchClaim> => {
    const claim: PassengerImportBatchClaim = await ctx.runMutation(
      internal.crm.imports.claimPassengerImportOperationBatch,
      {
        batchId,
        batchIndex,
        earlierBatchIds,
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
          uploadId,
        });
  // No row that failed is taken for a saved one: the report gets those again, too.
  const failedBefore = (errors: ImportBatchResult["errors"]) =>
    errors.flatMap(({ id, message }) => {
      const row = batch[rowIndexOf(batchId, id)];
      return row ? [failedRowResult(row, message)] : [];
    });
  const receiptConflictedRowIds = (earlier?.errors ?? []).flatMap(({ id, message }) => {
    if (message !== IMPORT_CONFLICT_MESSAGE) {
      return [];
    }
    const row = batch[rowIndexOf(batchId, id)];
    return row ? [row.id] : [];
  });

  const preview = await previewImportRows(ctx, {
    access,
    batchId,
    ...propertiesWhen(receiptConflictedRowIds.length > 0, () => ({
      conflictedRowIds: receiptConflictedRowIds,
    })),
    jobCardId,
    operationId,
    ...otherRowsOfSheet,
    rows: batch,
  });
  let resumable: ImportBatchResult | null = claim.mode === "resume" ? earlier : null;
  if (claim.mode === "replay") {
    if (earlier?.status !== "completed") {
      throw new ConvexError("Completed passenger import receipt has no completed batch ledger");
    }
    // The receipt answers a request that comes twice. Once the Job Card is no longer as it was left,
    // the sheet is read again: a guest is gone, a group was made since, or the person uploading chose
    // the sheet's values. A row that never got saved is always tried again.
    const failedRows = new Set(earlier.errors.map(({ id }) => rowIndexOf(batchId, id)));
    const hasNews = preview.rows.some(
      (row, index) =>
        (row.action === "update" && !("isUnchanged" in row && row.isUnchanged)) ||
        ((row.action === "create" || row.isRemoved) && !failedRows.has(index))
    );
    if (!hasNews && failedRows.size === 0) {
      // The rooms are the ones saved now, also where staff changed one since.
      return { ...earlier, roomSummary: preview.roomSummary };
    }
    if (!hasNews) {
      resumable = reopenFailedRows(earlier);
    }
  }
  const resumed = resumable ? resumeImportBatch(resumable, batch.length) : null;
  const state = matchStateFrom(batch);
  const previewed: PreviewedRows = new Map(preview.rows.map((row) => [row.id, row]));
  const result = resumed ? resumed.result : emptyBatchResult(batchId, batch.length);
  if (resumed) {
    result.roomSummary = summarizeRoomTypesFromRows(
      preview.rows.flatMap((row, index) =>
        "saved" in row && !resumed.rowIndexes.has(index) ? [{ roomType: row.saved.roomType }] : []
      )
    );
  }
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
      previewed,
      initialPnrSeats,
      result
    );
  }
  // A row left out on purpose is not counted as failed; its reason stays among the errors.
  result.failed = result.errors.filter((error) => !isLeftOut(error)).length;
  result.status = result.remaining > 0 ? "retryable" : "completed";
  await recordBatchResult(ctx, jobCardId, operationId, batchIndex, batch, result, uploadId);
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
    console.error("Failed to resolve imported guardian links:", failureName(error));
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
  importedCount: number,
  operationId: Id<"passengerImportOperations">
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
      operationId,
    });
  } catch (activityError) {
    console.error("Failed to log completed passenger import:", failureName(activityError));
  }
}

/** A sheet's digest as it is stored now, and as an import of before may still have it. */
export const sheetDigests = (digest: string) => ({
  earlierSourceDigests: [digest, keyedHashOfPlain(digest)],
  sourceDigest: keyedHash(digest),
});

/** What the same sheet's import of before may be stored under, rebuilt since or not. */
function earlierImportOf(
  args: PassengerImportCommitArgs,
  preparedRows: InternalPassengerImportRow[],
  firstBatchIndex: number
): EarlierImport {
  const before = chunkRows(rowsAsBefore(args.rows, preparedRows), IMPORT_BATCH_SIZE);
  const batches = before.map((rows, index) => {
    const batchIndex = firstBatchIndex + index;
    const { checkValue, place } = earlierImportBatchId(args.jobCardId, batchIndex, rows);
    return {
      batchIds: [`${place}${checkValue}`, `${place}${keyedHashOfPlain(checkValue)}`],
      batchIndex,
    };
  });
  const digest =
    args.operation?.sourceDigest ??
    createHash("sha256")
      .update(`${args.jobCardId}:${batches.map(({ batchIds: [plain] }) => plain).join(":")}`)
      .digest("hex");
  return { batches, sourceDigests: sheetDigests(digest).earlierSourceDigests };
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
  const earlier = earlierImportOf(args, preparedRows, firstBatchIndex);
  const operationId = await ctx.runMutation(beginPassengerImportOperationRef, {
    access,
    batchTotal: manifest ? manifest.batchTotal : batches.length,
    earlier,
    importKinds: kinds,
    jobCardId: args.jobCardId,
    sourceDigest: keyedHash(sourceDigest),
    total: manifest ? manifest.total : preparedRows.length,
  });
  const batchResults: ImportBatchResult[] = [];
  const { check } = args;
  const shown = new Map(check?.rows.map((row) => [row.id, { ...row, id: check.id }]));
  const otherRowsOfSheet = prepareOtherRows(args);
  const initialPnrSeats = args.initialPnrSeats ?? newPnrSeatsForRows(preparedRows);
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
      earlier.batches[index]?.batchIds ?? [],
      // Neither is a part of the sheet, so its batch keeps its name whatever they are.
      batch.map((row) => {
        const choice = args.choices?.[row.id];
        return { ...row, check: shown.get(row.id), choice };
      }),
      otherRowsOfSheet,
      initialPnrSeats,
      manifest?.uploadId
    );
    batchResults.push(result);
  }
  const summary = summarizeImportBatchResults(batchResults);
  await ctx.runMutation(completePassengerImportOperationRef, { operationId });
  const guardianLinks = await resolveGuardianLinksAfterFinalBatch(ctx, access, args);
  await logCompletedImport(
    ctx,
    access,
    args,
    kinds,
    summary.created + summary.updated,
    operationId
  );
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
