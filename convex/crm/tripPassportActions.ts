"use node";

import { createHash } from "node:crypto";
import type { FunctionArgs } from "convex/server";
import { ConvexError, v } from "convex/values";
import sharp from "sharp";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { action, internalAction } from "../_generated/server";
import {
  decryptBuffer,
  encryptBuffer,
  encryptPassportFields,
  mergePassportPayloads,
} from "../lib/encryption";
import { type DriveToken, driveAccessToken } from "./googleDriveConnectionActions";
import {
  downloadFile,
  GoogleDriveError,
  MAX_OCR_SOURCE_BYTES,
  ocrFileText,
  withRequestTimeout,
} from "./lib/googleDriveApi";
import {
  createDriveFile,
  createDriveFolder,
  type DriveListing,
  deleteEmptyFolder,
  deleteFromDrive,
  type ListedPassportFile,
  listDriveFolders,
  lookAtFile,
  renameDriveFile,
  reserveDriveId,
} from "./lib/googleDriveFiles";
import { heicToJpeg } from "./lib/heicToJpeg";
import {
  checkedPassportFields,
  passportFieldsProblem,
  passportFieldsValidator,
} from "./lib/passportCheckRules";
import { extractPassportDetails } from "./lib/passportDetailsExtraction";
import {
  type PassportFileType,
  passportFileExtension,
  passportFileName,
  passportFileType,
} from "./lib/passportFileType";
import { extractPassportName } from "./lib/passportNameExtraction";
import {
  enforcePortalFileDownloadLimit,
  portalFileRateLimitedError,
} from "./lib/portalFileDownloadLimit";
import { withSteadyWrites } from "./lib/steadyWrites";
import { indiaCalendarDate } from "./referenceTimePolicy";
import {
  failureWords,
  type PassportPicture,
  passportPictureValidator,
  type SettleResult,
  settleResultValidator,
  settleTargetValidator,
  type TravellerReading,
  travellerReadingValidator,
} from "./tripPassportContracts";
import type { ClaimedWork } from "./tripPassportFlow";

/**
 * The file and Google work behind a trip's passports (ADR 0023). A passport is in the clear only in
 * the memory of these actions: bytes are encrypted before they are stored, details before any
 * mutation sees them, and OCR text is parsed here and dropped. Logs carry counts and codes only.
 */

/** A lane takes no new file after this long, and hands over to a fresh action. */
const LANE_BUDGET_MS = 5 * 60 * 1000;
const FOLDERS_PER_LISTING = 20;
const FILES_PER_RECORD = 400;
const FOLDER_PASSES = 20;
const DELETIONS_AT_ONCE = 5;

type Bytes = Uint8Array<ArrayBuffer>;

/** Drive cannot be used now, for a reason that has nothing to do with the file. */
class DriveAway extends Error {}
/** The step is no longer wanted: another claim, the switch, or the dropper's access. */
class NotWanted extends Error {}
/** The file itself is the trouble, and trying again would not help. */
class BadFile extends Error {
  readonly failure:
    | "copy_missing"
    | "file_gone_from_drive"
    | "photo_unreadable"
    | "too_large"
    | "unsupported_type";

  constructor(failure: BadFile["failure"], options?: { cause: unknown }) {
    super(`Trip passport refused: ${failure}`);
    this.failure = failure;
    // The Convex runtime's type library predates Error's `cause` option, so set it directly.
    if (options) {
      Object.defineProperty(this, "cause", { configurable: true, value: options.cause });
    }
  }
}

async function driveToken(ctx: ActionCtx): Promise<DriveToken> {
  const token = await driveAccessToken(ctx);
  if (!token.ok) {
    throw new DriveAway(token.failure);
  }
  return token;
}

async function storeEncrypted(ctx: ActionCtx, bytes: Bytes) {
  return await ctx.storage.store(
    new Blob([new Uint8Array(encryptBuffer(Buffer.from(bytes)))], {
      type: "application/octet-stream",
    })
  );
}

async function openStored(ctx: ActionCtx, storageId: Id<"_storage"> | undefined): Promise<Bytes> {
  const blob = storageId ? await ctx.storage.get(storageId) : null;
  if (!blob) {
    throw new BadFile("copy_missing");
  }
  return new Uint8Array(decryptBuffer(Buffer.from(await blob.arrayBuffer())));
}

/** A passport as the CRM keeps it: JPEG, PNG or PDF. An iPhone photo becomes a JPEG here. */
// Decoded passport pixels never outlive the request that made them.
sharp.cache(false);

async function readable(bytes: Bytes): Promise<{
  bytes: Bytes;
  mimeType: Exclude<PassportFileType, "image/heic">;
}> {
  const type = passportFileType(bytes);
  if (!type) {
    throw new BadFile("unsupported_type");
  }
  if (type !== "image/heic") {
    return { bytes, mimeType: type };
  }
  let jpeg: Bytes;
  try {
    jpeg = await heicToJpeg(bytes);
  } catch (error) {
    throw new BadFile("photo_unreadable", { cause: error });
  }
  if (jpeg.byteLength > MAX_OCR_SOURCE_BYTES) {
    throw new BadFile("too_large");
  }
  return { bytes: jpeg, mimeType: "image/jpeg" };
}

interface FolderWork {
  appliedName?: string;
  folderId?: string;
  id: Id<"tripPassportFolders">;
  jobCardId: Id<"jobCards">;
  name: string;
  status: "ready" | "waiting";
}

/**
 * Makes Drive hold the folder under its current name, and returns its id. The id is reserved and
 * stored before the folder is made, so whatever is lost or repeated here, there is one folder. Null
 * when a person binned it or another account owns it.
 */
async function tendFolder(ctx: ActionCtx, token: DriveToken, folder: FolderWork) {
  if (folder.status === "ready" && folder.folderId && folder.appliedName === folder.name) {
    return folder.folderId;
  }
  const { id, name } = folder;
  const folderId: string | null = await ctx.runMutation(
    internal.crm.tripPassportFolders.reserveFolder,
    {
      accountEmail: token.accountEmail,
      folderId: folder.folderId ?? (await reserveDriveId(fetch, token.token)),
      id,
    }
  );
  if (!folderId) {
    return null;
  }
  try {
    const place = await createDriveFolder(fetch, token.token, { folderId, name });
    if (place === "gone") {
      await ctx.runMutation(internal.crm.tripPassportFolders.folderGone, { id });
      return null;
    }
    // The one that exists may have been made under an earlier name.
    if (folder.folderId && folder.appliedName !== name) {
      await renameDriveFile(fetch, token.token, folderId, name);
    }
  } catch (error) {
    if (error instanceof GoogleDriveError && error.code === "file_not_accessible") {
      await ctx.runMutation(internal.crm.tripPassportFolders.folderGone, { id });
      return null;
    }
    throw error;
  }
  await ctx.runMutation(internal.crm.tripPassportFolders.settleFolder, {
    accountEmail: token.accountEmail,
    appliedName: name,
    folderId,
    id,
    jobCardId: folder.jobCardId,
  });
  return folderId;
}

/** Makes and renames the folders that are due, in small groups. */
export const tendFolders = internalAction({
  args: {},
  handler: async (rawCtx): Promise<null> => {
    const ctx = withSteadyWrites(rawCtx);
    let made = 0;
    let failed = 0;
    for (let pass = 0; pass < FOLDER_PASSES; pass += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: each pass claims what the last one left.
      const due: FolderWork[] = await ctx.runMutation(
        internal.crm.tripPassportFolders.claimFolders,
        {}
      );
      const token = due.length > 0 ? await driveAccessToken(ctx) : null;
      if (!token?.ok) {
        break;
      }
      const outcomes = await Promise.allSettled(
        due.map((folder) => tendFolder(ctx, token, folder))
      );
      const kept = outcomes.filter((outcome) => outcome.status === "fulfilled").length;
      made += kept;
      failed += outcomes.length - kept;
    }
    if (made + failed > 0) {
      console.log(`Trip folders: ${made} seen to, ${failed} to try again`);
    }
    return null;
  },
  returns: v.null(),
});

type Work = ClaimedWork & { step: { claim: number; fileId: Id<"tripPassportFiles"> } };

async function saveToDrive(ctx: ActionCtx, token: DriveToken, work: Work): Promise<boolean> {
  const { step } = work;
  const original = await openStored(ctx, work.storageId);
  const { bytes, mimeType } = await readable(original);
  if (mimeType !== work.mimeType) {
    const storageId = await storeEncrypted(ctx, bytes);
    const kept: boolean = await ctx.runMutation(internal.crm.tripPassportFlow.replaceCopy, {
      ...step,
      mimeType,
      size: bytes.byteLength,
      storageId,
    });
    if (!kept) {
      throw new NotWanted();
    }
    // It got its name as a HEIC, which has no ending here. What goes into Drive is the converted copy.
    if (!passportFileExtension(work.mimeType)) {
      work.name += passportFileExtension(mimeType);
    }
    work.mimeType = mimeType;
    work.storageId = storageId;
  }
  const folder: FolderWork | null = await ctx.runMutation(
    internal.crm.tripPassportFolders.folderFor,
    { jobCardId: work.jobCardId }
  );
  const folderId = folder && (await tendFolder(ctx, token, folder));
  if (!(folder && folderId)) {
    // Another folder is on its way.
    throw new GoogleDriveError("google_unavailable");
  }
  const driveFileId: string | null = await ctx.runMutation(
    internal.crm.tripPassportFlow.reserveDriveFile,
    {
      ...step,
      accountEmail: token.accountEmail,
      // An id reserved by another account is of no use to this one.
      driveFileId:
        work.driveFileId && work.driveAccount === token.accountEmail
          ? work.driveFileId
          : await reserveDriveId(fetch, token.token),
    }
  );
  if (!driveFileId) {
    throw new NotWanted();
  }
  const { checksum, place } = await createDriveFile(fetch, token.token, {
    bytes,
    fileId: driveFileId,
    folderId,
    mimeType,
    name: work.name,
  });
  if (place === "gone") {
    await ctx.runMutation(internal.crm.tripPassportFlow.lostFolder, {
      ...step,
      folderId: folder.id,
    });
    throw new NotWanted();
  }
  work.driveAccount = token.accountEmail;
  work.driveFileId = driveFileId;
  return await ctx.runMutation(internal.crm.tripPassportFlow.savedToDrive, {
    ...step,
    accountEmail: token.accountEmail,
    checksum,
    driveFileId,
    jobCardId: work.jobCardId,
  });
}

async function fetchFromDrive(ctx: ActionCtx, token: DriveToken, work: Work): Promise<boolean> {
  let original: Bytes;
  try {
    original = await downloadFile(withRequestTimeout(fetch), token.token, work.driveFileId ?? "");
  } catch (error) {
    if (error instanceof GoogleDriveError && error.code === "too_large_for_drive_ocr") {
      throw new BadFile("too_large", { cause: error });
    }
    if (error instanceof GoogleDriveError && error.code === "file_not_accessible") {
      throw new BadFile("file_gone_from_drive", { cause: error });
    }
    throw error;
  }
  const { bytes, mimeType } = await readable(original);
  const storageId = await storeEncrypted(ctx, bytes);
  work.mimeType = mimeType;
  work.storageId = storageId;
  return await ctx.runMutation(internal.crm.tripPassportFlow.fetchedFromDrive, {
    ...work.step,
    contentHash: createHash("sha256").update(original).digest("hex"),
    mimeType,
    size: bytes.byteLength,
    storageId,
  });
}

/** Runs Drive's reader over one file, by its own copy in the CRM when Drive holds another type. */
async function ocr(
  ctx: ActionCtx,
  token: DriveToken,
  file: { bytes?: Bytes; driveFileId: string; mimeType: string },
  hooks: {
    record: (
      driveFileId: string
    ) => Promise<{ current: boolean; tempDocId: Id<"passportNameScanTempDocs"> }>;
    wanted: () => Promise<boolean>;
  }
) {
  const read = await ocrFileText(
    fetch,
    token.token,
    { bytes: file.bytes, id: file.driveFileId, mimeType: file.mimeType, name: "" },
    {
      recordTempDoc: async (docId) => {
        const { current, tempDocId } = await hooks.record(docId);
        return { current, ref: tempDocId };
      },
      stillCurrent: hooks.wanted,
    }
  );
  if (read.tempDoc?.deleted) {
    await ctx.runMutation(internal.crm.passportNameScans.forgetTempDocs, {
      tempDocIds: [read.tempDoc.ref],
    });
  }
  if (read.ok) {
    return read.text;
  }
  if (read.failure === "superseded") {
    throw new NotWanted();
  }
  throw new GoogleDriveError(read.failure);
}

async function readPassport(ctx: ActionCtx, token: DriveToken, work: Work) {
  const { step } = work;
  let text: string;
  try {
    text = await ocr(
      ctx,
      token,
      // Always by the CRM's own bytes: Drive's file may have been replaced since, and the details
      // would then be those of another passport than the picture.
      {
        bytes: await openStored(ctx, work.storageId),
        driveFileId: work.driveFileId ?? "",
        mimeType: work.mimeType,
      },
      {
        record: (driveFileId) =>
          ctx.runMutation(internal.crm.tripPassportFlow.recordTempDoc, {
            ...step,
            accountEmail: token.accountEmail,
            driveFileId,
            generation: token.generation,
          }),
        wanted: () => ctx.runMutation(internal.crm.tripPassportFlow.stillWanted, step),
      }
    );
  } catch (error) {
    if (error instanceof GoogleDriveError && error.code === "too_large_for_drive_ocr") {
      throw new BadFile("too_large", { cause: error });
    }
    throw error;
  }
  const details = extractPassportDetails(text, indiaCalendarDate(Date.now()));
  const name = extractPassportName(text);
  if (details.warnings.includes("several_passports")) {
    return { kind: "nothing" as const, reason: "several_passports" as const };
  }
  if (!name.ok) {
    return { kind: "nothing" as const, reason: "no_passport_found" as const };
  }
  return {
    detailsCiphertext: encryptPassportFields(details.fields),
    detailsRead: details.fieldsRead,
    detailsWarnings: details.warnings,
    givenNames: name.givenNames,
    kind: "name" as const,
    mrzChecksumValid: name.mrzChecksumValid,
    possiblyTruncated: name.possiblyTruncated,
    source: name.source,
    surname: name.surname,
    warnings: name.warnings,
  };
}

/** Records a reading, merging it with stored details for as long as the transaction asks for that. */
async function record(
  ctx: ActionCtx,
  work: Work,
  reading: Awaited<ReturnType<typeof readPassport>>
) {
  let mergedPayload: string | undefined;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each attempt merges what the last one found.
    const answer: { mergeWith: string } | null = await ctx.runMutation(
      internal.crm.tripPassportFlow.recordReading,
      { ...work.step, mergedPayload, reading }
    );
    if (!answer || reading.kind !== "name") {
      return;
    }
    mergedPayload = mergePassportPayloads(answer.mergeWith, reading.detailsCiphertext);
  }
  throw new GoogleDriveError("ocr_failed");
}

async function doWork(ctx: ActionCtx, token: DriveToken, work: Work) {
  if (work.kind === "rename") {
    try {
      await renameDriveFile(fetch, token.token, work.driveFileId ?? "", work.name);
    } catch (error) {
      const code = error instanceof GoogleDriveError ? error.code : null;
      if (code !== "file_not_accessible" && code !== "insufficient_scope") {
        throw error;
      }
      // Somebody else's file, or one no longer there: it keeps its name.
    }
    await ctx.runMutation(internal.crm.tripPassportFlow.renamed, work.step);
    return;
  }
  const goesOn =
    (work.kind === "saving" && (await saveToDrive(ctx, token, work))) ||
    (work.kind === "fetching" && (await fetchFromDrive(ctx, token, work))) ||
    work.kind === "reading";
  if (!goesOn) {
    return;
  }
  await record(ctx, work, await readPassport(ctx, token, work));
}

/** What becomes of a file whose work threw. One file never stops the next. */
async function settleTrouble(ctx: ActionCtx, work: Work, error: Error) {
  if (error instanceof NotWanted) {
    return "no longer wanted";
  }
  if (error instanceof BadFile) {
    await ctx.runMutation(internal.crm.tripPassportFlow.failFile, {
      ...work.step,
      failureCode: error.failure,
    });
    return error.failure;
  }
  let why: "drive_away" | "drive_busy" | "drive_unavailable" | "read_failed" = "read_failed";
  if (error instanceof DriveAway) {
    why = "drive_away";
  } else if (error instanceof GoogleDriveError) {
    if (error.code === "rate_limited") {
      why = "drive_busy";
    } else if (error.code === "unauthorized") {
      why = "drive_away";
    } else if (error.code !== "ocr_failed") {
      why = "drive_unavailable";
    }
  }
  await ctx.runMutation(internal.crm.tripPassportFlow.defer, { ...work.step, why });
  return why;
}

/** One worker: takes the next due file for as long as there is one, then rests. */
export const runLane = internalAction({
  args: { lane: v.number(), turn: v.number() },
  handler: async (rawCtx, args): Promise<null> => {
    const ctx = withSteadyWrites(rawCtx);
    const startedAt = Date.now();
    let token: DriveToken | null = null;
    let done = 0;
    const troubles: string[] = [];
    for (;;) {
      if (Date.now() - startedAt > LANE_BUDGET_MS) {
        // biome-ignore lint/performance/noAwaitInLoops: one file at a time is what a lane is.
        await ctx.scheduler.runAfter(0, internal.crm.tripPassportActions.runLane, args);
        break;
      }
      const claimed: ClaimedWork | null = await ctx.runMutation(
        internal.crm.tripPassportFlow.claimNext,
        args
      );
      if (!claimed) {
        break;
      }
      const work: Work = { ...claimed, step: { claim: claimed.claim, fileId: claimed.fileId } };
      try {
        token ??= await driveToken(ctx);
        await doWork(ctx, token, work);
        done += 1;
      } catch (error) {
        const trouble = await settleTrouble(
          ctx,
          work,
          error instanceof Error ? error : new Error("A step failed")
        );
        troubles.push(trouble);
        if (trouble.startsWith("drive_")) {
          token = null;
        }
      }
    }
    if (done + troubles.length > 0) {
      console.log(
        `Trip passports lane: ${done} files${troubles.length ? `, set aside: ${troubles.join(", ")}` : ""}`
      );
    }
    return null;
  },
  returns: v.null(),
});

function listingDigest(files: readonly ListedPassportFile[]) {
  const lines = files.map(({ checksum, id, mimeType }) => `${id} ${checksum ?? ""} ${mimeType}`);
  return createHash("sha256").update(lines.sort().join("\n")).digest("hex");
}

interface SweptFolder {
  digest?: string;
  /** Files in folders inside it, as last seen. */
  filesInside: number;
  folderId: string;
  id: Id<"tripPassportFolders">;
}

/**
 * Counts the files somebody put into a folder inside a trip's folder. Those are not read: staff are
 * told to move them up. One level only, and a count that fails is left for the next sweep.
 */
async function countFilesInside(
  ctx: ActionCtx,
  token: DriveToken,
  folders: SweptFolder[],
  subfolders: DriveListing["subfolders"]
) {
  const inside: ListedPassportFile[] = [];
  for (let from = 0; from < subfolders.length; from += FOLDERS_PER_LISTING) {
    const some = subfolders.slice(from, from + FOLDERS_PER_LISTING).map(({ id }) => id);
    // biome-ignore lint/performance/noAwaitInLoops: one request at a time is plenty here.
    inside.push(...(await listDriveFolders(fetch, token.token, some)).files);
  }
  const tripFolderOf = new Map(subfolders.map(({ folderId, id }) => [id, folderId]));
  for (const { filesInside, folderId, id } of folders) {
    const count = inside.filter((file) => tripFolderOf.get(file.folderId) === folderId).length;
    if (count !== filesInside) {
      // biome-ignore lint/performance/noAwaitInLoops: rarely more than one folder has a change.
      await ctx.runMutation(internal.crm.tripPassportFlow.recordFilesInside, { count, id });
    }
  }
}

async function lookIntoFolders(ctx: ActionCtx, token: DriveToken, folders: SweptFolder[]) {
  const { files, subfolders } = await listDriveFolders(
    fetch,
    token.token,
    folders.map(({ folderId }) => folderId)
  );
  let changed = 0;
  for (const folder of folders) {
    const inside = files.filter(({ folderId }) => folderId === folder.folderId);
    const digest = listingDigest(inside);
    if (digest === folder.digest) {
      continue;
    }
    changed += 1;
    for (let from = 0; from === 0 || from < inside.length; from += FILES_PER_RECORD) {
      // biome-ignore lint/performance/noAwaitInLoops: the digest is stored with the last part only.
      await ctx.runMutation(internal.crm.tripPassportFolders.recordListing, {
        digest: from + FILES_PER_RECORD >= inside.length ? digest : undefined,
        files: inside
          .slice(from, from + FILES_PER_RECORD)
          .map(({ checksum, id, mimeType, size }) => ({ checksum, id, mimeType, size })),
        id: folder.id,
      });
    }
  }
  await countFilesInside(ctx, token, folders, subfolders);
  return changed;
}

interface FolderPage {
  folders: SweptFolder[];
  /** Where the next page starts; null after the last. */
  next: string | null;
}

/** Looks into one page of folders; false when Drive cannot be asked now. */
async function sweepPage(
  ctx: ActionCtx,
  folders: SweptFolder[],
  total: { changed: number; failed: number; folders: number }
) {
  if (folders.length === 0) {
    return true;
  }
  const token = await driveAccessToken(ctx);
  if (!token.ok) {
    return false;
  }
  for (let from = 0; from < folders.length; from += FOLDERS_PER_LISTING) {
    const some = folders.slice(from, from + FOLDERS_PER_LISTING);
    try {
      // biome-ignore lint/performance/noAwaitInLoops: one request at a time is plenty here.
      total.changed += await lookIntoFolders(ctx, token, some);
    } catch {
      // An incomplete listing changes nothing; the next sweep looks again.
      total.failed += some.length;
    }
  }
  total.folders += folders.length;
  return true;
}

/** Every 15 minutes: folders still to be made, files somebody put into one, work left lying. */
export const sweep = internalAction({
  args: {
    /** Set when one action had no time for all folders, and the next goes on from there. */
    cursor: v.optional(v.string()),
  },
  handler: async (rawCtx, args): Promise<null> => {
    const ctx = withSteadyWrites(rawCtx);
    const startedAt = Date.now();
    let page: FolderPage = args.cursor
      ? await ctx.runQuery(internal.crm.tripPassportFolders.openFolders, { cursor: args.cursor })
      : await ctx.runMutation(internal.crm.tripPassportFolders.beginSweep, {});
    if (!args.cursor) {
      await ctx.runAction(internal.crm.tripPassportActions.tendFolders, {});
    }
    const total = { changed: 0, failed: 0, folders: 0 };
    for (;;) {
      // biome-ignore lint/performance/noAwaitInLoops: one page of folders after the other.
      if (!((await sweepPage(ctx, page.folders, total)) && page.next)) {
        break;
      }
      if (Date.now() - startedAt > LANE_BUDGET_MS) {
        await ctx.scheduler.runAfter(0, internal.crm.tripPassportActions.sweep, {
          cursor: page.next,
        });
        break;
      }
      page = await ctx.runQuery(internal.crm.tripPassportFolders.openFolders, {
        cursor: page.next,
      });
    }
    if (total.folders > 0) {
      console.log(
        `Trip folders: ${total.folders} looked into, ${total.changed} changed, ${total.failed} not listed`
      );
    }
    return null;
  },
  returns: v.null(),
});

interface Deletion {
  checksum?: string;
  driveFileId: string;
  id: Id<"tripPassportDriveDeletions">;
  jobCardId?: Id<"jobCards">;
  kind: "file" | "folder";
}
type SettledDeletion = FunctionArgs<
  typeof internal.crm.tripPassportCleanup.settleDeletions
>["settled"][number];

/**
 * Deletes one file, after a last look: a passport somebody put in its place, or moved to another trip's
 * folder, is not the one the CRM is done with. Drive has no "only if unchanged", so what happens in the
 * moment between the two requests is not seen.
 */
async function deleteFile(
  ctx: ActionCtx,
  token: DriveToken,
  { checksum, driveFileId, jobCardId }: Deletion
): Promise<Omit<SettledDeletion, "id">> {
  let folderIds: string[];
  try {
    const now = await lookAtFile(fetch, token.token, driveFileId);
    if (!now) {
      return { outcome: "deleted" };
    }
    ({ folderIds } = now);
    if (checksum && now.checksum !== checksum) {
      return { folderIds, outcome: "kept" };
    }
  } catch {
    return { outcome: "retry" };
  }
  const isElsewhere: boolean = await ctx.runQuery(
    internal.crm.tripPassportCleanup.isInAnotherTrip,
    { folderIds, jobCardId }
  );
  return isElsewhere
    ? { folderIds, outcome: "kept" }
    : { outcome: await deleteFromDrive(fetch, token.token, driveFileId) };
}

const deleteOne = async (
  ctx: ActionCtx,
  token: DriveToken,
  deletion: Deletion
): Promise<SettledDeletion> => ({
  id: deletion.id,
  ...(deletion.kind === "file"
    ? await deleteFile(ctx, token, deletion)
    : { outcome: await deleteEmptyFolder(fetch, token.token, deletion.driveFileId) }),
});

/** Deletes in Drive what the CRM is done with. Runs whatever the switch says. */
export const cleanDrive = internalAction({
  args: {},
  handler: async (rawCtx): Promise<null> => {
    const ctx = withSteadyWrites(rawCtx);
    const token = await driveAccessToken(ctx);
    if (!token.ok) {
      return null;
    }
    const due: Deletion[] = await ctx.runQuery(internal.crm.tripPassportCleanup.dueDeletions, {
      accountEmail: token.accountEmail,
      now: Date.now(),
    });
    const settled: SettledDeletion[] = [];
    // A folder goes only once it is empty, so every file has its turn first.
    for (const kind of ["file", "folder"] as const) {
      const some = due.filter((deletion) => deletion.kind === kind);
      for (let from = 0; from < some.length; from += DELETIONS_AT_ONCE) {
        settled.push(
          // biome-ignore lint/performance/noAwaitInLoops: a few deletes side by side.
          ...(await Promise.all(
            some
              .slice(from, from + DELETIONS_AT_ONCE)
              .map((deletion) => deleteOne(ctx, token, deletion))
          ))
        );
      }
    }
    if (settled.length > 0) {
      const { more }: { more: boolean } = await ctx.runMutation(
        internal.crm.tripPassportCleanup.settleDeletions,
        { accountEmail: token.accountEmail, settled }
      );
      if (more) {
        await ctx.scheduler.runAfter(0, internal.crm.tripPassportActions.cleanDrive, {});
      }
      const gone = settled.filter(({ outcome }) => outcome === "deleted").length;
      console.log(`Trip passports in Drive: ${gone} of ${settled.length} deleted`);
    }
    return null;
  },
  returns: v.null(),
});

/**
 * Settles a passport that waits for a person, or failed: the names and fields they looked at, and
 * whose it is. Encrypts here, so no mutation sees a field in the clear.
 */
export const settlePassport = action({
  args: {
    fields: passportFieldsValidator,
    fileId: v.string(),
    givenNames: v.string(),
    /** Set after the person said yes to replacing values the traveller has already. */
    replaceDiffering: v.optional(v.boolean()),
    /** The revision `openWaiting` returned with what they looked at. */
    revision: v.number(),
    surname: v.string(),
    target: settleTargetValidator,
  },
  handler: async (rawCtx, args): Promise<SettleResult> => {
    const ctx = withSteadyWrites(rawCtx);
    const { fields: given, ...rest } = args;
    const fields = checkedPassportFields(given);
    const problem = passportFieldsProblem(fields, indiaCalendarDate(Date.now()));
    if (problem) {
      throw new ConvexError(problem);
    }
    const encryptedPayload = encryptPassportFields(fields);
    let mergedPayload: string | undefined;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: each attempt merges what the last one found.
      const answer: SettleResult | { mergeWith: string } = await ctx.runMutation(
        internal.crm.tripPassports.settle,
        { ...rest, encryptedPayload, mergedPayload }
      );
      if (!("mergeWith" in answer)) {
        return answer;
      }
      mergedPayload = mergePassportPayloads(answer.mergeWith, encryptedPayload);
    }
    throw new ConvexError("This passport changed while it was saved. Open it again.");
  },
  returns: settleResultValidator,
});

/**
 * Keeps one uploaded picture as a traveller's own, as an upload from the passport list does. The
 * copy arrives encrypted; an iPhone photo is made a JPEG first. Runs as the person who uploaded it.
 */
export const keepForTraveller = internalAction({
  args: { mimeType: v.string(), storageId: v.id("_storage"), travellerId: v.string() },
  handler: async (rawCtx, args): Promise<null> => {
    const ctx = withSteadyWrites(rawCtx);
    const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
    let { mimeType, storageId } = args;
    if (mimeType === "image/heic") {
      let jpeg: Bytes;
      try {
        ({ bytes: jpeg, mimeType } = await readable(await openStored(ctx, storageId)));
      } catch (error) {
        // biome-ignore lint/style/useErrorCause: image parser details must not leave the server.
        throw new ConvexError(
          failureWords(error instanceof BadFile ? error.failure : "photo_unreadable")
        );
      }
      const converted = await storeEncrypted(ctx, jpeg);
      await ctx.storage.delete(storageId);
      storageId = converted;
    }
    try {
      const saved: { displacedStorageId: Id<"_storage"> | null } | { mergeWith: string } =
        await ctx.runMutation(internal.crm.passport.savePassportMetadata, {
          createdBy: access?.authUserId || "unknown",
          encryptedPayload: encryptPassportFields({}),
          fileName: passportFileName(mimeType),
          mimeType,
          storageId,
          travellerId: args.travellerId,
        });
      if ("displacedStorageId" in saved && saved.displacedStorageId) {
        await ctx.storage.delete(saved.displacedStorageId);
      }
    } catch (error) {
      // Refused, or the answer was lost: a copy the traveller does not have is nobody's.
      await ctx.runMutation(internal.crm.storageReferences.deleteIfUnreferenced, { storageId });
      throw error;
    }
    return null;
  },
  returns: v.null(),
});

/**
 * Reads the picture of a traveller for the person checking it, and hands the fields back to them.
 * Nothing is stored: the window fills in what they left blank, and they decide.
 */
export const readTravellerPicture = action({
  args: { travellerId: v.string() },
  handler: async (rawCtx, args): Promise<TravellerReading> => {
    const ctx = withSteadyWrites(rawCtx);
    const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
    if (!access?.allowed) {
      throw new ConvexError("FORBIDDEN");
    }
    await enforcePortalFileDownloadLimit(ctx, access);
    const source: { mimeType: string; storageId: Id<"_storage"> } | null = await ctx.runMutation(
      internal.crm.tripPassports.openForReading,
      args
    );
    if (!source) {
      return { status: "nothing_read" };
    }
    const token = await driveAccessToken(ctx);
    if (!token.ok) {
      return { status: "drive_off" };
    }
    try {
      const text = await ocr(
        ctx,
        token,
        {
          bytes: await openStored(ctx, source.storageId),
          driveFileId: "",
          mimeType: source.mimeType,
        },
        {
          record: (driveFileId) =>
            ctx.runMutation(internal.crm.tripPassports.recordCheckTempDoc, {
              accountEmail: token.accountEmail,
              driveFileId,
              generation: token.generation,
            }),
          wanted: () => Promise.resolve(true),
        }
      );
      const details = extractPassportDetails(text, indiaCalendarDate(Date.now()));
      const name = extractPassportName(text);
      if (!name.ok && details.fieldsRead.length === 0) {
        return { status: "nothing_read" };
      }
      return {
        fields: details.fields,
        givenNames: name.ok ? name.givenNames : "",
        status: "read",
        surname: name.ok ? name.surname : "",
        warnings: details.warnings,
      };
    } catch {
      return { status: "nothing_read" };
    }
  },
  returns: travellerReadingValidator,
});

function pictureOf(bytes: Bytes, mimeType: string): PassportPicture {
  return { bytes: bytes.buffer, mimeType, status: "picture" };
}

/** The CRM's own copy, or null when it cannot be opened. */
async function ourPicture(ctx: ActionCtx, storageId: Id<"_storage">, storedType: string) {
  try {
    const stored = await openStored(ctx, storageId);
    // An older upload may be of a type that is no longer taken, and can still be shown.
    const shown =
      passportFileType(stored) === null
        ? { bytes: stored, mimeType: storedType }
        : await readable(stored);
    return pictureOf(shown.bytes, shown.mimeType);
  } catch {
    return null;
  }
}

/** Drive's file, brought here, or why it cannot be shown. */
async function drivePicture(ctx: ActionCtx, driveFileId: string): Promise<PassportPicture> {
  const token = await driveAccessToken(ctx);
  if (!token.ok) {
    return { status: token.failure === "google_unavailable" ? "drive_unavailable" : "drive_off" };
  }
  try {
    const { bytes, mimeType } = await readable(
      await downloadFile(withRequestTimeout(fetch), token.token, driveFileId)
    );
    return pictureOf(bytes, mimeType);
  } catch (error) {
    const code = error instanceof GoogleDriveError ? error.code : null;
    if (error instanceof BadFile || code === "too_large_for_drive_ocr") {
      return { status: "unreadable" };
    }
    return { status: code === "file_not_accessible" ? "gone_from_drive" : "drive_unavailable" };
  }
}

const pictureOfValidator = v.union(
  v.object({ fileId: v.string(), kind: v.literal("file") }),
  v.object({ kind: v.literal("traveller"), travellerId: v.string() })
);

/** The CRM's own copy, or else Drive's file. Both picture calls go through here, after their limit. */
async function pictureFor(
  ctx: ActionCtx,
  args: FunctionArgs<typeof internal.crm.tripPassports.openPicture>
): Promise<PassportPicture> {
  const source: { driveFileId?: string; mimeType: string; storageId?: Id<"_storage"> } =
    await ctx.runMutation(internal.crm.tripPassports.openPicture, args);
  const ours = source.storageId ? await ourPicture(ctx, source.storageId, source.mimeType) : null;
  if (ours) {
    return ours;
  }
  if (source.driveFileId) {
    return await drivePicture(ctx, source.driveFileId);
  }
  return { status: source.storageId ? "unreadable" : "none" };
}

/**
 * The picture of a passport, for the window beside its details: the CRM's own copy, or else Drive's
 * file fetched here. Same permission, access record and limit either way; no Drive link or token
 * reaches the browser. When there is none, it says why.
 */
export const getPicture = action({
  args: {
    of: pictureOfValidator,
  },
  handler: async (rawCtx, args): Promise<PassportPicture> => {
    const ctx = withSteadyWrites(rawCtx);
    const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
    if (!access?.allowed) {
      throw new ConvexError("FORBIDDEN");
    }
    await enforcePortalFileDownloadLimit(ctx, access);
    return await pictureFor(ctx, args);
  },
  returns: passportPictureValidator,
});

const SMALL_EDGE_PX = 240;
const SMALL_JPEG_QUALITY = 60;
// A 50 MP phone photo fits.
const MAX_INPUT_PIXELS = 60_000_000;

/** Upright and small, made for this one answer and kept nowhere. Null for a PDF. */
async function smallCopy(bytes: ArrayBuffer) {
  try {
    const { data } = await sharp(Buffer.from(bytes), {
      limitInputPixels: MAX_INPUT_PIXELS,
      sequentialRead: true,
    })
      .rotate()
      .resize({ fit: "inside", height: SMALL_EDGE_PX, width: SMALL_EDGE_PX })
      .jpeg({ mozjpeg: true, quality: SMALL_JPEG_QUALITY })
      .toBuffer({ resolveWithObject: true });
    return new Uint8Array(data);
  } catch {
    return null;
  }
}

/**
 * One small picture for the wall of a trip's passports: the same permission and the same access record
 * as the full one, with a limit of its own. The full file never leaves the server for it.
 */
export const getSmallPicture = action({
  args: { of: pictureOfValidator },
  handler: async (rawCtx, args): Promise<PassportPicture> => {
    const ctx = withSteadyWrites(rawCtx);
    const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
    const authUserId = access?.allowed ? (access.authUserId ?? "") : "";
    if (!authUserId) {
      throw new ConvexError("FORBIDDEN");
    }
    const limit: { allowed: boolean; retryAfterSeconds: number | null } = await ctx.runMutation(
      internal.crm.rateLimitMaintenance.consumeSmallPassportPicture,
      { authUserId }
    );
    if (!limit.allowed) {
      throw portalFileRateLimitedError(limit.retryAfterSeconds);
    }
    const full = await pictureFor(ctx, { ...args, small: true });
    if (full.status !== "picture") {
      return full;
    }
    const small = await smallCopy(full.bytes);
    return small ? pictureOf(small, "image/jpeg") : { status: "unreadable" };
  },
  returns: passportPictureValidator,
});
