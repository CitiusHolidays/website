import { type Infer, v } from "convex/values";
import { literalUnion } from "../lib/literalValidators";
import {
  scanNameSourceValidator,
  scanNameWarningValidator,
  scannedPassportDetailsFields,
} from "./passportNameScanValidators";

/**
 * Tables of the trip's passports (ADR 0023): one Drive folder per Job Card, the drops staff make,
 * each file on its way to a traveller, and what the CRM still has to delete in Drive. The only
 * passport data held in the clear is the name read, as in a Passport Name Scan row. The name a file
 * had on somebody's phone or computer is never stored.
 */

/** The most files one drop takes. */
export const TRIP_PASSPORT_DROP_LIMIT = 500;

/**
 * Fields every traveller must have and no passport tells. One made from a passport holds what an
 * import puts there too, and names them here, so a screen can say "not recorded".
 */
export const TRAVELLER_FIELDS_NOT_ON_PASSPORT = [
  "foodPreference",
  "guestType",
  "paymentType",
  "roomType",
  "visaRequired",
] as const;
export const travellerNotRecordedFieldValidator = literalUnion(TRAVELLER_FIELDS_NOT_ON_PASSPORT);

/** A folder: `waiting` until Drive confirmed it, `gone` once a person binned or deleted it there. */
export const tripFolderStatusValidator = literalUnion(["waiting", "ready", "gone"]);

export const TRIP_PASSPORT_STATUSES = [
  /** In the folder, not yet copied into the CRM. */
  "fetching",
  /** In the CRM, not yet in the folder. */
  "saving",
  "reading",
  /** A traveller has it. */
  "done",
  /** Needs a person. */
  "waiting",
  "failed",
  /** A person said it is not a passport. */
  "dismissed",
] as const;
export const tripPassportStatusValidator = literalUnion(TRIP_PASSPORT_STATUSES);
export type TripPassportStatus = Infer<typeof tripPassportStatusValidator>;

export const tripPassportOutcomeValidator = literalUnion([
  "created",
  "completed",
  /** The traveller already had this passport, picture and details. */
  "same_passport",
  /** The folder holds the very same file twice. */
  "same_file",
]);
export type TripPassportOutcome = Infer<typeof tripPassportOutcomeValidator>;

export const TRIP_PASSPORT_REASONS = [
  "adult_child_differs",
  "already_verified",
  "birth_date_differs",
  "birth_year_unclear",
  "check_digits_wrong",
  "details_differ",
  "details_unreadable",
  "gender_differs",
  "name_cut_short",
  "names_disagree",
  "no_machine_readable_lines",
  "no_passport_found",
  "number_differs",
  "number_on_other_name",
  "number_on_several",
  "one_name_only",
  "same_name_two_passports",
  "several_passports",
  "several_same_name",
  "similar_name",
  "trip_too_large",
  "undone",
  "which_group",
] as const;
export const tripPassportReasonValidator = literalUnion(TRIP_PASSPORT_REASONS);
export type TripPassportReason = Infer<typeof tripPassportReasonValidator>;

export const TRIP_PASSPORT_FAILURES = [
  "access_changed",
  "copy_missing",
  "drive_unavailable",
  "file_gone_from_drive",
  "photo_unreadable",
  "read_failed",
  "read_interrupted",
  "too_large",
  "unsupported_type",
] as const;
export const tripPassportFailureValidator = literalUnion(TRIP_PASSPORT_FAILURES);
export type TripPassportFailure = Infer<typeof tripPassportFailureValidator>;

/** How many files stand where. Kept in step by the one function that moves a file. */
export const tripPassportCountsValidator = v.object({
  completed: v.number(),
  created: v.number(),
  dismissed: v.number(),
  failed: v.number(),
  processing: v.number(),
  same: v.number(),
  waiting: v.number(),
});
export type TripPassportCounts = Infer<typeof tripPassportCountsValidator>;

/** The traveller fields a passport can fill in, as they stood before or after it did. */
const filledFieldsValidator = v.object({
  gender: v.optional(v.string()),
  givenName: v.optional(v.string()),
  isMinor: v.optional(v.boolean()),
  passportStatus: v.optional(v.string()),
  surname: v.optional(v.string()),
});

/** What undo needs. Details are ciphertext, and go with the row. */
const undoValidator = v.object({
  after: filledFieldsValidator,
  before: filledFieldsValidator,
  /** The details as they were; absent when the traveller had none. */
  detailsBefore: v.optional(
    v.object({
      checkWarnings: scannedPassportDetailsFields.detailsWarnings,
      driveFileId: v.optional(v.string()),
      encryptedPayload: v.string(),
      expiryDate: v.optional(v.string()),
      /** The picture the traveller had, which the file holds while they have this one. */
      fileName: v.optional(v.string()),
      lastFour: v.optional(v.string()),
      mimeType: v.optional(v.string()),
      passportNumberHash: v.optional(v.string()),
    })
  ),
  /** The details' revision this step left; another one means somebody changed them since. */
  revision: v.number(),
  /** The copy the traveller took over, to know whether they still have it. */
  storageId: v.optional(v.id("_storage")),
  /** The traveller holds this file's own copy. */
  tookCopy: v.boolean(),
  /** When this step last wrote the traveller; another time means somebody edited them since. */
  travellerUpdatedAt: v.number(),
  /** The traveller was made by this step, with this visa record. */
  visaRecordId: v.optional(v.id("visaRecords")),
});

export const tripPassportTables = {
  /**
   * What Drive must still delete. A row goes once Google confirms, or an Admin says they deleted it
   * by hand. While it stands, the file is never picked up from the folder again.
   */
  tripPassportDriveDeletions: {
    accountEmail: v.string(),
    attempts: v.number(),
    /** The content to delete. When Drive has another now, somebody replaced it, and it stays. */
    checksum: v.optional(v.string()),
    createdAt: v.number(),
    driveFileId: v.string(),
    /** An Admin deletes it by hand: Google refused, or the folder holds files that are not the CRM's. */
    exhausted: v.boolean(),
    /** Whose file it was. When it is in another trip's folder now, it stays. */
    jobCardId: v.optional(v.id("jobCards")),
    kind: literalUnion(["file", "folder"]),
    nextAttemptAt: v.number(),
    /** The server that made it in Drive (`lib/driveServer`); no other one deletes it. */
    server: v.optional(v.string()),
  },
  tripPassportDrops: {
    /** Files that reached the CRM, one already on the trip included. */
    arrived: v.number(),
    /** The browser's own id for the drop, so that a repeated start is one drop. */
    clientDropId: v.optional(v.string()),
    counts: tripPassportCountsValidator,
    createdAt: v.number(),
    /** Absent for files somebody put into the folder themselves. */
    createdBy: v.optional(v.id("staffUsers")),
    expected: v.number(),
    finishedAt: v.optional(v.number()),
    jobCardId: v.id("jobCards"),
    lastActivityAt: v.number(),
    /** No more files are coming. */
    sealedAt: v.optional(v.number()),
    travelBatchId: v.optional(v.id("travelBatches")),
  },
  tripPassportFiles: {
    /** Whose authority the work runs on; absent for a file somebody put into the folder. */
    actorStaffId: v.optional(v.id("staffUsers")),
    attempts: v.number(),
    candidateTravellerIds: v.optional(v.array(v.id("travellers"))),
    /** Grows with every claim: work from an older claim does nothing. */
    claim: v.number(),
    /** SHA-256 of the file as it came, to know the same file again. */
    contentHash: v.optional(v.string()),
    createdAt: v.number(),
    ...scannedPassportDetailsFields,
    driveAccount: v.optional(v.string()),
    /** Drive's own checksum of the content the CRM knows: another one there is another passport. */
    driveChecksum: v.optional(v.string()),
    /** Reserved before the upload, so that a repeated upload is the same file. */
    driveFileId: v.optional(v.string()),
    /** The server whose folder it is in (`lib/driveServer`). */
    driveServer: v.optional(v.string()),
    dropId: v.id("tripPassportDrops"),
    /** When work is next due. A claim moves it on, so work that died is picked up again. */
    dueAt: v.optional(v.number()),
    failureCode: v.optional(tripPassportFailureValidator),
    givenNames: v.optional(v.string()),
    inDrive: v.boolean(),
    jobCardId: v.id("jobCards"),
    mimeType: v.string(),
    nameSource: v.optional(scanNameSourceValidator),
    nameWarnings: v.optional(v.array(scanNameWarningValidator)),
    outcome: v.optional(tripPassportOutcomeValidator),
    reason: v.optional(tripPassportReasonValidator),
    reasonFields: scannedPassportDetailsFields.detailsRead,
    renameDue: v.optional(v.boolean()),
    /** Grows whenever what a person is looking at changes. */
    revision: v.number(),
    /**
     * Who settled it; absent when it was automatic. On one that waits: who decided something about it
     * that was taken back since.
     */
    settledBy: v.optional(v.id("staffUsers")),
    size: v.number(),
    status: tripPassportStatusValidator,
    /** The CRM's encrypted copy, until a traveller's passport takes it over. */
    storageId: v.optional(v.id("_storage")),
    surname: v.optional(v.string()),
    /**
     * Who has it. Set from the start for a passport staff uploaded to one traveller: that one is only
     * copied to the folder, from the traveller's own file, and never read here.
     */
    travellerId: v.optional(v.id("travellers")),
    undo: v.optional(undoValidator),
    updatedAt: v.number(),
  },
  tripPassportFolders: {
    /** The account it is made in; set together with the folder id. */
    accountEmail: v.optional(v.string()),
    /** The name Drive last confirmed; the wanted one comes from the Job Card. */
    appliedName: v.optional(v.string()),
    attempts: v.number(),
    createdAt: v.number(),
    /** Files in folders inside this one, which are not read; staff are told once. Absent for none. */
    filesInside: v.optional(v.number()),
    /** Reserved at Google before the folder is made, so that a retry makes the same folder. */
    folderId: v.optional(v.string()),
    jobCardId: v.id("jobCards"),
    /** Digest of the last listing; the same one means nothing to do. */
    listingDigest: v.optional(v.string()),
    /** When Drive has work to do for it; absent when it is as it should be. */
    nextAttemptAt: v.optional(v.number()),
    /** The server that makes it (`lib/driveServer`). For any other one the trip has no folder. */
    server: v.optional(v.string()),
    status: tripFolderStatusValidator,
    updatedAt: v.number(),
  },
  /** A few workers read side by side; each row is one worker's turn. */
  tripPassportLanes: { lane: v.number(), leaseUntil: v.number(), turn: v.number() },
  /** One row per trip with passports: the numbers its page shows. */
  tripPassportTrips: {
    counts: tripPassportCountsValidator,
    jobCardId: v.id("jobCards"),
    updatedAt: v.number(),
  },
};
