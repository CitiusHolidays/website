import { newPnrSeatsForRows } from "@convex/crm/lib/pnrSeatCounts";
import { sharedNameKeys } from "@convex/crm/lib/travellerNames";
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
  /** Rows whose guest staff deleted. */
  leftOut?: number;
  operationId: string;
  processed: number;
  remaining: number;
  roomSummary: Record<string, number>;
  rowResults: Array<{
    disposition: "created" | "failed" | "leftOut" | "updated";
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

export function chunkPassengerImportRows<T>(rows: readonly T[]) {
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

interface PassengerImportKindRow {
  importKind?: string;
}

interface PassengerImportCommitRow extends PassportNumberRow, PassengerImportKindRow {
  id: string;
}

interface SheetRow {
  contactNo?: string;
  fullName?: string;
  givenName?: string;
  importKey?: string;
  passport: { dateOfBirth?: string; number?: string };
  surname?: string;
  ticketing?: {
    domesticPnr?: string;
    domesticTicket?: string;
    internationalPnr?: string;
  };
}

/** What the person uploading chose for a row: the server keeps saved values unless it is told. */
export interface PassengerImportChoice {
  /** Add the guest again whom staff removed. */
  addRemoved?: boolean;
  /** The fields to take from the sheet, each with the `seen` of the difference that was shown. */
  takeSheet?: Record<string, string>;
}
export type PassengerImportChoices = Record<string, PassengerImportChoice>;

/** One check of a sheet: what the window showed of the guest of each row, for the upload. */
export interface PassengerImportCheck<TravellerId extends string = string> {
  id: string;
  rows: { id: string; seen?: Record<string, string>; travellerId: TravellerId | null }[];
}

interface PassengerImportCommitRequest<JobCardId, Row, TravellerId extends string> {
  check?: PassengerImportCheck<TravellerId>;
  choices?: PassengerImportChoices;
  initialPnrSeats: Array<{ pnrCode: string; seatCount: number }>;
  jobCardId: JobCardId;
  operation: {
    batchIndex: number;
    batchTotal: number;
    complete: boolean;
    importKinds: string[];
    sourceDigest: string;
    total: number;
    /** One press of the upload button; a retry of it sends the same. */
    uploadId?: string;
  };
  otherPassportNumbers: string[];
  otherRows: PassengerImportSheetMate[];
  rows: Row[];
}

interface PassengerImportSheetMate {
  contactNo?: string;
  dateOfBirth?: string;
  fullName: string;
  givenName?: string;
  importKey: string;
  isEarlier: boolean;
  passportNumber?: string;
  surname?: string;
}

/**
 * The bounded preview requests of one workbook, each with the passport numbers of the others and the
 * sheet's digest, so the server can keep refusals made by an earlier batch of this operation.
 */
export async function passengerImportPreviewRequests<
  Row extends PassportNumberRow,
  JobCardId extends string,
>(jobCardId: JobCardId, rows: readonly Row[]) {
  const sourceDigest = await digestPassengerImportSource(jobCardId, [...rows]);
  return passengerImportBatches(rows).map((batch) => ({
    jobCardId,
    otherPassportNumbers: batch.otherPassportNumbers,
    otherRows: batch.otherRows,
    rows: batch.rows,
    sourceDigest,
  }));
}

/**
 * The bounded commit requests of one workbook. Every batch carries its part of the source manifest
 * and the other rows' passport numbers; the server keeps a refused row refused from the operation's
 * own records, so no refusal text is sent back by the client.
 */
export async function passengerImportCommitRequests<
  JobCardId extends string,
  Row extends PassportNumberRow & PassengerImportCommitRow,
  TravellerId extends string = never,
>(
  jobCardId: JobCardId,
  rows: readonly Row[],
  uploadId?: string,
  choices: PassengerImportChoices = {},
  check?: PassengerImportCheck<TravellerId>
) {
  const batches = passengerImportBatches(rows);
  if (batches.length === 0) {
    throw new Error("Passenger import requires at least one row");
  }
  const sourceDigest = await digestPassengerImportSource(jobCardId, [...rows]);
  const importKinds = Array.from(
    new Set(rows.map((row) => String(row.importKind ?? "passenger")))
  ).sort();
  const shown = new Map(check?.rows.map((row) => [row.id, row]));
  return batches.map(
    (batch, batchIndex): PassengerImportCommitRequest<JobCardId, Row, TravellerId> => ({
      check: check && {
        id: check.id,
        rows: batch.rows.flatMap(({ id }) => shown.get(id) ?? []),
      },
      choices: Object.fromEntries(
        batch.rows.flatMap(({ id }) => (choices[id] ? [[id, choices[id]]] : []))
      ),
      initialPnrSeats: batch.initialPnrSeats,
      jobCardId,
      operation: {
        batchIndex,
        batchTotal: batches.length,
        complete: batchIndex === batches.length - 1,
        importKinds,
        sourceDigest,
        total: rows.length,
        uploadId,
      },
      otherPassportNumbers: batch.otherPassportNumbers,
      otherRows: batch.otherRows,
      rows: batch.rows,
    })
  );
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

function nameKeysOf(row: SheetRow) {
  if (!row.fullName?.trim()) {
    return [];
  }
  return [
    ...sharedNameKeys({ fullName: row.fullName, givenName: row.givenName, surname: row.surname }),
  ];
}

/**
 * For each batch, the rows of the sheet's other batches that share a name with a row of it. Two
 * rows with one name are two people, and the server can tell only when it knows of both.
 */
function otherRowsOf(batches: SheetRow[][]) {
  const keysOf = batches.map((rows) => rows.map((row) => nameKeysOf(row)));
  return batches.map((_own, batchIndex) => {
    const names = new Set(keysOf[batchIndex].flat());
    return batches.flatMap((rows, otherIndex) =>
      rows.flatMap((row, position): PassengerImportSheetMate[] => {
        if (
          otherIndex === batchIndex ||
          !row.fullName ||
          !row.importKey ||
          !keysOf[otherIndex][position].some((key) => names.has(key))
        ) {
          return [];
        }
        const { contactNo, fullName, givenName, importKey, passport, surname } = row;
        return [
          {
            contactNo,
            dateOfBirth: passport.dateOfBirth,
            fullName,
            givenName,
            importKey,
            isEarlier: otherIndex < batchIndex,
            passportNumber: passport.number,
            surname,
          },
        ];
      })
    );
  });
}

/** The rows of a sheet in batches, each with what the server has to know of the other batches. */
export function passengerImportBatches<Row extends PassportNumberRow & Partial<SheetRow>>(
  rows: readonly Row[]
) {
  const batches = chunkPassengerImportRows(rows);
  const otherPassportNumbers = otherPassportNumbersOf(batches);
  const otherRows = otherRowsOf(batches);
  const initialPnrSeats = newPnrSeatsForRows(rows);
  return batches.map((batch, index) => ({
    initialPnrSeats,
    otherPassportNumbers: otherPassportNumbers[index] ?? [],
    otherRows: otherRows[index] ?? [],
    rows: batch,
  }));
}

export async function runPassengerImportBatchSequence<Batch, Result>(
  batches: readonly Batch[],
  commitBatch: (batch: Batch, batchIndex: number, batchTotal: number) => Promise<Result>,
  onBatchCompleted?: (progress: PassengerImportBatchProgress) => Promise<void> | void
) {
  const results: Result[] = [];
  for (const [batchIndex, batch] of batches.entries()) {
    // biome-ignore lint/performance/noAwaitInLoops: import batches must commit in manifest order.
    const result = await commitBatch(batch, batchIndex, batches.length);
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
    leftOut: 0,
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
    combined.leftOut = (combined.leftOut ?? 0) + (result.leftOut ?? 0);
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

/** The groups a sheet names that the Job Card does not have, over all batches of the preview. */
export function groupsOfBatches(batches: readonly { guests: number; name: string }[][]) {
  const guests = new Map<string, number>();
  for (const group of batches.flat()) {
    guests.set(group.name, (guests.get(group.name) ?? 0) + group.guests);
  }
  return [...guests].map(([name, count]) => ({ guests: count, name }));
}

const REQUESTS_AT_ONCE = 6;

/** Runs the requests of a sheet a few at a time: a backend answers only so many at once. */
export async function inTurns<Request, Result>(
  requests: readonly Request[],
  run: (request: Request) => Promise<Result>
) {
  const results: Result[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    const position = next;
    next += 1;
    if (position < requests.length) {
      results[position] = await run(requests[position]);
      await worker();
    }
  };
  await Promise.all(Array.from({ length: REQUESTS_AT_ONCE }, worker));
  return results;
}
