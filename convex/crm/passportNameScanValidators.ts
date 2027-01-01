import { v } from "convex/values";
import { literalUnion } from "../lib/literalValidators";
import { PASSPORT_DETAIL_FIELDS, PASSPORT_DETAIL_WARNINGS } from "./lib/passportFields";

/**
 * Tables and validators for the Passport Name Scan (ADR 0021, ADR 0022). Names are the only
 * passport data a row holds in the clear. The number, dates, nationality, sex and places are
 * held as ciphertext only, beside which fields were read and what staff should look at. MRZ
 * text, OCR text and Drive file names are never stored. The invariants these tables serve are
 * listed, with the tests that enforce them, in docs/passport-name-scan-invariants.md.
 */

export const PASSPORT_NAME_SCAN_FILE_CAP = 300;
export const PASSPORT_NAME_SCAN_BATCH_SIZE = 3;
/** An active scan with no progress for this long is stalled and may be restarted. */
export const PASSPORT_NAME_SCAN_STALL_MS = 5 * 60 * 1000;

export const scanFileFailureValidator = v.union(
  v.literal("drive_rate_limited"),
  v.literal("file_not_accessible"),
  v.literal("google_unavailable"),
  v.literal("no_name_found"),
  v.literal("ocr_failed"),
  // Reading this file was under way when the scan stalled or its worker died; a restart skips it
  // so one bad file cannot stop the scan again. A new version of the file is read.
  v.literal("read_interrupted"),
  v.literal("too_large_for_drive_ocr"),
  v.literal("unsupported_type")
);

export const scanRunFailureValidator = v.union(
  // The scan's starter lost the authority to bind this folder, or the Job Card was deleted.
  v.literal("access_changed"),
  v.literal("drive_rate_limited"),
  v.literal("folder_bound_elsewhere"),
  v.literal("folder_binding_changed"),
  v.literal("folder_not_found"),
  v.literal("google_unavailable"),
  v.literal("insufficient_scope"),
  // Drive sent a listing page that was malformed, truncated or too large: nothing was recorded.
  v.literal("listing_incomplete"),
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

export const passportDetailFieldValidator = literalUnion(PASSPORT_DETAIL_FIELDS);

export const passportDetailWarningValidator = literalUnion(PASSPORT_DETAIL_WARNINGS);

/**
 * The passport details one file gave, as every step after the Drive action sees them: encrypted
 * there with the passport details format, beside content-free facts about the reading.
 */
export const scannedPassportDetailsFields = {
  /** Absent when no field was read, and once the row no longer waits for review. */
  detailsCiphertext: v.optional(v.string()),
  /** Absent on rows read before the scan took more than names. */
  detailsRead: v.optional(v.array(passportDetailFieldValidator)),
  detailsWarnings: v.optional(v.array(passportDetailWarningValidator)),
};

/**
 * The stored connection status. The connection row is never deleted: disconnecting clears the
 * token and moves it to the revoke queue. "Disconnecting" is not a stored status: it is a
 * non-empty revoke queue, which blocks every new sign-in until Google confirms each revoke.
 */
export const googleDriveConnectionStatusValidator = v.union(
  v.literal("disconnected"),
  v.literal("connected"),
  v.literal("needs_reconnect")
);

export const googleDriveRevocationReasonValidator = v.union(
  // An Admin disconnected the account.
  v.literal("disconnected"),
  // A fresh grant the CRM refused to store: missing scope, account lookup failed, the sign-in
  // went stale, or the Admin who started it lost Admin.
  v.literal("refused_grant")
);

export const passportNameScanTables = {
  /**
   * The one Google account the CRM reads Drive through: a singleton keyed "crm", never deleted.
   * `generation` only grows. It bumps on every status change, and a sign-in saves only at the
   * generation it started from.
   */
  googleDriveConnections: {
    accountEmail: v.optional(v.string()),
    connectedAt: v.optional(v.number()),
    connectedBy: v.optional(v.id("staffUsers")),
    /** AES-256-GCM (ENCRYPTION_KEY) of the refresh token; never returned to a browser. */
    encryptedRefreshToken: v.optional(v.string()),
    generation: v.number(),
    key: v.literal("crm"),
    needsReconnectSince: v.optional(v.number()),
    scopes: v.optional(v.array(v.string())),
    status: googleDriveConnectionStatusValidator,
  },
  /**
   * A sign-in: the SHA-256 digest of its OAuth state, the Admin who started it and the connection
   * generation it saw. Once Google's callback consumes it, the row stays until the sign-in's
   * outcome is recorded, and no other sign-in may start meanwhile.
   */
  googleDriveOAuthStates: {
    consumedAt: v.optional(v.number()),
    createdAt: v.number(),
    expiresAt: v.number(),
    generation: v.number(),
    staffId: v.id("staffUsers"),
    stateDigest: v.string(),
  },
  /** Grants the CRM no longer uses, kept encrypted only until Google confirms the revoke. */
  googleDriveRevocations: {
    /** Absent when Google issued the grant but the account lookup failed. */
    accountEmail: v.optional(v.string()),
    attempts: v.number(),
    createdAt: v.number(),
    encryptedRefreshToken: v.string(),
    /** Automatic retries stopped: an Admin revokes it at Google, then presses Retry. */
    exhausted: v.boolean(),
    lastAttemptAt: v.optional(v.number()),
    nextAttemptAt: v.number(),
    reason: googleDriveRevocationReasonValidator,
  },
  /** Who applied a result row to which traveller, kept apart from the row's review state. */
  passportNameScanApplications: {
    appliedAt: v.number(),
    appliedBy: v.id("staffUsers"),
    jobCardId: v.id("jobCards"),
    resultId: v.id("passportNameScanResults"),
    /** The row's review revision the staff member reviewed. */
    reviewRevision: v.number(),
    runId: v.id("passportNameScanRuns"),
    travellerId: v.id("travellers"),
  },
  // Which Drive folder a Job Card reads passports from. A folder belongs to one Job Card only.
  passportNameScanFolderBindings: {
    boundAt: v.number(),
    boundBy: v.id("staffUsers"),
    folderId: v.string(),
    jobCardId: v.id("jobCards"),
  },
  passportNameScanResults: {
    createdAt: v.number(),
    ...scannedPassportDetailsFields,
    driveFileId: v.string(),
    driveMimeType: v.optional(v.string()),
    /** Drive's version (or modified time) when the file was last read; a change re-reads it. */
    driveRevision: v.optional(v.string()),
    failureCode: v.optional(scanFileFailureValidator),
    givenNames: v.optional(v.string()),
    jobCardId: v.id("jobCards"),
    /** The row's guest was deleted or anonymised: this version of the file stores no details. */
    keepsNoDetails: v.optional(v.boolean()),
    mrzChecksumValid: v.optional(v.boolean()),
    ocrStatus: scanOcrStatusValidator,
    /**
     * The file's place, from 1, in the folder ordered by Drive name. The portal shows
     * "Passport 12 of 42"; the file name itself never leaves the Drive action.
     */
    ordinal: v.number(),
    possiblyTruncated: v.optional(v.boolean()),
    /** The attempt that began reading this queued file; cleared when its outcome is recorded. */
    readingAttempt: v.optional(v.number()),
    /** The file is no longer in the folder: hidden from review and apply. */
    removedFromFolder: v.optional(v.boolean()),
    /** Bumps whenever the row is reset or read; an apply must name the revision it reviewed. */
    reviewRevision: v.number(),
    reviewStatus: scanReviewStatusValidator,
    runId: v.id("passportNameScanRuns"),
    source: v.optional(scanNameSourceValidator),
    suggestedTravellerId: v.optional(v.id("travellers")),
    surname: v.optional(v.string()),
    updatedAt: v.number(),
    warnings: v.array(scanNameWarningValidator),
  },
  passportNameScanRuns: {
    /** Each start or restart gets a new attempt; work carrying an older attempt does nothing. */
    attempt: v.number(),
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
    /** Start of the latest scan of this folder. Retention counts from the trip's end, not from here. */
    startedAt: v.number(),
    status: scanRunStatusValidator,
    totalFiles: v.number(),
    updatedAt: v.number(),
  },
  /**
   * Every temporary OCR Doc, recorded with the account that created it before its text is read.
   * The row goes only when that account's delete succeeds or Google says the Doc is gone.
   */
  passportNameScanTempDocs: {
    accountEmail: v.string(),
    /** Cleanup deletes Drive refused; the job backs off after each, like the revoke queue. */
    attempts: v.number(),
    createdAt: v.number(),
    driveFileId: v.string(),
    /** Automatic cleanup gave up: an Admin deletes the Doc in Drive by hand. */
    exhausted: v.boolean(),
    generation: v.number(),
    /** When the cleanup job may next try deleting it. */
    nextAttemptAt: v.number(),
    /** The scan it belongs to; absent for a Doc of a trip's own passports (ADR 0023). */
    runId: v.optional(v.id("passportNameScanRuns")),
    /** The server that made it (`lib/driveServer`); no other one deletes it. */
    server: v.optional(v.string()),
  },
};
