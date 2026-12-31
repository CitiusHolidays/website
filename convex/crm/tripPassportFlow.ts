import { type Infer, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internalMutation } from "../_generated/server";
import { deleteStorageFile, publishWorkflowNotification } from "./lib";
import { thisServer } from "./lib/driveServer";
import { driveName } from "./lib/googleDriveFiles";
import { passportFileExtension } from "./lib/passportFileType";
import { checkPassportName } from "./lib/passportNameExtraction";
import { passportDetailsOf, readPassportPayload } from "./passportDetailsWrite";
import { TEMP_DOC_STALE_MS } from "./passportNameScans";
import {
  scanNameSourceValidator,
  scanNameWarningValidator,
  scannedPassportDetailsFields,
} from "./passportNameScanValidators";
import { deleteUnusedCopy, eraseFile, isInOurDrive } from "./tripPassportErase";
import { ensureFolder, retireFolder } from "./tripPassportFolders";
import {
  actingAccess,
  addFile,
  isCleared,
  LEASE_MS,
  maySeePassports,
  moveFile,
  NO_READING,
  queueDriveDeletion,
  removeFile,
  requireSwitchedOn,
  requireTripWork,
  tripPassportsOn,
  wakeLanes,
} from "./tripPassportState";
import {
  type TripPassportFailure,
  type TripPassportReason,
  tripPassportFailureValidator,
  tripPassportReasonValidator,
} from "./tripPassportTables";
import { applyPassport, decideForTrip } from "./tripPassportWrites";

/**
 * The transactions a passport file goes through on its way to a traveller (ADR 0023): claimed by one
 * worker, saved to Drive, read, decided. `tripPassportActions` does the Drive and file work between
 * them. Every step names the claim it works on, and checks again that the switch is on and that
 * whoever dropped the file may still do this; a step that is no longer wanted changes nothing.
 */

type File = Doc<"tripPassportFiles">;

/** A file that keeps failing, or that keeps killing its worker, stops here. */
const MAX_ATTEMPTS = 4;
const RETRY_BASE_MS = 30 * 1000;
const RETRY_MAX_MS = 30 * 60 * 1000;
/** Drive is not connected: the sweep looks again this often. */
const DRIVE_AWAY_MS = 14 * 60 * 1000;
/** Work due later than this is left to the sweep. */
const WAKE_WITHIN_MS = 5 * 60 * 1000;
const CLAIM_LOOKS = 20;
const IN_WORK = new Set(["fetching", "reading", "saving"]);

const claimedWork = v.object({
  claim: v.number(),
  /** The account `driveFileId` belongs to; another one can neither read nor use it. */
  driveAccount: v.optional(v.string()),
  driveFileId: v.optional(v.string()),
  /** The CRM put the file into Drive, so both hold the same bytes. */
  fileId: v.id("tripPassportFiles"),
  jobCardId: v.id("jobCards"),
  kind: v.union(
    v.literal("fetching"),
    v.literal("reading"),
    v.literal("rename"),
    v.literal("saving")
  ),
  mimeType: v.string(),
  /** What the file is called in Drive. */
  name: v.string(),
  size: v.number(),
  storageId: v.optional(v.id("_storage")),
});
export type ClaimedWork = Infer<typeof claimedWork>;

const WORD_START = /(^|[\s'-])(\p{L})/gu;

/** "SURNAME Given Names.jpg" once a traveller has it, "Passport.jpg" before. */
function tidyName(file: File, traveller: Doc<"travellers"> | null) {
  const given = (traveller?.givenName ?? "")
    .toLowerCase()
    .replace(WORD_START, (_, before: string, letter: string) => before + letter.toUpperCase());
  const name = driveName((traveller?.surname ?? "").toUpperCase(), given) || traveller?.fullName;
  return `${name || "Passport"}${passportFileExtension(file.mimeType)}`;
}

async function release(ctx: MutationCtx, lane: Doc<"tripPassportLanes">, now: number) {
  await ctx.db.patch("tripPassportLanes", lane._id, { leaseUntil: 0 });
  const next = await ctx.db
    .query("tripPassportFiles")
    .withIndex("by_dueAt", (q) => q.gt("dueAt", now))
    .first();
  if (next?.dueAt && next.dueAt - now <= WAKE_WITHIN_MS) {
    await ctx.scheduler.runAfter(next.dueAt - now, internal.crm.tripPassportFlow.wake, {});
  }
}

export const wake = internalMutation({
  args: {},
  handler: async (ctx) => {
    await wakeLanes(ctx);
    return null;
  },
  returns: v.null(),
});

async function fail(ctx: MutationCtx, file: File, failureCode: TripPassportFailure) {
  await moveFile(ctx, file, { dueAt: undefined, failureCode, status: "failed" });
}

/** The work a due file needs, or null after settling a file that needs none. */
async function claimFile(ctx: MutationCtx, file: File, now: number): Promise<ClaimedWork | null> {
  const job = await ctx.db.get("jobCards", file.jobCardId);
  if (!job) {
    await eraseFile(ctx, file);
    return null;
  }
  const traveller = file.travellerId ? await ctx.db.get("travellers", file.travellerId) : null;
  const working = IN_WORK.has(file.status);
  if (!working) {
    const again =
      file.renameDue && file.inDrive && isInOurDrive(file) && file.attempts < MAX_ATTEMPTS;
    if (!(again && file.driveFileId)) {
      await ctx.db.patch("tripPassportFiles", file._id, { dueAt: undefined, renameDue: undefined });
      return null;
    }
  } else if (!(await actingAccess(ctx, file, job))) {
    await fail(ctx, file, "access_changed");
    return null;
  } else if (file.status === "fetching" && !isInOurDrive(file)) {
    // Of the server this database was copied from.
    await fail(ctx, file, "file_gone_from_drive");
    return null;
  } else if (file.attempts >= MAX_ATTEMPTS) {
    await fail(ctx, file, file.failureCode ?? "read_interrupted");
    return null;
  }
  const claim = file.claim + 1;
  await ctx.db.patch("tripPassportFiles", file._id, {
    attempts: file.attempts + 1,
    claim,
    // Also when this worker dies: the file is due again once no worker can still be on it.
    dueAt: now + LEASE_MS,
  });
  // A passport staff uploaded to one traveller is the traveller's file; this row has no copy.
  const details = traveller && working ? await passportDetailsOf(ctx, traveller._id) : null;
  return {
    claim,
    driveAccount: file.driveAccount,
    driveFileId: file.driveFileId,
    fileId: file._id,
    jobCardId: file.jobCardId,
    kind:
      file.status === "fetching" || file.status === "reading" || file.status === "saving"
        ? file.status
        : "rename",
    mimeType: file.mimeType,
    name: tidyName(file, traveller),
    size: file.size,
    storageId: file.storageId ?? details?.storageId,
  };
}

/** The next due file for one lane, or null when the lane may rest. */
export const claimNext = internalMutation({
  args: { lane: v.number(), turn: v.number() },
  handler: async (ctx, args) => {
    const lane = await ctx.db
      .query("tripPassportLanes")
      .withIndex("by_lane", (q) => q.eq("lane", args.lane))
      .first();
    if (!lane || lane.turn !== args.turn) {
      return null;
    }
    const now = Date.now();
    if (!(await tripPassportsOn(ctx, now))) {
      await ctx.db.patch("tripPassportLanes", lane._id, { leaseUntil: 0 });
      return null;
    }
    for (let looks = 0; looks < CLAIM_LOOKS; looks += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: each look starts from what the last one left.
      const file = await ctx.db
        .query("tripPassportFiles")
        .withIndex("by_dueAt", (q) => q.gt("dueAt", 0).lte("dueAt", now))
        .first();
      if (!file) {
        await release(ctx, lane, now);
        return null;
      }
      const work = await claimFile(ctx, file, now);
      if (work) {
        await ctx.db.patch("tripPassportLanes", lane._id, { leaseUntil: now + LEASE_MS });
        return work;
      }
    }
    // Only files that needed no work so far: come back in a fresh transaction.
    await ctx.db.patch("tripPassportLanes", lane._id, { leaseUntil: 0 });
    await wakeLanes(ctx);
    return null;
  },
  returns: v.union(claimedWork, v.null()),
});

const stepArgs = { claim: v.number(), fileId: v.id("tripPassportFiles") };

/**
 * The file and its Job Card, only while this claim is the current one, the switch is on and the
 * dropper may still do this. Switched off, the file is let go and picked up again later.
 */
async function currentWork(
  ctx: MutationCtx,
  args: { claim: number; fileId: Id<"tripPassportFiles"> }
) {
  const file = await ctx.db.get("tripPassportFiles", args.fileId);
  if (!file || file.claim !== args.claim || !IN_WORK.has(file.status)) {
    return null;
  }
  const job = await ctx.db.get("jobCards", file.jobCardId);
  if (!job) {
    await eraseFile(ctx, file);
    return null;
  }
  if (!(await tripPassportsOn(ctx))) {
    await ctx.db.patch("tripPassportFiles", file._id, {
      attempts: 0,
      claim: file.claim + 1,
      dueAt: Date.now(),
    });
    return null;
  }
  const access = await actingAccess(ctx, file, job);
  if (!access) {
    await fail(ctx, file, "access_changed");
    return null;
  }
  return { access, file, job };
}

/** Whether a worker may go on; asked before each Drive call that starts new work. */
export const stillWanted = internalMutation({
  args: stepArgs,
  handler: async (ctx, args) => (await currentWork(ctx, args)) !== null,
  returns: v.boolean(),
});

/** Stores the id reserved for the file in Drive, before the upload, and returns the one that counts. */
export const reserveDriveFile = internalMutation({
  args: { ...stepArgs, accountEmail: v.string(), driveFileId: v.string() },
  handler: async (ctx, args) => {
    const work = await currentWork(ctx, args);
    if (!work) {
      return null;
    }
    const { file } = work;
    const isOurs = isInOurDrive(file);
    if (isOurs && file.driveFileId && file.driveAccount === args.accountEmail) {
      return file.driveFileId;
    }
    if (file.driveFileId && file.driveAccount) {
      // Reserved in an account the CRM has left, or by another server; it may or may not be there.
      await queueDriveDeletion(ctx, {
        accountEmail: file.driveAccount,
        driveFileId: file.driveFileId,
        jobCardId: file.jobCardId,
        kind: "file",
        server: file.driveServer,
      });
    }
    await ctx.db.patch("tripPassportFiles", file._id, {
      driveAccount: args.accountEmail,
      driveFileId: args.driveFileId,
      driveServer: thisServer(),
    });
    return args.driveFileId;
  },
  returns: v.union(v.string(), v.null()),
});

/** Swaps the CRM's copy for the converted one (HEIC to JPEG). */
export const replaceCopy = internalMutation({
  args: { ...stepArgs, mimeType: v.string(), size: v.number(), storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    const file = await ctx.db.get("tripPassportFiles", args.fileId);
    if (file?.storageId === args.storageId) {
      // Sent twice: the first one did it, and the file has this copy whatever happened since.
      return true;
    }
    const work = await currentWork(ctx, args);
    if (!work) {
      await deleteUnusedCopy(ctx, args.storageId);
      return false;
    }
    await ctx.db.patch("tripPassportFiles", work.file._id, {
      mimeType: args.mimeType,
      size: args.size,
      storageId: args.storageId,
    });
    await deleteStorageFile(ctx, work.file.storageId, "trip passport");
    return true;
  },
  returns: v.boolean(),
});

/**
 * Drive has the file. One the CRM let go of meanwhile is deleted there again, so nothing is left in
 * Drive that no record knows.
 */
export const savedToDrive = internalMutation({
  args: {
    ...stepArgs,
    accountEmail: v.string(),
    checksum: v.optional(v.string()),
    driveFileId: v.string(),
    /** Sent by the worker, because the file's own row can be gone by now. */
    jobCardId: v.id("jobCards"),
  },
  handler: async (ctx, args) => {
    const file = await ctx.db.get("tripPassportFiles", args.fileId);
    if (!file || file.driveFileId !== args.driveFileId) {
      await queueDriveDeletion(ctx, {
        accountEmail: args.accountEmail,
        driveFileId: args.driveFileId,
        jobCardId: args.jobCardId,
        kind: "file",
        server: thisServer(),
      });
      return false;
    }
    await ctx.db.patch("tripPassportFiles", file._id, {
      driveChecksum: args.checksum,
      inDrive: true,
    });
    const work = await currentWork(ctx, args);
    if (work?.file.status !== "saving") {
      return work !== null;
    }
    const { travellerId } = file;
    if (!travellerId) {
      await moveFile(ctx, work.file, { attempts: 0, failureCode: undefined, status: "reading" });
      return true;
    }
    // Uploaded to this traveller by staff: the folder has it now, and nothing is read.
    const details = await passportDetailsOf(ctx, travellerId);
    if (details && !details.driveFileId) {
      await ctx.db.patch("passportDetails", details._id, { driveFileId: args.driveFileId });
    }
    await moveFile(ctx, work.file, {
      attempts: 0,
      dueAt: undefined,
      failureCode: undefined,
      outcome: "completed",
      status: "done",
    });
    return false;
  },
  returns: v.boolean(),
});

/** The folder was binned or deleted in Drive: the trip gets another, and the file goes there. */
export const lostFolder = internalMutation({
  args: { ...stepArgs, folderId: v.id("tripPassportFolders") },
  handler: async (ctx, args) => {
    await retireFolder(ctx, args.folderId);
    const work = await currentWork(ctx, args);
    if (work) {
      const { file } = work;
      if (file.driveFileId && file.driveAccount) {
        await queueDriveDeletion(ctx, {
          accountEmail: file.driveAccount,
          driveFileId: file.driveFileId,
          jobCardId: file.jobCardId,
          kind: "file",
          server: file.driveServer,
        });
      }
      await ctx.db.patch("tripPassportFiles", file._id, {
        claim: file.claim + 1,
        driveAccount: undefined,
        driveFileId: undefined,
        driveServer: undefined,
        dueAt: Date.now(),
      });
    }
    return null;
  },
  returns: v.null(),
});

/** The CRM has its own copy of a file somebody put into the folder. */
export const fetchedFromDrive = internalMutation({
  args: {
    ...stepArgs,
    contentHash: v.string(),
    mimeType: v.string(),
    size: v.number(),
    storageId: v.id("_storage"),
  },
  handler: async (ctx, args) => {
    const work = await currentWork(ctx, args);
    if (work?.file.status === "reading" && work.file.storageId === args.storageId) {
      // Sent twice: the first one did it.
      return true;
    }
    if (work?.file.status !== "fetching") {
      await deleteUnusedCopy(ctx, args.storageId);
      return false;
    }
    const { file } = work;
    const { contentHash, mimeType, size, storageId } = args;
    const twin = (
      await ctx.db
        .query("tripPassportFiles")
        .withIndex("by_jobCardId_and_contentHash", (q) =>
          q.eq("jobCardId", file.jobCardId).eq("contentHash", contentHash)
        )
        .take(2)
    ).find((row) => row._id !== file._id);
    if (twin) {
      await deleteStorageFile(ctx, storageId, "trip passport");
      await moveFile(ctx, file, {
        contentHash,
        dueAt: undefined,
        outcome: "same_file",
        status: "done",
      });
      return false;
    }
    await moveFile(ctx, file, {
      attempts: 0,
      contentHash,
      failureCode: undefined,
      mimeType,
      size,
      status: "reading",
      storageId,
    });
    return true;
  },
  returns: v.boolean(),
});

const deferReason = v.union(
  v.literal("drive_away"),
  v.literal("drive_busy"),
  v.literal("drive_unavailable"),
  v.literal("read_failed")
);

/** Puts a file off. Drive being away or busy is nobody's fault and never uses up its tries. */
export const defer = internalMutation({
  args: { ...stepArgs, why: deferReason },
  handler: async (ctx, args) => {
    const file = await ctx.db.get("tripPassportFiles", args.fileId);
    if (!file || file.claim !== args.claim) {
      return null;
    }
    const blameless = args.why === "drive_away" || args.why === "drive_busy";
    const delay =
      args.why === "drive_away"
        ? DRIVE_AWAY_MS
        : Math.min(RETRY_BASE_MS * 2 ** Math.max(0, file.attempts - 1), RETRY_MAX_MS);
    if (!blameless && file.attempts >= MAX_ATTEMPTS && IN_WORK.has(file.status)) {
      await fail(ctx, file, failureOf(args.why));
      return null;
    }
    await ctx.db.patch("tripPassportFiles", file._id, {
      attempts: blameless ? Math.max(0, file.attempts - 1) : file.attempts,
      claim: file.claim + 1,
      dueAt: Date.now() + delay,
      failureCode: blameless ? file.failureCode : failureOf(args.why),
    });
    return null;
  },
  returns: v.null(),
});

function failureOf(why: Infer<typeof deferReason>): TripPassportFailure {
  return why === "read_failed" ? "read_failed" : "drive_unavailable";
}

export const failFile = internalMutation({
  args: { ...stepArgs, failureCode: tripPassportFailureValidator },
  handler: async (ctx, args) => {
    const work = await currentWork(ctx, args);
    if (work) {
      await fail(ctx, work.file, args.failureCode);
    }
    return null;
  },
  returns: v.null(),
});

/** The name in Drive is as it should be, or is not the CRM's to change. */
export const renamed = internalMutation({
  args: stepArgs,
  handler: async (ctx, args) => {
    const file = await ctx.db.get("tripPassportFiles", args.fileId);
    if (file?.claim === args.claim && !IN_WORK.has(file.status)) {
      await ctx.db.patch("tripPassportFiles", file._id, {
        attempts: 0,
        dueAt: undefined,
        renameDue: undefined,
      });
    }
    return null;
  },
  returns: v.null(),
});

/** Records a temporary OCR Doc the moment Drive made it, as a Passport Name Scan does. */
export const recordTempDoc = internalMutation({
  args: {
    ...stepArgs,
    accountEmail: v.string(),
    driveFileId: v.string(),
    generation: v.number(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const tempDocId = await ctx.db.insert("passportNameScanTempDocs", {
      accountEmail: args.accountEmail,
      attempts: 0,
      createdAt: now,
      driveFileId: args.driveFileId,
      exhausted: false,
      generation: args.generation,
      nextAttemptAt: now + TEMP_DOC_STALE_MS,
      server: thisServer(),
    });
    return { current: (await currentWork(ctx, args)) !== null, tempDocId };
  },
  returns: v.object({ current: v.boolean(), tempDocId: v.id("passportNameScanTempDocs") }),
});

export const readingValidator = v.union(
  v.object({
    ...scannedPassportDetailsFields,
    givenNames: v.string(),
    kind: v.literal("name"),
    mrzChecksumValid: v.boolean(),
    possiblyTruncated: v.boolean(),
    source: scanNameSourceValidator,
    surname: v.string(),
    warnings: v.array(scanNameWarningValidator),
  }),
  v.object({ kind: v.literal("nothing"), reason: tripPassportReasonValidator })
);

/** The Travel Batch a new traveller joins, or null when somebody has to say. */
async function groupFor(ctx: MutationCtx, file: File) {
  const [drop, batches] = await Promise.all([
    ctx.db.get("tripPassportDrops", file.dropId),
    ctx.db
      .query("travelBatches")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", file.jobCardId))
      .take(2),
  ]);
  if (drop?.travelBatchId) {
    const batch = await ctx.db.get("travelBatches", drop.travelBatchId);
    return batch?.jobCardId === file.jobCardId ? { travelBatch: batch } : null;
  }
  return batches.length > 1 ? null : { travelBatch: batches[0] ?? null };
}

type NameReading = Extract<Infer<typeof readingValidator>, { kind: "name" }>;
type Work = NonNullable<Awaited<ReturnType<typeof currentWork>>>;

const SETTLED = { attempts: 0, dueAt: undefined, failureCode: undefined };

async function wait(
  ctx: MutationCtx,
  file: File,
  reason: TripPassportReason,
  more: Partial<File> = {}
) {
  await moveFile(ctx, file, { ...SETTLED, ...more, reason, status: "waiting" });
  return null;
}

/** Decides and writes one reading that has a name; the payload to merge, when it needs that. */
async function settleReading(
  ctx: MutationCtx,
  { access, file, job }: Work,
  reading: NameReading,
  mergedPayload: string | undefined
) {
  const names = checkPassportName(reading.givenNames, reading.surname);
  if (!names.ok) {
    return await wait(ctx, file, "no_passport_found");
  }
  const { detailsCiphertext = "", detailsRead, detailsWarnings = [] } = reading;
  const fields = (await readPassportPayload(detailsCiphertext)) ?? {};
  const decision = await decideForTrip(ctx, job._id, {
    details: fields,
    detailsWarnings,
    givenNames: names.givenNames,
    mrzChecksumValid: reading.mrzChecksumValid,
    nameWarnings: reading.warnings,
    possiblyTruncated: reading.possiblyTruncated,
    surname: names.surname,
  });
  const read = {
    detailsCiphertext,
    detailsRead,
    detailsWarnings,
    givenNames: names.givenNames,
    nameSource: reading.source,
    nameWarnings: reading.warnings,
    surname: names.surname,
  };
  if (decision.kind === "wait") {
    return await wait(ctx, file, decision.reason, {
      ...read,
      candidateTravellerIds: decision.candidates,
      reasonFields: decision.fields,
    });
  }
  if (decision.kind === "same") {
    await moveFile(ctx, file, {
      ...SETTLED,
      ...NO_READING,
      dueAt: Date.now(),
      outcome: "same_passport",
      renameDue: true,
      status: "done",
      travellerId: decision.travellerId,
    });
    return null;
  }
  const group = decision.kind === "create" ? await groupFor(ctx, file) : { travelBatch: null };
  if (!group) {
    return await wait(ctx, file, "which_group", read);
  }
  const traveller =
    decision.kind === "complete" ? await ctx.db.get("travellers", decision.travellerId) : null;
  const result = await applyPassport(ctx, {
    access,
    details: { ciphertext: detailsCiphertext, fields },
    // The warnings go with the details into the staff check.
    file: { ...file, detailsWarnings },
    job,
    mergedPayload,
    names,
    target: traveller ? { kind: "complete", traveller } : { kind: "create", ...group },
  });
  if (result.kind === "needsMerge") {
    return { mergeWith: result.storedPayload };
  }
  return result.kind === "unreadable"
    ? await wait(ctx, file, "details_unreadable", {
        ...read,
        candidateTravellerIds: traveller ? [traveller._id] : [],
      })
    : null;
}

/**
 * Decides one reading in the transaction that writes it, so two files read side by side see each
 * other. Asks for a merged payload when stored and read details have to become one: only an action
 * can encrypt.
 */
export const recordReading = internalMutation({
  args: { ...stepArgs, mergedPayload: v.optional(v.string()), reading: readingValidator },
  handler: async (ctx, args) => {
    const work = await currentWork(ctx, args);
    if (work?.file.status !== "reading") {
      return null;
    }
    const { reading } = args;
    return reading.kind === "nothing"
      ? await wait(ctx, work.file, reading.reason)
      : await settleReading(ctx, work, reading, args.mergedPayload);
  },
  returns: v.union(v.null(), v.object({ mergeWith: v.string() })),
});

/**
 * Takes one uploaded file in, already encrypted. The very same file on the same trip is that file
 * again, wherever its first copy got to; one that failed or never finished starts over.
 */
export const receive = internalMutation({
  args: {
    contentHash: v.string(),
    dropId: v.string(),
    mimeType: v.string(),
    size: v.number(),
    storageId: v.id("_storage"),
  },
  handler: async (ctx, args) => {
    const dropId = ctx.db.normalizeId("tripPassportDrops", args.dropId);
    const drop = dropId ? await ctx.db.get("tripPassportDrops", dropId) : null;
    const { staffId } = await requireTripWork(ctx, drop?.jobCardId ?? "");
    await requireSwitchedOn(ctx);
    if (!drop || drop.createdBy !== staffId) {
      return { accepted: false as const };
    }
    const now = Date.now();
    const known = await ctx.db
      .query("tripPassportFiles")
      .withIndex("by_jobCardId_and_contentHash", (q) =>
        q.eq("jobCardId", drop.jobCardId).eq("contentHash", args.contentHash)
      )
      .first();
    if (known?.storageId === args.storageId) {
      // Sent twice: the first one did it.
      return { accepted: true as const, already: false, fileId: known._id };
    }
    // One marked as not a passport whose copies are gone starts over, like one that failed.
    if (known && known.status !== "failed" && !isCleared(known)) {
      await deleteUnusedCopy(ctx, args.storageId);
      return { accepted: true as const, already: true, fileId: known._id };
    }
    await ctx.db.patch("tripPassportDrops", drop._id, {
      arrived: drop.arrived + 1,
      lastActivityAt: now,
    });
    if (known) {
      await deleteStorageFile(ctx, known.storageId, "trip passport");
      await removeFile(ctx, known);
    }
    // Somebody put this very file into the folder, where it is. It stays theirs, so nothing of ours
    // ever has it deleted there.
    const inDrive = known?.inDrive && isInOurDrive(known) ? known : null;
    const isTheirs = inDrive?.actorStaffId === undefined && inDrive !== null;
    const fileId = await addFile(ctx, {
      actorStaffId: isTheirs ? undefined : staffId,
      contentHash: args.contentHash,
      driveAccount: inDrive?.driveAccount,
      driveChecksum: inDrive?.driveChecksum,
      driveFileId: inDrive?.driveFileId,
      driveServer: inDrive?.driveServer,
      dropId: drop._id,
      dueAt: now,
      inDrive: inDrive !== null,
      jobCardId: drop.jobCardId,
      mimeType: args.mimeType,
      size: args.size,
      status: inDrive ? "reading" : "saving",
      storageId: args.storageId,
    });
    await ensureFolder(ctx, drop.jobCardId);
    // On its own: an upload that read the lanes itself would lose to every worker taking a file.
    await ctx.scheduler.runAfter(0, internal.crm.tripPassportFlow.wake, {});
    return { accepted: true as const, already: false, fileId };
  },
  returns: v.union(
    v.object({ accepted: v.literal(false) }),
    v.object({
      accepted: v.literal(true),
      already: v.boolean(),
      fileId: v.id("tripPassportFiles"),
    })
  ),
});

function passports(count: number) {
  return `${count} ${count === 1 ? "passport" : "passports"}`;
}

/** Those of these people who may see passports on the Job Card now. */
async function whoMaySee(
  ctx: MutationCtx,
  job: Doc<"jobCards">,
  people: (Id<"staffUsers"> | null | undefined)[]
) {
  const ids = [...new Set(people)].filter((id) => id !== null && id !== undefined);
  const allowed = await Promise.all(
    ids.map(async (id) =>
      (await maySeePassports(ctx, await ctx.db.get("staffUsers", id), job)) ? id : null
    )
  );
  return allowed.filter((id) => id !== null);
}

const ownerOf = (ctx: MutationCtx, job: Doc<"jobCards">) =>
  job.operationsOwnerId ? ctx.db.normalizeId("staffUsers", job.operationsOwnerId) : null;

/**
 * Files lie in a folder inside the trip's folder, where they are not read. The trip's owner hears it
 * once, and again only after they were all moved and new ones came.
 */
export const recordFilesInside = internalMutation({
  args: { count: v.number(), id: v.id("tripPassportFolders") },
  handler: async (ctx, args) => {
    const folder = await ctx.db.get("tripPassportFolders", args.id);
    const job = folder ? await ctx.db.get("jobCards", folder.jobCardId) : null;
    if (!(folder && job) || folder.status === "gone") {
      return null;
    }
    await ctx.db.patch("tripPassportFolders", folder._id, {
      filesInside: args.count > 0 ? args.count : undefined,
      updatedAt: Date.now(),
    });
    if (args.count === 0 || folder.filesInside) {
      return null;
    }
    const staffIds = await whoMaySee(ctx, job, [ownerOf(ctx, job)]);
    if (staffIds.length > 0) {
      const [files, them] =
        args.count === 1 ? ["1 file is", "it"] : [`${args.count} files are`, "them"];
      await publishWorkflowNotification(ctx, {
        bellTargets: { kind: "exactStaff", staffIds },
        content: {
          body: `Move ${them} up into the trip's own folder in Google Drive. The CRM does not look into folders inside it.`,
          entityId: job._id,
          entityType: "jobCard",
          title: `${job.jobCode}: ${files} in a folder inside the passport folder`,
        },
        emailTargets: { kind: "none" },
        operationalControls: { effectId: `trip-passports-inside:${folder._id}:${Date.now()}` },
      });
    }
    return null;
  },
  returns: v.null(),
});

/** One bell for a finished drop, no email, to the people it concerns who may see passports. */
export const ringForDrop = internalMutation({
  args: { dropId: v.id("tripPassportDrops") },
  handler: async (ctx, args) => {
    const drop = await ctx.db.get("tripPassportDrops", args.dropId);
    const job = drop ? await ctx.db.get("jobCards", drop.jobCardId) : null;
    if (!(drop && job)) {
      return null;
    }
    const { completed, created, failed, same, waiting } = drop.counts;
    const read = completed + created + same;
    const needs = waiting + failed;
    if (read + needs === 0) {
      return null;
    }
    const staffIds = await whoMaySee(ctx, job, [drop.createdBy, ownerOf(ctx, job)]);
    if (staffIds.length > 0) {
      await publishWorkflowNotification(ctx, {
        bellTargets: { kind: "exactStaff", staffIds },
        content: {
          body:
            needs > 0
              ? "Open the trip to look at the ones that need you."
              : "Everyone is on the traveller list. Compare each passport with its details when you can.",
          entityId: job._id,
          entityType: "jobCard",
          title: `${job.jobCode}: ${passports(read)} read${needs > 0 ? `, ${needs} ${needs === 1 ? "needs" : "need"} you` : ""}`,
        },
        emailTargets: { kind: "none" },
        operationalControls: { effectId: `trip-passports:${drop._id}` },
      });
    }
    return null;
  },
  returns: v.null(),
});
