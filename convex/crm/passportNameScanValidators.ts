import { v } from "convex/values";

/**
 * Tables and validators for the Passport Name Scan (ADR 0021). Rows hold names only: never a
 * passport number, date, nationality, sex, MRZ text or OCR text.
 */

export const PASSPORT_NAME_SCAN_FILE_CAP = 300;
export const PASSPORT_NAME_SCAN_BATCH_SIZE = 3;
export const PASSPORT_NAME_SCAN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export const scanFileFailureValidator = v.union(
  v.literal("drive_rate_limited"),
  v.literal("file_not_accessible"),
  v.literal("google_unavailable"),
  v.literal("no_name_found"),
  v.literal("ocr_failed"),
  v.literal("too_large_for_drive_ocr"),
  v.literal("unsupported_type")
);

export const scanRunFailureValidator = v.union(
  v.literal("drive_rate_limited"),
  v.literal("folder_not_found"),
  v.literal("google_unavailable"),
  v.literal("insufficient_scope"),
  v.literal("needs_reconnect"),
  v.literal("not_a_folder"),
  v.literal("not_configured"),
  v.literal("not_connected"),
  v.literal("unexpected_error")
);

export const scanRunStatusValidator = v.union(
  v.literal("listing"),
  v.literal("scanning"),
  v.literal("completed"),
  v.literal("failed")
);

export const scanOcrStatusValidator = v.union(
  v.literal("queued"),
  v.literal("done"),
  v.literal("failed")
);

export const scanReviewStatusValidator = v.union(
  v.literal("pending"),
  v.literal("applied"),
  v.literal("dismissed")
);

export const scanNameSourceValidator = v.union(
  v.literal("mrz"),
  v.literal("mrz+visual"),
  v.literal("visual")
);

export const scanNameWarningValidator = v.union(
  v.literal("checksum_failed"),
  v.literal("completed_from_visual_zone"),
  v.literal("mrz_second_line_unreadable"),
  v.literal("mrz_visual_mismatch"),
  v.literal("no_machine_readable_zone"),
  v.literal("possibly_truncated")
);

export const googleDriveConnectionStatusValidator = v.union(
  v.literal("connected"),
  v.literal("needs_reconnect")
);

export const passportNameScanTables = {
  // The one Google account the CRM reads Drive through. A singleton keyed "crm".
  googleDriveConnections: {
    accountEmail: v.string(),
    connectedAt: v.number(),
    connectedBy: v.id("staffUsers"),
    /** AES-256-GCM (ENCRYPTION_KEY) of the refresh token; never returned to a browser. */
    encryptedRefreshToken: v.string(),
    key: v.literal("crm"),
    needsReconnectSince: v.optional(v.number()),
    scopes: v.array(v.string()),
    status: googleDriveConnectionStatusValidator,
  },
  // A pending OAuth state: SHA-256 digest only, bound to the Admin who started it.
  googleDriveOAuthStates: {
    createdAt: v.number(),
    expiresAt: v.number(),
    staffId: v.id("staffUsers"),
    stateDigest: v.string(),
  },
  passportNameScanResults: {
    appliedAt: v.optional(v.number()),
    appliedBy: v.optional(v.id("staffUsers")),
    appliedTravellerId: v.optional(v.id("travellers")),
    createdAt: v.number(),
    driveFileId: v.string(),
    driveFileName: v.string(),
    driveMimeType: v.optional(v.string()),
    failureCode: v.optional(scanFileFailureValidator),
    givenNames: v.optional(v.string()),
    jobCardId: v.id("jobCards"),
    mrzChecksumValid: v.optional(v.boolean()),
    ocrStatus: scanOcrStatusValidator,
    possiblyTruncated: v.optional(v.boolean()),
    reviewStatus: scanReviewStatusValidator,
    runId: v.id("passportNameScanRuns"),
    source: v.optional(scanNameSourceValidator),
    suggestedTravellerId: v.optional(v.id("travellers")),
    surname: v.optional(v.string()),
    /** Drive refused to delete the temporary OCR Doc after retries. */
    tempDocNotDeleted: v.optional(v.boolean()),
    updatedAt: v.number(),
    warnings: v.array(scanNameWarningValidator),
  },
  passportNameScanRuns: {
    cleanupFailures: v.number(),
    completedAt: v.optional(v.number()),
    createdAt: v.number(),
    createdBy: v.id("staffUsers"),
    failedFiles: v.number(),
    failureCode: v.optional(scanRunFailureValidator),
    folderId: v.string(),
    jobCardId: v.id("jobCards"),
    moreThanCap: v.boolean(),
    namedFiles: v.number(),
    processedFiles: v.number(),
    /** Start of the latest scan of this folder; retention counts 30 days from here. */
    startedAt: v.number(),
    status: scanRunStatusValidator,
    totalFiles: v.number(),
    updatedAt: v.number(),
  },
};
