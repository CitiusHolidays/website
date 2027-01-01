"use node";

import { once } from "node:events";
import { createReadStream, createWriteStream, openAsBlob } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { ConvexError } from "convex/values";
import type {
  PassengerExportKind,
  PassengerExportRow,
} from "../../src/lib/portal/passengerExportContract";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { decryptPassportDetails, EncryptionConfigurationError, keyedHash } from "../lib/encryption";
import { failureName } from "../lib/failureName";
import { isRuntimeNumber, isRuntimeObject, isRuntimeString } from "../lib/runtimeValues";
import { classifyImportError } from "./importWorkerPolicy";
import type { PortalAccess } from "./lib";
import {
  comparedPassportNumber,
  knownPassportFields,
  type PassportFields,
} from "./lib/passportFields";
import { roomKey, writtenRoom } from "./lib/roomText";
import { CRM_LIST_MAX_ROWS_READ } from "./paginationPolicy";
import {
  continuePassengerExportRef,
  getPassengerExportSourcePageRef,
  listPassengerExportSourceChunksRef,
  stagePassengerExportSourceChunkRef,
} from "./passengerExportFunctionReferences";
import {
  exportsVerifiedPassportsOnly,
  PASSENGER_EXPORT_MAX_CHUNK_BYTES,
  PASSENGER_EXPORT_MAX_ROW_BYTES,
  PASSENGER_EXPORT_MERGE_FAN_IN,
  PASSENGER_EXPORT_PAGES_PER_WORKER,
  PASSENGER_EXPORT_SOURCE_PAGE_SIZE,
} from "./passengerExportPolicy";
import {
  PASSPORT_READINESS_LABELS,
  type PassportFacts,
  passportProblems,
  passportReadiness,
} from "./passengerExportReadiness";
import type {
  PassengerExportPassportRow,
  PassengerExportSortableRow,
  PassengerExportSourceRow,
  PassengerExportSourceTicket,
} from "./passengerExportSourceContract";
import { writePassengerExportFile } from "./passengerExportWorkbook";
import { indiaCalendarDate } from "./referenceTimePolicy";

const WORKBOOK_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export interface PassengerExportWorkerArgs {
  access: PortalAccess;
  exportKind: PassengerExportKind;
  jobCardId: Id<"jobCards">;
  leaseId: string;
  operationId: Id<"passengerExportOperations">;
}

function clean(value?: string) {
  return String(value ?? "").trim();
}

function isDomesticTicket(ticket: PassengerExportSourceTicket) {
  return [ticket.ticketType, ticket.fareType, ticket.route, ticket.pnrCode, ticket.airline]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .includes("domestic");
}

function joinUnique(values: Array<string | undefined>) {
  return Array.from(
    values.reduce((set, value) => {
      const text = clean(value);
      if (text) {
        set.add(text);
      }
      return set;
    }, new Set<string>())
  ).join(" / ");
}

function buildTicketingExport(tickets: PassengerExportSourceTicket[]) {
  const domestic = tickets.filter(isDomesticTicket);
  const international = tickets.filter((ticket) => !isDomesticTicket(ticket));
  return {
    domesticPnr: joinUnique(domestic.map((ticket) => ticket.pnrCode)),
    domesticTicket: joinUnique(domestic.map((ticket) => ticket.ticketNumber)),
    domesticVendor: "",
    internationalFare: "",
    internationalPnr: joinUnique(international.map((ticket) => ticket.pnrCode)),
    internationalVendor: "",
  };
}

interface PassportReading {
  fields: PassportFields;
  unreadable: boolean;
}

/** One unreadable payload is one guest without details; a missing key would blank every guest. */
function readPassportDetails(encryptedPayload: string): PassportReading {
  if (!encryptedPayload) {
    return { fields: {}, unreadable: false };
  }
  try {
    const { encryptedAt: _encryptedAt, ...details } = decryptPassportDetails(encryptedPayload);
    return { fields: knownPassportFields(details), unreadable: false };
  } catch (error) {
    if (error instanceof EncryptionConfigurationError) {
      throw error;
    }
    return { fields: {}, unreadable: true };
  }
}

export function mapPassengerExportRow(row: PassengerExportSourceRow): PassengerExportSortableRow {
  const { fields } = readPassportDetails(row.encryptedPassportPayload);
  return {
    contactNo: row.contactNo,
    createdAt: row.createdAt,
    foodPreference: row.foodPreference,
    fullName: row.fullName,
    gender: row.gender,
    givenName: row.givenName,
    guardianNames: row.guardianNames,
    hotelAllocation: row.hotelAllocation,
    isMinor: row.isMinor,
    notTravelling: row.notTravelling,
    parentalConsentReceived: row.parentalConsentReceived,
    passport: {
      dateOfBirth: fields.dateOfBirth,
      expiryDate: fields.expiryDate,
      issueDate: fields.issueDate,
      nationality: fields.nationality,
      number: fields.number,
      placeOfIssue: fields.placeOfIssue,
      sex: fields.sex,
    },
    paymentType: row.paymentType,
    roomType: row.roomType,
    roomTypeConfirmed: row.roomTypeConfirmed,
    sourceDealerCode: row.sourceDealerCode,
    sourceDealerName: row.sourceDealerName,
    sourceDescription: row.sourceDescription,
    sourceGroup: row.sourceGroup,
    sourceRowNumber: row.sourceRowNumber,
    sourceRsoName: row.sourceRsoName,
    sourceSheet: row.sourceSheet,
    sourceSoName: row.sourceSoName,
    specialRequests: row.specialRequests,
    surname: row.surname,
    ticketing: buildTicketingExport(row.tickets),
    travelBatchCode: row.travelBatchCode,
    travelBatchId: row.travelBatchId,
    travelBatchReference: row.travelBatchReference,
    travelDate: row.travelDate,
    travelEndDate: row.travelEndDate,
    travelHub: row.travelHub,
    visa: row.visa,
    visaRequired: row.visaRequired,
    visaStatus: row.visaStatus,
  };
}

export function passportFactsOf(row: PassengerExportPassportRow): PassportFacts {
  return {
    ...readPassportDetails(row.encryptedPassportPayload),
    checkReason: row.passportCheck.reason,
    checkStatus: row.passportCheck.status,
    hasScan: row.passportCheck.hasScan,
    travelDate: row.travelDate,
  };
}

/**
 * A guest as the exceptions sheet needs them. The passport number and the birth date stop here:
 * the stored source chunk holds only what is wrong, and a hash that finds a shared number.
 */
export function mapPassportExceptionRow(
  row: PassengerExportSourceRow,
  today: string
): PassengerExportSortableRow {
  const facts = {
    ...passportFactsOf(row),
    hasNameParts: Boolean(clean(row.surname) || clean(row.givenName)),
  };
  const number = comparedPassportNumber(facts.fields.number);
  return {
    contactNo: row.contactNo,
    createdAt: row.createdAt,
    exception: {
      numberHash: number ? keyedHash(number) : undefined,
      problems: passportProblems(facts, today),
      status: PASSPORT_READINESS_LABELS[passportReadiness(facts)],
    },
    fullName: row.fullName,
    givenName: row.givenName,
    sourceRowNumber: row.sourceRowNumber,
    sourceSheet: row.sourceSheet,
    surname: row.surname,
    travelBatchReference: row.travelBatchReference,
  };
}

export function passengerExportSourceOrder(
  left: PassengerExportSortableRow,
  right: PassengerExportSortableRow
) {
  const leftImported = isRuntimeNumber(left.sourceRowNumber);
  const rightImported = isRuntimeNumber(right.sourceRowNumber);
  if (leftImported !== rightImported) {
    return leftImported ? -1 : 1;
  }
  if (leftImported && rightImported) {
    const sheet = String(left.sourceSheet ?? "").localeCompare(String(right.sourceSheet ?? ""));
    if (sheet !== 0) {
      return sheet;
    }
    if (left.sourceRowNumber !== right.sourceRowNumber) {
      return Number(left.sourceRowNumber) - Number(right.sourceRowNumber);
    }
  }
  if (left.createdAt !== right.createdAt) {
    return left.createdAt - right.createdAt;
  }
  return String(left.fullName).localeCompare(String(right.fullName));
}

const naturally = (left: string, right: string) =>
  left.localeCompare(right, "en", { numeric: true });

/**
 * As a hotel reads it: each group's rooms in order, Room 2 before Room 10, the people of one room
 * together, and who has no room yet at the end of their group.
 */
function roomOrder(left: PassengerExportSortableRow, right: PassengerExportSortableRow) {
  const batch = naturally(left.travelBatchReference ?? "", right.travelBatchReference ?? "");
  if (batch !== 0) {
    return batch;
  }
  const [leftRoom, rightRoom] = [writtenRoom(left), writtenRoom(right)];
  if (leftRoom && rightRoom) {
    return (
      naturally(roomKey(leftRoom), roomKey(rightRoom)) || passengerExportSourceOrder(left, right)
    );
  }
  if (leftRoom || rightRoom) {
    return leftRoom ? -1 : 1;
  }
  return passengerExportSourceOrder(left, right);
}

/** The order of the guests on this sheet: by room on the rooming list, as they came in elsewhere. */
export const passengerExportOrder = (kind: PassengerExportKind) =>
  kind === "rooming" ? roomOrder : passengerExportSourceOrder;

type RowOrder = ReturnType<typeof passengerExportOrder>;

export function serializePassengerExportChunk(rows: PassengerExportSortableRow[]) {
  const lines = rows.map((row) => JSON.stringify(row));
  if (lines.some((line) => Buffer.byteLength(line) > PASSENGER_EXPORT_MAX_ROW_BYTES)) {
    throw new ConvexError(
      "The details of one traveller are too long for the sheet. Tell an Admin."
    );
  }
  const payload = `${lines.join("\n")}${lines.length > 0 ? "\n" : ""}`;
  if (Buffer.byteLength(payload) > PASSENGER_EXPORT_MAX_CHUNK_BYTES) {
    throw new ConvexError("Passenger export source page exceeded the safe worker byte budget");
  }
  return payload;
}

function parseSortableRow(line: string): PassengerExportSortableRow {
  // SAFETY: a serialized line may be any JSON value; the checks below reject non-objects and
  // validate every required field before the row is used.
  const parsed = JSON.parse(line) as Partial<PassengerExportSortableRow> | null;
  if (!isRuntimeObject(parsed) || Array.isArray(parsed)) {
    throw new ConvexError("Passenger export source chunk is malformed");
  }
  const { createdAt, fullName, ...optionalFields } = parsed;
  if (!(isRuntimeNumber(createdAt) && isRuntimeString(fullName))) {
    throw new ConvexError("Passenger export source chunk is malformed");
  }
  return { ...optionalFields, createdAt, fullName };
}

async function writeLine(stream: ReturnType<typeof createWriteStream>, line: string) {
  if (!stream.write(`${line}\n`)) {
    await once(stream, "drain");
  }
}

async function mergeFileGroup(inputPaths: string[], outputPath: string, order: RowOrder) {
  const readers = inputPaths.map((path) => createInterface({ input: createReadStream(path) }));
  const iterators = readers.map((reader) => reader[Symbol.asyncIterator]());
  const current = await Promise.all(iterators.map((iterator) => iterator.next()));
  const output = createWriteStream(outputPath);
  const writeNextRow = async (): Promise<void> => {
    let selected = -1;
    let selectedRow: PassengerExportSortableRow | null = null;
    for (const [index, entry] of current.entries()) {
      if (entry?.done) {
        continue;
      }
      const row = parseSortableRow(entry.value);
      if (!selectedRow || order(row, selectedRow) < 0) {
        selected = index;
        selectedRow = row;
      }
    }
    if (selected < 0 || !selectedRow) {
      return;
    }
    await writeLine(output, JSON.stringify(selectedRow));
    current[selected] = await iterators[selected].next();
    await writeNextRow();
  };
  try {
    await writeNextRow();
    output.end();
    await once(output, "finish");
  } finally {
    for (const reader of readers) {
      reader.close();
    }
  }
}

export async function mergePassengerExportChunkFiles(
  paths: string[],
  directory: string,
  order: RowOrder = passengerExportSourceOrder
) {
  if (paths.length === 0) {
    const empty = join(directory, "merged-empty.jsonl");
    await writeFile(empty, "");
    return empty;
  }
  const mergeGeneration = async (active: string[], generation: number): Promise<string> => {
    if (active.length === 1) {
      return active[0];
    }
    const groups = Array.from(
      { length: Math.ceil(active.length / PASSENGER_EXPORT_MERGE_FAN_IN) },
      (_, index) =>
        active.slice(
          index * PASSENGER_EXPORT_MERGE_FAN_IN,
          (index + 1) * PASSENGER_EXPORT_MERGE_FAN_IN
        )
    );
    const next = await Promise.all(
      groups.map(async (group, index) => {
        const output = join(directory, `merge-${generation}-${index}.jsonl`);
        await mergeFileGroup(group, output, order);
        return output;
      })
    );
    return mergeGeneration(next, generation + 1);
  };
  return mergeGeneration([...paths], 0);
}

async function* rowsFromJsonLines(path: string): AsyncGenerator<PassengerExportRow> {
  const reader = createInterface({ input: createReadStream(path) });
  try {
    for await (const line of reader) {
      if (line) {
        yield parseSortableRow(line);
      }
    }
  } finally {
    reader.close();
  }
}

async function downloadSourceChunks(
  ctx: ActionCtx,
  operationId: Id<"passengerExportOperations">,
  directory: string
) {
  const paths: string[] = [];
  const downloadPage = async (afterPageIndex: number): Promise<number> => {
    const chunks = await ctx.runQuery(listPassengerExportSourceChunksRef, {
      afterPageIndex,
      operationId,
    });
    const downloaded = await Promise.all(
      chunks.map(async (chunk) => {
        const url = await ctx.storage.getUrl(chunk.storageId);
        if (!url) {
          throw new ConvexError("Passenger export source chunk is unavailable");
        }
        const response = await fetch(url);
        if (!response.ok) {
          throw new ConvexError("Passenger export source chunk could not be read");
        }
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength > PASSENGER_EXPORT_MAX_CHUNK_BYTES) {
          throw new ConvexError("Passenger export source chunk exceeded its byte budget");
        }
        const path = join(directory, `source-${chunk.pageIndex}.jsonl`);
        await writeFile(path, new Uint8Array(buffer));
        return { pageIndex: chunk.pageIndex, path, rowCount: chunk.rowCount };
      })
    );
    paths.push(...downloaded.map(({ path }) => path));
    const pageRowCount = downloaded.reduce((total, chunk) => total + chunk.rowCount, 0);
    const [lastChunk] = downloaded.slice(-1);
    if (chunks.length === 50 && lastChunk) {
      return pageRowCount + (await downloadPage(lastChunk.pageIndex));
    }
    return pageRowCount;
  };
  const rowCount = await downloadPage(-1);
  return { paths, rowCount };
}

async function finalizePassengerExport(
  ctx: ActionCtx,
  args: PassengerExportWorkerArgs,
  operation: Pick<
    Doc<"passengerExportOperations">,
    "jobCode" | "rowsProcessed" | "sourceChunkCount" | "verifiedPassportsOnly"
  >
) {
  if (!operation.jobCode) {
    throw new ConvexError("Passenger export source identity is incomplete");
  }
  const directory = await mkdtemp(join(tmpdir(), "citius-passenger-export-"));
  let finalStorageId: Id<"_storage"> | null = null;
  try {
    const chunks = await downloadSourceChunks(ctx, args.operationId, directory);
    if (
      chunks.paths.length !== (operation.sourceChunkCount ?? 0) ||
      chunks.rowCount !== operation.rowsProcessed
    ) {
      throw new ConvexError("Passenger export source manifest is incomplete");
    }
    const mergedPath = await mergePassengerExportChunkFiles(
      chunks.paths,
      directory,
      passengerExportOrder(args.exportKind)
    );
    const workbookPath = join(directory, "passenger-export.xlsx");
    const file = await writePassengerExportFile(
      args.exportKind,
      operation.jobCode,
      rowsFromJsonLines(mergedPath),
      workbookPath,
      indiaCalendarDate(Date.now())
    );
    if (file.rowCount !== operation.rowsProcessed) {
      throw new ConvexError("Passenger export workbook row count does not match its manifest");
    }
    finalStorageId = await ctx.storage.store(
      await openAsBlob(workbookPath, { type: WORKBOOK_MIME })
    );
    await ctx.runMutation(internal.crm.imports.stagePassengerExportArtifact, {
      fileName: file.fileName,
      leaseId: args.leaseId,
      operationId: args.operationId,
      storageId: finalStorageId,
    });
    await ctx.runMutation(internal.crm.imports.completePassengerExportOperation, {
      leaseId: args.leaseId,
      operationId: args.operationId,
      rowsProcessed: file.listedCount,
    });
    try {
      await ctx.runMutation(internal.crm.imports.logPassengerExport, {
        access: args.access,
        exportKind: args.exportKind,
        jobCardId: args.jobCardId,
        rowCount: file.listedCount,
        verifiedPassportsOnly:
          args.exportKind === "exceptions" ? undefined : exportsVerifiedPassportsOnly(operation),
      });
    } catch (activityError) {
      console.error("Failed to log completed passenger export:", failureName(activityError));
    }
  } catch (error) {
    if (finalStorageId) {
      await ctx.runMutation(internal.crm.imports.failPassengerExportOperation, {
        artifactDeleted: true,
        errorCode: classifyImportError(error) === "retryable" ? "retryable" : "export_failed",
        leaseId: args.leaseId,
        operationId: args.operationId,
      });
      await ctx.runMutation(internal.crm.storageReferences.deleteIfUnreferenced, {
        storageId: finalStorageId,
      });
    }
    throw error;
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

async function processPassengerExportPages(
  ctx: ActionCtx,
  args: PassengerExportWorkerArgs,
  operation: Doc<"passengerExportOperations">,
  pagesRemaining: number
): Promise<Doc<"passengerExportOperations"> | null> {
  if (pagesRemaining === 0) {
    return operation;
  }
  if (operation.sourceDone) {
    await finalizePassengerExport(ctx, args, operation);
    return null;
  }
  const cursorStart = operation.sourceCursor ?? "";
  const page = await ctx.runQuery(getPassengerExportSourcePageRef, {
    access: args.access,
    exportKind: args.exportKind,
    jobCardId: args.jobCardId,
    paginationOpts: {
      cursor: cursorStart || null,
      maximumRowsRead: CRM_LIST_MAX_ROWS_READ,
      numItems: PASSENGER_EXPORT_SOURCE_PAGE_SIZE,
    },
    verifiedPassportsOnly: exportsVerifiedPassportsOnly(operation),
  });
  const today = indiaCalendarDate(Date.now());
  const rows = page.page
    .map((row) =>
      args.exportKind === "exceptions"
        ? mapPassportExceptionRow(row, today)
        : mapPassengerExportRow(row)
    )
    .sort(passengerExportOrder(args.exportKind));
  const storageId = await ctx.storage.store(
    new Blob([serializePassengerExportChunk(rows)], { type: "application/x-ndjson" })
  );
  try {
    await ctx.runMutation(stagePassengerExportSourceChunkRef, {
      continueCursor: page.continueCursor,
      cursorStart,
      isDone: page.isDone,
      jobCode: page.jobCode,
      leaseId: args.leaseId,
      operationId: args.operationId,
      pageIndex: operation.sourceChunkCount ?? 0,
      rowCount: rows.length,
      storageId,
    });
  } catch (error) {
    await ctx.runMutation(internal.crm.storageReferences.deleteIfUnreferenced, { storageId });
    throw error;
  }
  const nextOperation = await ctx.runQuery(internal.crm.imports.getPassengerExportOperation, {
    operationId: args.operationId,
  });
  if (nextOperation?.status !== "running" || nextOperation.leaseId !== args.leaseId) {
    return null;
  }
  return processPassengerExportPages(ctx, args, nextOperation, pagesRemaining - 1);
}

export async function continuePassengerExportAction(
  ctx: ActionCtx,
  args: PassengerExportWorkerArgs
): Promise<null> {
  const operation = await ctx.runQuery(internal.crm.imports.getPassengerExportOperation, {
    operationId: args.operationId,
  });
  if (operation?.status !== "running" || operation.leaseId !== args.leaseId) {
    return null;
  }
  try {
    const nextOperation = await processPassengerExportPages(
      ctx,
      args,
      operation,
      PASSENGER_EXPORT_PAGES_PER_WORKER
    );
    if (!nextOperation) {
      return null;
    }
    await ctx.scheduler.runAfter(0, continuePassengerExportRef, args);
    return null;
  } catch (error) {
    await ctx.runMutation(internal.crm.imports.failPassengerExportOperation, {
      artifactDeleted: true,
      errorCode: classifyImportError(error) === "retryable" ? "retryable" : "export_failed",
      leaseId: args.leaseId,
      operationId: args.operationId,
    });
    throw error;
  }
}
