import { v } from "convex/values";

/**
 * Tables and validators for the Passport Name Scan (ADR 0021). Rows hold names only: never a
 * passport number, date, nationality, sex, MRZ text or OCR text.
 */

export const PASSPORT_NAME_SCAN_FILE_CAP = 300;
export const PASSPORT_NAME_SCAN_BATCH_SIZE = 3;
export const PASSPORT_NAME_SCAN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** An active scan with no progress for this long is stalled and may be restarted. */
export const PASSPORT_NAME_SCAN_STALL_MS = 5 * 60 * 1000;
/** Shown file names are cut to this many characters after redaction. */
export const PASSPORT_NAME_SCAN_FILE_LABEL_MAX = 80;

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
  v.literal("folder_bound_elsewhere"),
  v.literal("folder_binding_changed"),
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
  v.literal("needs_reconnect"),
  // An Admin disconnected but Google has not confirmed the revoke: scans stay blocked and the
  // encrypted token is kept only to retry the revoke.
  v.literal("revoke_pending")
);

export const googleDriveRevocationReasonValidator = v.union(
  // A different Google account replaced this one.
  v.literal("replaced"),
  // A fresh grant the CRM obtained but refused to store (stale state or demoted Admin).
  v.literal("refused_grant")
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
    /** Bumped by every write; writers compare-and-set against the revision they read. */
    revision: v.number(),
    revokeAttempts: v.optional(v.number()),
    revokeNextAttemptAt: v.optional(v.number()),
    revokeRequestedAt: v.optional(v.number()),
    scopes: v.array(v.string()),
    status: googleDriveConnectionStatusValidator,
  },
  // A pending OAuth state: SHA-256 digest only, bound to the Admin who started it.
  googleDriveOAuthStates: {
    createdAt: v.number(),
    /** The connection (and its revision) this sign-in will replace; absent when none existed. */
    expectedConnectionId: v.optional(v.id("googleDriveConnections")),
    expectedRevision: v.optional(v.number()),
    expiresAt: v.number(),
    staffId: v.id("staffUsers"),
    stateDigest: v.string(),
  },
  // Google grants the CRM no longer uses, kept encrypted only until Google confirms the revoke.
  googleDriveRevocations: {
    accountEmail: v.string(),
    attempts: v.number(),
    createdAt: v.number(),
    encryptedRefreshToken: v.string(),
    lastAttemptAt: v.optional(v.number()),
    nextAttemptAt: v.number(),
    reason: googleDriveRevocationReasonValidator,
  },
  // Which Drive folder a Job Card reads passports from. A folder belongs to one Job Card only.
  passportNameScanFolderBindings: {
    boundAt: v.number(),
    boundBy: v.id("staffUsers"),
    folderId: v.string(),
    jobCardId: v.id("jobCards"),
  },
  passportNameScanResults: {
    appliedAt: v.optional(v.number()),
    appliedBy: v.optional(v.id("staffUsers")),
    appliedTravellerId: v.optional(v.id("travellers")),
    createdAt: v.number(),
    driveFileId: v.string(),
    driveMimeType: v.optional(v.string()),
    /** Drive's version (or modified time) when the file was last read; a change re-reads it. */
    driveRevision: v.optional(v.string()),
    failureCode: v.optional(scanFileFailureValidator),
    /** The Drive file name with digit runs, dates and MRZ-like text replaced; never the raw name. */
    fileLabel: v.string(),
    givenNames: v.optional(v.string()),
    jobCardId: v.id("jobCards"),
    mrzChecksumValid: v.optional(v.boolean()),
    ocrStatus: scanOcrStatusValidator,
    possiblyTruncated: v.optional(v.boolean()),
    /** The file is no longer in the folder: hidden from review and apply. */
    removedFromFolder: v.optional(v.boolean()),
    reviewStatus: scanReviewStatusValidator,
    runId: v.id("passportNameScanRuns"),
    source: v.optional(scanNameSourceValidator),
    suggestedTravellerId: v.optional(v.id("travellers")),
    surname: v.optional(v.string()),
    /** Drive refused to delete the temporary OCR Doc; the cleanup job retries it. */
    tempDocNotDeleted: v.optional(v.boolean()),
    updatedAt: v.number(),
    warnings: v.array(scanNameWarningValidator),
  },
  passportNameScanRuns: {
    /** Each start or restart gets a new attempt; work carrying an older attempt does nothing. */
    attempt: v.number(),
    /** Temporary OCR Docs Drive has not yet confirmed deleted. */
    cleanupPending: v.number(),
    completedAt: v.optional(v.number()),
    createdAt: v.number(),
    createdBy: v.id("staffUsers"),
    failedFiles: v.number(),
    failureCode: v.optional(scanRunFailureValidator),
    folderId: v.string(),
    /** Last progress from the background work; an old heartbeat means the scan stalled. */
    heartbeatAt: v.number(),
    jobCardId: v.id("jobCards"),
    moreThanCap: v.boolean(),
    namedFiles: v.number(),
    /** Files in the folder that did not fit under the per-scan cap and were not recorded. */
    omittedFiles: v.number(),
    processedFiles: v.number(),
    /** The starter may move this Job Card to a new folder (Admin or Operations Head). */
    rebindAllowed: v.optional(v.boolean()),
    /** Start of the latest scan of this folder; retention counts 30 days from here. */
    startedAt: v.number(),
    status: scanRunStatusValidator,
    totalFiles: v.number(),
    updatedAt: v.number(),
  },
};
