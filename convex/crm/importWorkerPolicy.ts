import { ConvexError } from "convex/values";
import { KEYED_HASH_PREFIX } from "../lib/keyedHashFormat";
import type { RuntimeObject, RuntimeValue } from "../lib/runtimeValues";
import { isRuntimeObject, isRuntimeString } from "../lib/runtimeValues";

export const IMPORT_WORKER_CONCURRENCY = 3;
const RETRYABLE_IMPORT_ERROR_PATTERN =
  /timeout|timed out|temporar|unavailable|rate.?limit|conflict|network|connection|retry/i;
/** Errors about what the sheet says, which are not thrown as refusals. */
const FINAL_IMPORT_ERROR_PATTERN =
  /^(Travel Batch (must belong|not found)|Invalid Travel Batch id|Unsupported room type)/;
const WHITESPACE_PATTERN = /\s+/g;

/** Every row refused for its group reads the same, whatever it matched or named. */
export const ROW_OUTSIDE_GROUP_MESSAGE =
  "This row cannot be saved for your group. Ask Operations of this trip.";

/** Two guests fit the row's name and nothing else tells which of them it means. */
export const SAME_NAME_GUESTS_MESSAGE =
  "Two or more guests on this Job Card have this name. Give the row the passport number saved for the right guest and import again, or change the guest on the Job Card.";

/** The row can be a guest saved under a part of its name, and too little says so. */
export const LONGER_NAME_MESSAGE =
  "This row may be a guest who is on the Job Card under a shorter or longer name: the birth date or phone is the same. If so, give that guest this name on the Job Card, then import again. If it is another person, add them on the Job Card.";

/** The row brings a new number for a guest whom another row of the sheet has by their own. */
export const GUEST_ON_ANOTHER_ROW_MESSAGE =
  "This row has the name of a guest whose own passport number is on another row of this sheet, so it may mean another person. Add that person to the Job Card with this passport number, then import again.";

/** The same name with another passport number, and neither birth date nor phone to tell. */
export const OTHER_NUMBER_MESSAGE =
  "A guest with this name is on the Job Card with another passport number, and no birth date or phone says whether it is the same person. If the number was corrected or the passport is new, change it on that guest, then import again. If it is another person, add them on the Job Card.";

/** Two staff uploaded one sheet at once, and the other was first with this row. */
export const ALREADY_THERE_MESSAGE =
  "Already there: another upload added this guest with the same details a moment ago.";

/** An explicit create met a holder that appeared after the preview instead of writing to them. */
export const IMPORT_CONFLICT_MESSAGE =
  "While you were uploading, another guest with this passport number or the same details was added to this Job Card. Open that guest and check which details are right. Correct the guest or the sheet, then import the sheet again. Guests who are already in are not added twice.";

/**
 * Every wording of the clash that a saved import receipt can hold. Receipts from before the batches kept
 * `conflictedRowIds` say only by this sentence which row met another guest. Without its old words that row
 * is taken for an update, and the same sheet writes over the other guest. So never take one out, and when
 * IMPORT_CONFLICT_MESSAGE gets new words, add those of before here.
 */
const SAVED_IMPORT_CONFLICT_MESSAGES: ReadonlySet<string> = new Set([
  IMPORT_CONFLICT_MESSAGE,
  "Another guest on this Job Card now matches this row by passport number or import identity. Resolve the conflict on the Job Card before retrying, or update the guest directly.",
]);

/** Whether a refused row met another guest, also by a message saved in the words of before. */
export const isImportConflict = ({ message }: { message: string }) =>
  SAVED_IMPORT_CONFLICT_MESSAGES.has(message);

/** The earlier receipt does not prove which passport numbers its rows assigned. */
export const IMPORT_PROVENANCE_INCOMPLETE_MESSAGE =
  "The guest with this passport number has another name on the Job Card, and we cannot tell if an earlier upload of this sheet put the number there. Open that guest, check the number and correct it by hand.";

/** Refusals that the same sheet can get past later: a group or the guests can change. */
const RETRYABLE_REFUSALS = new Set([
  GUEST_ON_ANOTHER_ROW_MESSAGE,
  IMPORT_CONFLICT_MESSAGE,
  IMPORT_PROVENANCE_INCOMPLETE_MESSAGE,
  LONGER_NAME_MESSAGE,
  OTHER_NUMBER_MESSAGE,
  ROW_OUTSIDE_GROUP_MESSAGE,
  SAME_NAME_GUESTS_MESSAGE,
]);

const REMOVED_GUEST = "This guest was removed from this Job Card";
const REMOVED_ON = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: "Asia/Kolkata",
});

/** Why a row whose guest staff deleted is left out; without the day when the log has none any more. */
export const removedGuestMessage = (removedAt: number | null) =>
  `${REMOVED_GUEST}${removedAt === null ? "" : ` on ${REMOVED_ON.format(removedAt)}`}, so the row is not added.`;

/** A row left out on purpose is no failure. */
export const isLeftOut = ({ message }: { message?: string }) =>
  message?.startsWith(REMOVED_GUEST) ?? false;

export type ImportFailureKind = "retryable" | "terminal";

/**
 * Final is only what is known to be: a refusal in our own words, or an error about the sheet. Any other
 * error, such as a lost connection in words nobody has met yet, is tried again, because a row that is
 * wrongly called final is a guest who never comes in.
 */
export function classifyImportError(cause: unknown): ImportFailureKind {
  const refusal = publicImportErrorMessage(cause);
  if (RETRYABLE_REFUSALS.has(refusal)) {
    return "retryable";
  }
  const message = cause instanceof Error ? cause.message : String(cause ?? "");
  const isFinal = cause instanceof ConvexError || FINAL_IMPORT_ERROR_PATTERN.test(message);
  return isFinal && !RETRYABLE_IMPORT_ERROR_PATTERN.test(message) ? "terminal" : "retryable";
}

const NOT_ALLOWED_MESSAGE =
  "You can no longer change this guest or Job Card, so the row was not saved. Ask the Job Card's owner.";
/** For what is no refusal but a fault: its own text is code, and only for the server's log. */
export const FAULT_MESSAGE =
  "This row could not be saved because something went wrong. Import the sheet again. If it stays, tell whoever looks after Connect the row and the time.";

/** What staff read of a row that was not saved. A refusal's own words are in its `data`. */
export function publicImportErrorMessage(cause: unknown) {
  const words = cause instanceof ConvexError && isRuntimeString(cause.data) ? cause.data : "";
  if (words === "FORBIDDEN") {
    return NOT_ALLOWED_MESSAGE;
  }
  return words.replace(WHITESPACE_PATTERN, " ").trim() || FAULT_MESSAGE;
}

/** The payload differs on every try; the plain values of before must not leave the call. */
const NEVER_IN_AN_ID = new Set(["earlier", "encryptedPassportPayload"]);

function canonicalImportValue(value: RuntimeValue): RuntimeValue {
  if (Array.isArray(value)) {
    return value.map(canonicalImportValue);
  }
  if (value && isRuntimeObject(value)) {
    // SAFETY: the array branch returned above, so this runtime object is the dictionary variant of RuntimeValue.
    return Object.fromEntries(
      Object.entries(value as RuntimeObject)
        .filter(([key]) => !NEVER_IN_AN_ID.has(key))
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, canonicalImportValue(entry)] as const)
    );
  }
  return value;
}

function stableHash(value: string) {
  const uint32Range = 4_294_967_296;
  const toUint32 = (candidate: number) => (candidate < 0 ? candidate + uint32Range : candidate);
  const xorUint32 = (first: number, second: number) => {
    let leftValue = first;
    let rightValue = second;
    let result = 0;
    let place = 1;
    for (let bit = 0; bit < 32; bit += 1) {
      if (leftValue % 2 !== rightValue % 2) {
        result += place;
      }
      leftValue = Math.floor(leftValue / 2);
      rightValue = Math.floor(rightValue / 2);
      place *= 2;
    }
    return result;
  };
  let left = 0x81_1c_9d_c5;
  let right = 0x9e_37_79_b9;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    left = toUint32(Math.imul(xorUint32(left, code), 0x01_00_01_93));
    right = toUint32(Math.imul(xorUint32(right, code + index), 0x85_eb_ca_6b));
  }
  return `${left.toString(16).padStart(8, "0")}${right.toString(16).padStart(8, "0")}`;
}

export function stableImportBatchId(jobCardId: string, batchIndex: number, rows: RuntimeValue[]) {
  const canonical = JSON.stringify({
    batchIndex,
    jobCardId,
    rows: canonicalImportValue(rows),
  });
  return `passenger:${jobCardId}:${batchIndex}:${KEYED_HASH_PREFIX}${stableHash(canonical)}`;
}

/** The two parts of the id the same rows had when they were not keyed, prepared as they were then. */
export function earlierImportBatchId(jobCardId: string, batchIndex: number, rows: RuntimeValue[]) {
  const [place, checkValue] = stableImportBatchId(jobCardId, batchIndex, rows).split(
    KEYED_HASH_PREFIX
  );
  return { checkValue, place };
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error("Import worker concurrency must be a positive integer");
  }
  const results: R[] = [];
  results.length = items.length;
  let nextIndex = 0;
  const runNext = async (): Promise<void> => {
    if (nextIndex >= items.length) {
      return;
    }
    const index = nextIndex;
    nextIndex += 1;
    results[index] = await worker(items[index], index);
    await runNext();
  };
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, runNext);
  await Promise.all(workers);
  return results;
}

export interface ImportBatchResult {
  accepted: number;
  batchId: string;
  created: number;
  /** Those of `created` that a finished upload of the same sheet had added before this one. */
  createdBefore?: number;
  errors: Array<{ id: string; kind: ImportFailureKind; message: string }>;
  failed: number;
  processed: number;
  remaining: number;
  roomSummary: Record<string, number>;
  rowResults?: Array<{
    disposition: "created" | "failed" | "leftOut" | "updated";
    fullName: string;
    id: string;
    message?: string;
    sourceRowNumber?: number;
    sourceSheet?: string;
  }>;
  status: string;
  updated: number;
}

/** The place in its batch of the row an error id names; not a number when it names none. */
export const rowIndexOf = (batchId: string, errorId: string) =>
  Number(errorId.slice(`${batchId}:row:`.length) || Number.NaN);

/**
 * A finished batch in which rows failed for good, open again for those rows: staff who upload the same
 * sheet once more may have put right on the Job Card what refused them.
 */
export function reopenFailedRows(finished: ImportBatchResult): ImportBatchResult {
  const reopened = finished.errors.length;
  return {
    ...finished,
    errors: finished.errors.map((error) => ({ ...error, kind: "retryable" })),
    processed: finished.processed - reopened,
    remaining: finished.remaining + reopened,
  };
}

/**
 * An earlier try of the same batch, ready to go on: what was saved stays counted, and only the rows
 * that failed for a passing reason are left. Null when the receipt does not say which those are.
 */
export function resumeImportBatch(earlier: ImportBatchResult, rowCount: number) {
  const rowIndexes = new Set<number>();
  for (const { id, kind } of earlier.errors) {
    if (kind === "retryable") {
      const index = rowIndexOf(earlier.batchId, id);
      if (!(Number.isSafeInteger(index) && index >= 0 && index < rowCount)) {
        return null;
      }
      rowIndexes.add(index);
    }
  }
  if (rowIndexes.size !== earlier.remaining || earlier.accepted !== rowCount) {
    return null;
  }
  const errors = earlier.errors.filter(({ kind }) => kind === "terminal");
  return { result: { ...earlier, errors, failed: errors.length }, rowIndexes };
}

interface ImportBatchSummary {
  accepted: number;
  completed: boolean;
  created: number;
  failed: number;
  /** Rows whose guest staff deleted. */
  leftOut: number;
  processed: number;
  remaining: number;
  roomSummary: Record<string, number>;
  rowResults: NonNullable<ImportBatchResult["rowResults"]>;
  updated: number;
}

export function summarizeImportBatchResults(batchResults: ImportBatchResult[]) {
  const summary: ImportBatchSummary = {
    accepted: 0,
    completed: true,
    created: 0,
    failed: 0,
    leftOut: 0,
    processed: 0,
    remaining: 0,
    roomSummary: {},
    rowResults: [],
    updated: 0,
  };
  for (const result of batchResults) {
    summary.accepted += result.accepted;
    // The receipt keeps who the sheet created. This upload found those guests, as its preview said.
    const createdBefore = result.createdBefore ?? 0;
    summary.created += result.created - createdBefore;
    summary.updated += result.updated + createdBefore;
    summary.failed += result.failed;
    summary.leftOut += result.errors.filter(isLeftOut).length;
    summary.processed += result.processed;
    summary.remaining += result.remaining;
    summary.rowResults = summary.rowResults.concat(result.rowResults ?? []);
    for (const [roomType, count] of Object.entries(result.roomSummary)) {
      summary.roomSummary[roomType] = (summary.roomSummary[roomType] ?? 0) + count;
    }
  }
  summary.completed = summary.remaining === 0;
  return summary;
}
