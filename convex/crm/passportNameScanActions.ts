"use node";

import type { Infer } from "convex/values";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { internalAction } from "../_generated/server";
import {
  type DriveFolderFile,
  GoogleDriveError,
  type GoogleDriveFailure,
  listFolderFiles,
  ocrFileText,
  refreshAccessToken,
} from "./lib/googleDriveApi";
import { decryptRefreshToken } from "./lib/googleDriveTokenCrypto";
import { extractPassportName } from "./lib/passportNameExtraction";
import type { fileOutcomeValidator } from "./passportNameScans";
import { PASSPORT_NAME_SCAN_FILE_CAP } from "./passportNameScanValidators";

/**
 * The Passport Name Scan's Google Drive work (ADR 0021), in small scheduled batches. OCR text
 * lives only in this action's memory: it is parsed here and only the name is passed on. Logs
 * carry counts and failure codes, never names, file names or text.
 */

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

async function accessToken(
  ctx: ActionCtx
): Promise<{ ok: true; token: string } | { failure: RunFailure; ok: false }> {
  const clientId = process.env.GOOGLE_DRIVE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_DRIVE_CLIENT_SECRET?.trim();
  if (!(clientId && clientSecret)) {
    return { failure: "not_configured", ok: false };
  }
  const secret: {
    encryptedRefreshToken: string;
    status: "connected" | "needs_reconnect";
  } | null = await ctx.runQuery(internal.crm.googleDriveConnection.getConnectionSecret, {});
  if (!secret) {
    return { failure: "not_connected", ok: false };
  }
  if (secret.status === "needs_reconnect") {
    return { failure: "needs_reconnect", ok: false };
  }
  try {
    const token = await refreshAccessToken(fetch, {
      clientId,
      clientSecret,
      refreshToken: decryptRefreshToken(secret.encryptedRefreshToken),
    });
    return { ok: true, token };
  } catch (error) {
    if (error instanceof GoogleDriveError && error.code === "invalid_grant") {
      await ctx.runMutation(internal.crm.googleDriveConnection.markNeedsReconnect, {});
      return { failure: "needs_reconnect", ok: false };
    }
    if (error instanceof GoogleDriveError && error.code === "google_unavailable") {
      return { failure: "google_unavailable", ok: false };
    }
    return { failure: "unexpected_error", ok: false };
  }
}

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
  args: { runId: v.id("passportNameScanRuns") },
  handler: async (ctx, args): Promise<null> => {
    const run: { folderId: string } | null = await ctx.runQuery(
      internal.crm.passportNameScans.getRunForListing,
      {
        runId: args.runId,
      }
    );
    if (!run) {
      return null;
    }
    const token = await accessToken(ctx);
    if (!token.ok) {
      await ctx.runMutation(internal.crm.passportNameScans.failRun, {
        failureCode: token.failure,
        runId: args.runId,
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
        files: listing.files.map((file) => ({
          id: file.id,
          mimeType: file.mimeType,
          name: file.name,
        })),
        moreThanCap: listing.moreThanCap,
        runId: args.runId,
      });
      console.log(
        `Passport name scan listed ${listing.files.length} files${listing.moreThanCap ? " (cap reached)" : ""}`
      );
    } catch (error) {
      const failureCode =
        error instanceof GoogleDriveError ? runFailureFor(error.code) : "unexpected_error";
      console.error(`Passport name scan listing failed: ${failureCode}`);
      await ctx.runMutation(internal.crm.passportNameScans.failRun, {
        failureCode,
        runId: args.runId,
      });
    }
    return null;
  },
  returns: v.null(),
});

async function readOneFile(token: string, file: DriveFolderFile): Promise<FileOutcome> {
  try {
    const ocr = await ocrFileText(fetch, token, file);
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
  args: { runId: v.id("passportNameScanRuns") },
  handler: async (ctx, args): Promise<null> => {
    const queued: Array<{
      driveFileId: string;
      mimeType: string;
      resultId: Id<"passportNameScanResults">;
    }> | null = await ctx.runQuery(internal.crm.passportNameScans.nextQueuedFiles, {
      runId: args.runId,
    });
    if (queued === null) {
      return null;
    }
    const token = queued.length > 0 ? await accessToken(ctx) : null;
    if (token && !token.ok) {
      await ctx.runMutation(internal.crm.passportNameScans.failRun, {
        failureCode: token.failure,
        runId: args.runId,
      });
      return null;
    }
    const failures: string[] = [];
    let rateLimited = false;
    for (const file of queued) {
      // biome-ignore lint/performance/noAwaitInLoops: files are read one at a time to stay inside Drive's rate limits.
      const outcome = await readOneFile(token?.ok ? token.token : "", {
        id: file.driveFileId,
        mimeType: file.mimeType,
        name: "",
      });
      if (outcome.kind === "failure") {
        failures.push(outcome.failureCode);
        rateLimited ||= outcome.failureCode === "drive_rate_limited";
      }
      await ctx.runMutation(internal.crm.passportNameScans.recordFileOutcome, {
        outcome,
        resultId: file.resultId,
      });
    }
    console.log(
      `Passport name scan batch: ${queued.length} files, ${failures.length} failed${failures.length ? ` (${failures.join(",")})` : ""}`
    );
    await ctx.runMutation(internal.crm.passportNameScans.continueOrFinish, {
      rateLimited,
      runId: args.runId,
    });
    return null;
  },
  returns: v.null(),
});
