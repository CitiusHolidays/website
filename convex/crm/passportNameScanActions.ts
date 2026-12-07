"use node";

import type { Infer } from "convex/values";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalAction } from "../_generated/server";
import { driveAccessToken } from "./googleDriveConnectionActions";
import {
  GoogleDriveError,
  type GoogleDriveFailure,
  listFolderFiles,
  ocrFileText,
} from "./lib/googleDriveApi";
import { extractPassportName } from "./lib/passportNameExtraction";
import type { fileOutcomeValidator } from "./passportNameScans";
import { PASSPORT_NAME_SCAN_FILE_CAP } from "./passportNameScanValidators";

/**
 * The Passport Name Scan's Google Drive work (ADR 0021), in small scheduled batches. OCR text
 * lives only in this action's memory: it is parsed here and only the name is passed on. Logs
 * carry counts and failure codes, never names, file names or text. Every step carries the run's
 * attempt, so work from a superseded attempt is discarded by the mutations it calls.
 */

/** A batch starts no new file after this long, leaving time to delete the last temporary Doc. */
export const BATCH_TIME_BUDGET_MS = 4 * 60 * 1000;

type RunFailure =
  | "drive_rate_limited"
  | "folder_not_found"
  | "google_unavailable"
  | "insufficient_scope"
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
        files: listing.files.map((file) => ({
          id: file.id,
          mimeType: file.mimeType,
          name: file.name,
          revision: file.revision,
          size: file.size,
        })),
        moreThanCap: listing.moreThanCap,
      });
      console.log(
        `Passport name scan listed ${listing.files.length} files${listing.moreThanCap ? " (cap reached)" : ""}`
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

async function readOneFile(
  token: string,
  file: { id: string; mimeType: string; resultId: Id<"passportNameScanResults"> }
): Promise<FileOutcome> {
  try {
    const ocr = await ocrFileText(
      fetch,
      token,
      { id: file.id, mimeType: file.mimeType, name: "" },
      { createdAt: Date.now(), resultId: file.resultId }
    );
    if (!ocr.ok) {
      return {
        failureCode: fileFailureFor(ocr.failure),
        kind: "failure",
        tempDocNotDeleted: !ocr.tempDocDeleted,
      };
    }
    const name = extractPassportName(ocr.text);
    if (!name.ok) {
      return { failureCode: name.failure, kind: "failure", tempDocNotDeleted: !ocr.tempDocDeleted };
    }
    return {
      givenNames: name.givenNames,
      kind: "name",
      mrzChecksumValid: name.mrzChecksumValid,
      possiblyTruncated: name.possiblyTruncated,
      source: name.source,
      surname: name.surname,
      tempDocNotDeleted: !ocr.tempDocDeleted,
      warnings: name.warnings,
    };
  } catch (error) {
    // The temporary Doc was never created, so there is nothing to delete.
    return {
      failureCode: error instanceof GoogleDriveError ? fileFailureFor(error.code) : "ocr_failed",
      kind: "failure",
      tempDocNotDeleted: false,
    };
  }
}

export const processBatch = internalAction({
  args: attemptArgs,
  handler: async (ctx, args): Promise<null> => {
    const startedAt = Date.now();
    const queued: Array<{
      driveFileId: string;
      mimeType: string;
      resultId: Id<"passportNameScanResults">;
    }> | null = await ctx.runMutation(internal.crm.passportNameScans.claimBatch, args);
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
      if (Date.now() - startedAt > BATCH_TIME_BUDGET_MS) {
        // The rest stay queued for the next batch.
        break;
      }
      // biome-ignore lint/performance/noAwaitInLoops: files are read one at a time to stay inside Drive's rate limits.
      const outcome = await readOneFile(token?.ok ? token.token : "", {
        id: file.driveFileId,
        mimeType: file.mimeType,
        resultId: file.resultId,
      });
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
