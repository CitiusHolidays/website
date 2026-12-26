import type { JsonValue } from "../jsonValue";
import {
  isRuntimeBoolean,
  isRuntimeNumber,
  isRuntimeObject,
  isRuntimeString,
} from "../runtimeValues";

const PASSENGER_IMPORT_CLIENT_BATCH_SIZE = 50;

interface PassengerImportBatchResult {
  accepted: number;
  batches: Array<{
    batchId: string;
    errors: Array<{ id: string; kind: "retryable" | "terminal"; message: string }>;
    status: string;
  }>;
  completed: boolean;
  created: number;
  failed: number;
  guardianLinks?: GuardianImportLinks;
  operationId: string;
  processed: number;
  remaining: number;
  roomSummary: Record<string, number>;
  rowResults: Array<{
    disposition: "created" | "failed" | "updated";
    fullName: string;
    id: string;
    message?: string;
    sourceRowNumber?: number;
    sourceSheet?: string;
  }>;
  total: number;
  updated: number;
}

export interface GuardianImportLinks {
  linked: number;
  warnings: Array<{
    fullName: string;
    message: string;
    sourceRowNumber?: number;
    sourceSheet?: string;
    travellerId?: string;
  }>;
}

export interface PassengerImportBatchProgress {
  batchTotal: number;
  completedBatches: number;
}

function canonicalize<Value>(value: Value): JsonValue {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && isRuntimeObject(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, canonicalize(entry)])
    );
  }
  if (value === null) {
    return null;
  }
  if (value === undefined) {
    return;
  }
  if (isRuntimeBoolean(value)) {
    return Boolean(value);
  }
  if (isRuntimeNumber(value)) {
    return Number(value);
  }
  if (isRuntimeString(value)) {
    return String(value);
  }
}

export function chunkPassengerImportRows<T>(rows: T[]) {
  return Array.from(
    { length: Math.ceil(rows.length / PASSENGER_IMPORT_CLIENT_BATCH_SIZE) },
    (_, index) =>
      rows.slice(
        index * PASSENGER_IMPORT_CLIENT_BATCH_SIZE,
        (index + 1) * PASSENGER_IMPORT_CLIENT_BATCH_SIZE
      )
  );
}

interface PassportNumberRow {
  passport: { number?: string };
}

/**
 * The passport numbers on the rows of a sheet's other batches, for each batch of it. The server
 * sees one batch at a time, and refuses a row for a guest whose own number is anywhere on the sheet.
 */
export function otherPassportNumbersOf(batches: PassportNumberRow[][]) {
  const numbers = batches.map((rows) => rows.flatMap(({ passport }) => passport.number || []));
  return numbers.map((_own, batchIndex) => [
    ...new Set(numbers.filter((_other, index) => index !== batchIndex).flat()),
  ]);
}

export async function runPassengerImportBatchSequence<Row, Result>(
  batches: Row[][],
  commitBatch: (rows: Row[], batchIndex: number, batchTotal: number) => Promise<Result>,
  onBatchCompleted?: (progress: PassengerImportBatchProgress) => Promise<void> | void
) {
  const results: Result[] = [];
  for (const [batchIndex, rows] of batches.entries()) {
    // biome-ignore lint/performance/noAwaitInLoops: import batches must commit in manifest order.
    const result = await commitBatch(rows, batchIndex, batches.length);
    results.push(result);
    await onBatchCompleted?.({
      batchTotal: batches.length,
      completedBatches: batchIndex + 1,
    });
  }
  return results;
}

export async function digestPassengerImportSource<Row>(jobCardId: string, rows: Row[]) {
  const source = JSON.stringify(canonicalize({ jobCardId, rows }));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function combinePassengerImportBatchResults(
  results: PassengerImportBatchResult[],
  total: number
) {
  if (results.length === 0) {
    throw new Error("Passenger import requires at least one row");
  }
  const combined: PassengerImportBatchResult = {
    accepted: 0,
    batches: [],
    completed: true,
    created: 0,
    failed: 0,
    guardianLinks: { linked: 0, warnings: [] },
    operationId: results[0].operationId,
    processed: 0,
    remaining: 0,
    roomSummary: {},
    rowResults: [],
    total,
    updated: 0,
  };
  for (const result of results) {
    combined.accepted += result.accepted;
    combined.batches.push(...result.batches);
    combined.created += result.created;
    combined.failed += result.failed;
    combined.processed += result.processed;
    combined.remaining += result.remaining;
    combined.rowResults.push(...result.rowResults);
    combined.updated += result.updated;
    if (result.guardianLinks && combined.guardianLinks) {
      combined.guardianLinks.linked += result.guardianLinks.linked;
      combined.guardianLinks.warnings.push(...result.guardianLinks.warnings);
    }
    for (const [roomType, count] of Object.entries(result.roomSummary)) {
      combined.roomSummary[roomType] = (combined.roomSummary[roomType] ?? 0) + count;
    }
  }
  combined.completed = combined.remaining === 0;
  return combined;
}
