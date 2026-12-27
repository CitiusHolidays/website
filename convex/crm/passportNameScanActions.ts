"use node";

import type { Infer } from "convex/values";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { internalAction } from "../_generated/server";
import { encryptPassportFields } from "../lib/encryption";
import { type DriveToken, driveAccessToken } from "./googleDriveConnectionActions";
import {
  type DriveFolderFile,
  type DriveOcrResult,
  GoogleDriveError,
  type GoogleDriveFailure,
  listFolderFiles,
  ocrFileText,
} from "./lib/googleDriveApi";
import { extractPassportDetails } from "./lib/passportDetailsExtraction";
import { extractPassportName } from "./lib/passportNameExtraction";
import type { fileOutcomeValidator } from "./passportNameScans";
import { PASSPORT_NAME_SCAN_FILE_CAP } from "./passportNameScanValidators";
import { indiaCalendarDate } from "./referenceTimePolicy";

/**
 * The Passport Name Scan's Google Drive work (ADR 0021, ADR 0022), in small scheduled batches.
 * OCR text and Drive file names live only in this action's memory: names order the listing and are
 * then dropped, and OCR text is parsed here. The passport name is passed on as read; every other
 * passport field is encrypted here first, so no mutation sees it in the clear. Logs carry counts
 * and failure codes, never names, file names or text. Every step carries the run's attempt; each
 * file read checks it before the Drive calls that start new work, and the mutations discard work
 * from a superseded attempt.
 */

/** A batch starts no new file after this long, leaving time to delete the last temporary Doc. */
export const BATCH_TIME_BUDGET_MS = 4 * 60 * 1000;

type RunFailure =
  | "drive_rate_limited"
  | "folder_not_found"
  | "google_unavailable"
  | "insufficient_scope"
  | "listing_incomplete"
  | "needs_reconnect"
  | "not_a_folder"
  | "not_configured"
  | "not_connected"
  | "unexpected_error";

type FileOutcome = Infer<typeof fileOutcomeValidator>;
type FileFailure = Extract<FileOutcome, { kind: "failure" }>["failureCode"];

const attemptArgs = { attempt: v.number(), runId: v.id("passportNameScanRuns") };

function runFailureFor(code: GoogleDriveFailure): RunFailure {
  switch (code) {
    case "folder_not_found":
    case "file_not_accessible":
      return "folder_not_found";
    case "not_a_folder":
      return "not_a_folder";
    case "rate_limited":
      return "drive_rate_limited";
    case "insufficient_scope":
      return "insufficient_scope";
    case "listing_incomplete":
      return "listing_incomplete";
    case "google_unavailable":
      return "google_unavailable";
    case "invalid_grant":
    case "unauthorized":
      return "needs_reconnect";
    default:
      return "unexpected_error";
  }
}

function fileFailureFor(code: GoogleDriveFailure): FileFailure {
  switch (code) {
    case "too_large_for_drive_ocr":
      return "too_large_for_drive_ocr";
    case "rate_limited":
      return "drive_rate_limited";
    case "file_not_accessible":
    case "insufficient_scope":
      return "file_not_accessible";
    case "google_unavailable":
      return "google_unavailable";
    default:
      return "ocr_failed";
  }
}

/**
 * The listing as the scan stores it: Drive file names are used here only to order the files,
 * then dropped. A file's label is its place in that order ("Passport 12 of 42").
 */
function orderedListing(files: DriveFolderFile[]) {
  return [...files]
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id))
    .map((file, index) => ({
      id: file.id,
      mimeType: file.mimeType,
      ordinal: index + 1,
      revision: file.revision,
      size: file.size,
    }));
}

export const listFolder = internalAction({
  args: attemptArgs,
  handler: async (ctx, args): Promise<null> => {
    const run: { folderId: string } | null = await ctx.runQuery(
      internal.crm.passportNameScans.getRunForListing,
      args
    );
    if (!run) {
      return null;
    }
    const token = await driveAccessToken(ctx);
    if (!token.ok) {
      await ctx.runMutation(internal.crm.passportNameScans.failRun, {
        ...args,
        failureCode: token.failure,
      });
      return null;
    }
    try {
      const listing = await listFolderFiles(
        fetch,
        token.token,
        run.folderId,
        PASSPORT_NAME_SCAN_FILE_CAP
      );
      await ctx.runMutation(internal.crm.passportNameScans.recordListing, {
        ...args,
        complete: listing.complete,
        files: orderedListing(listing.files),
        moreThanCap: listing.moreThanCap,
      });
      console.log(
        `Passport name scan listed ${listing.files.length} files${listing.complete ? "" : " (incomplete: cap reached)"}`
      );
    } catch (error) {
      const failureCode =
        error instanceof GoogleDriveError ? runFailureFor(error.code) : "unexpected_error";
      console.error(`Passport name scan listing failed: ${failureCode}`);
      await ctx.runMutation(internal.crm.passportNameScans.failRun, { ...args, failureCode });
    }
    return null;
  },
  returns: v.null(),
});

interface ClaimedFile {
  driveFileId: string;
  mimeType: string;
  resultId: Id<"passportNameScanResults">;
}

/** One file read, or `superseded` when the attempt ended before or during the read. */
type FileRead = FileOutcome | { kind: "superseded" };

async function readOneFile(
  ctx: ActionCtx,
  args: { attempt: number; runId: Id<"passportNameScanRuns"> },
  token: DriveToken,
  file: ClaimedFile
): Promise<FileRead> {
  let ocr: DriveOcrResult<Id<"passportNameScanTempDocs">>;
  try {
    ocr = await ocrFileText(
      fetch,
      token.token,
      { id: file.driveFileId, mimeType: file.mimeType, name: "" },
      {
        recordTempDoc: async (driveFileId) => {
          const recorded: { current: boolean; tempDocId: Id<"passportNameScanTempDocs"> } =
            await ctx.runMutation(internal.crm.passportNameScans.recordTempDoc, {
              ...args,
              accountEmail: token.accountEmail,
              driveFileId,
              generation: token.generation,
            });
          return { current: recorded.current, ref: recorded.tempDocId };
        },
        stillCurrent: () =>
          ctx.runMutation(internal.crm.passportNameScans.beginFileRead, {
            ...args,
            resultId: file.resultId,
          }),
      }
    );
  } catch (error) {
    // No temporary Doc exists, or it was deleted before the error was raised.
    return {
      failureCode: error instanceof GoogleDriveError ? fileFailureFor(error.code) : "ocr_failed",
      kind: "failure",
    };
  }
  if (ocr.tempDoc?.deleted) {
    // Only a confirmed delete clears the record; otherwise the cleanup job retries it by id.
    await ctx.runMutation(internal.crm.passportNameScans.forgetTempDocs, {
      tempDocIds: [ocr.tempDoc.ref],
    });
  }
  if (!ocr.ok) {
    return ocr.failure === "superseded"
      ? { kind: "superseded" }
      : { failureCode: fileFailureFor(ocr.failure), kind: "failure" };
  }
  const name = extractPassportName(ocr.text);
  if (!name.ok) {
    return { failureCode: name.failure, kind: "failure" };
  }
  const details = extractPassportDetails(ocr.text, indiaCalendarDate(Date.now()));
  return {
    detailsCiphertext:
      details.fieldsRead.length > 0 ? encryptPassportFields(details.fields) : undefined,
    detailsRead: details.fieldsRead,
    detailsWarnings: details.warnings,
    givenNames: name.givenNames,
    kind: "name",
    mrzChecksumValid: name.mrzChecksumValid,
    possiblyTruncated: name.possiblyTruncated,
    source: name.source,
    surname: name.surname,
    warnings: name.warnings,
  };
}

export const processBatch = internalAction({
  args: attemptArgs,
  handler: async (ctx, args): Promise<null> => {
    const startedAt = Date.now();
    const queued: ClaimedFile[] | null = await ctx.runMutation(
      internal.crm.passportNameScans.claimBatch,
      args
    );
    if (queued === null) {
      return null;
    }
    const token = queued.length > 0 ? await driveAccessToken(ctx) : null;
    if (token && !token.ok) {
      await ctx.runMutation(internal.crm.passportNameScans.failRun, {
        ...args,
        failureCode: token.failure,
      });
      return null;
    }
    const failures: string[] = [];
    let rateLimited = false;
    let read = 0;
    for (const file of queued) {
      if (!token?.ok || Date.now() - startedAt > BATCH_TIME_BUDGET_MS) {
        // The rest stay queued for the next batch.
        break;
      }
      // biome-ignore lint/performance/noAwaitInLoops: files are read one at a time to stay inside Drive's rate limits, and each read checks the attempt first.
      const outcome = await readOneFile(ctx, args, token, file).catch(
        // One file that breaks the reader fails on its own; the rest of the batch goes on.
        (): FileRead => ({ failureCode: "ocr_failed", kind: "failure" })
      );
      if (outcome.kind === "superseded") {
        // A newer attempt owns the run: let go of the file and stop without recording anything.
        await ctx.runMutation(internal.crm.passportNameScans.abandonFileRead, {
          ...args,
          resultId: file.resultId,
        });
        return null;
      }
      read += 1;
      if (outcome.kind === "failure") {
        failures.push(outcome.failureCode);
        rateLimited ||= outcome.failureCode === "drive_rate_limited";
      }
      await ctx.runMutation(internal.crm.passportNameScans.recordFileOutcome, {
        ...args,
        outcome,
        resultId: file.resultId,
      });
      if (rateLimited) {
        // Drive asked to slow down: the rest stay queued for the batch after the pause.
        break;
      }
    }
    console.log(
      `Passport name scan batch: ${read} of ${queued.length} files, ${failures.length} failed${failures.length ? ` (${failures.join(",")})` : ""}`
    );
    await ctx.runMutation(internal.crm.passportNameScans.continueOrFinish, {
      ...args,
      rateLimited,
    });
    return null;
  },
  returns: v.null(),
});
