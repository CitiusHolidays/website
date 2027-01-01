import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { propertiesWhen } from "../lib/runtimeValues";
import { deleteStorageFile } from "./lib";
import { isMadeHere } from "./lib/driveServer";
import { passportDetailsOf } from "./passportDetailsWrite";
import {
  addFile,
  moveFile,
  NO_COUNTS,
  NO_READING,
  queueDriveDeletion,
  removeFile,
  tripPassportsOn,
  wakeLanes,
} from "./tripPassportState";

/**
 * What the rest of the CRM tells a trip's passports (ADR 0023): a passport or a guest is gone, or
 * staff uploaded a passport to one traveller. Kept apart from `tripPassportWrites`, which needs the
 * traveller functions that call this.
 */

type File = Doc<"tripPassportFiles">;
/**
 * Deletes a stored picture unless a file or a traveller has it: a write that was sent twice finds the
 * picture it stored the first time.
 */
export async function deleteUnusedCopy(ctx: MutationCtx, storageId: Id<"_storage"> | undefined) {
  if (!storageId) {
    return;
  }
  const [file, passport, stored] = await Promise.all([
    ctx.db
      .query("tripPassportFiles")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .first(),
    ctx.db
      .query("passportDetails")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .first(),
    ctx.db.system.get("_storage", storageId),
  ]);
  if (stored && !(file || passport)) {
    await deleteStorageFile(ctx, storageId, "trip passport");
  }
}

/** Whether it is in a folder of this server, and not of the one its database was copied from. */
export const isInOurDrive = ({ driveServer }: File) => isMadeHere({ server: driveServer });

/** Whether the CRM put this file into Drive. One that somebody put there themselves is theirs. */
const isOurs = (file: File) => file.actorStaffId !== undefined;

/**
 * Deletes what the CRM holds of a file that is not wanted: what was read, its copy, and the file in Drive when the
 * CRM made it. The row stays, dismissed, so the numbers add up and the sweep does not take somebody's
 * own file in again.
 */
export async function clearCopies(ctx: MutationCtx, file: File) {
  const ours = isOurs(file);
  if (ours && file.driveFileId && file.driveAccount) {
    await queueDriveDeletion(ctx, {
      accountEmail: file.driveAccount,
      checksum: file.driveChecksum,
      driveFileId: file.driveFileId,
      jobCardId: file.jobCardId,
      kind: "file",
      server: file.driveServer,
    });
  }
  await deleteStorageFile(ctx, file.storageId, "trip passport");
  await moveFile(ctx, file, {
    ...NO_READING,
    storageId: undefined,
    ...propertiesWhen(ours, () => ({
      driveAccount: undefined,
      driveChecksum: undefined,
      driveFileId: undefined,
      driveServer: undefined,
      inDrive: false,
    })),
  });
}

/** Takes a file off its trip for good. Somebody's own file in the folder stays there, unread. */
export async function takeFileOffTrip(ctx: MutationCtx, file: File, staffId: Id<"staffUsers">) {
  if (isOurs(file)) {
    await eraseFile(ctx, file);
    return;
  }
  const dismissed = {
    ...NO_READING,
    dueAt: undefined,
    failureCode: undefined,
    outcome: undefined,
    renameDue: undefined,
    settledBy: staffId,
    status: "dismissed" as const,
    travellerId: undefined,
  };
  await moveFile(ctx, file, dismissed);
  await clearCopies(ctx, (await ctx.db.get("tripPassportFiles", file._id)) ?? file);
}

/** Deletes one file for good: its row, the CRM's copy, and the file in Drive. */
export async function eraseFile(ctx: MutationCtx, file: File) {
  if (file.driveFileId && file.driveAccount) {
    await queueDriveDeletion(ctx, {
      accountEmail: file.driveAccount,
      checksum: file.driveChecksum,
      driveFileId: file.driveFileId,
      jobCardId: file.jobCardId,
      kind: "file",
      server: file.driveServer,
    });
  }
  await deleteStorageFile(ctx, file.storageId, "trip passport");
  await removeFile(ctx, file);
}

/**
 * When somebody last changed this person or this passport, or a part of it came: its row, a sheet's values,
 * the staff check, its picture, or another file of it. No timer, count or automatic room moves these, and
 * neither does a sheet that says nothing new (`withoutIdleTime`).
 */
export async function lastTouched(
  ctx: QueryCtx,
  passport: Doc<"passportDetails">,
  traveller: Doc<"travellers">
) {
  const [picture, files] = await Promise.all([
    passport.storageId ? ctx.db.system.get("_storage", passport.storageId) : null,
    ctx.db
      .query("tripPassportFiles")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", passport.travellerId))
      .collect(),
  ]);
  return Math.max(
    traveller.updatedAt,
    passport.createdAt,
    passport.updatedAt,
    passport.checkedAt ?? 0,
    passport.importedAt ?? 0,
    picture?._creationTime ?? 0,
    ...files.map(({ updatedAt }) => updatedAt)
  );
}

/** Whether a file, or the passport of whoever has it, was touched since `olderThan` and so stays. */
export async function isFileTouchedSince(ctx: QueryCtx, file: File, olderThan: number) {
  if (file.updatedAt >= olderThan) {
    return true;
  }
  const { travellerId } = file;
  if (!travellerId || olderThan === Number.POSITIVE_INFINITY) {
    return false;
  }
  const [traveller, passport] = await Promise.all([
    ctx.db.get("travellers", travellerId),
    passportDetailsOf(ctx, travellerId),
  ]);
  return Boolean(
    traveller && passport && (await lastTouched(ctx, passport, traveller)) >= olderThan
  );
}

/**
 * A passport or a guest goes, and with it the files the guest's passport came from, here and in Drive. What
 * waits for a person stays, however much it looks like theirs: namesakes and mistyped numbers made every
 * guess wrong in some case. Only a press on that very file, its ten minutes as not a passport, or the end
 * of the trip deletes it. `olderThan` leaves what arrived since alone.
 */
export async function forgetTripPassports(
  ctx: MutationCtx,
  travellerId: Id<"travellers">,
  olderThan = Number.POSITIVE_INFINITY
) {
  const files = await ctx.db
    .query("tripPassportFiles")
    .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
    .collect();
  for (const file of files.filter(({ updatedAt }) => updatedAt < olderThan)) {
    // biome-ignore lint/performance/noAwaitInLoops: each removal moves the same counts.
    await eraseFile(ctx, file);
  }
}

/**
 * Staff uploaded a passport to one traveller, as they always could: the trip's folder gets it too.
 * It is not read, and no bell rings for it.
 */
export async function copyUploadToTrip(
  ctx: MutationCtx,
  traveller: Doc<"travellers">,
  mimeType: string
) {
  if (!(await tripPassportsOn(ctx))) {
    return;
  }
  const now = Date.now();
  const dropId = await ctx.db.insert("tripPassportDrops", {
    arrived: 1,
    counts: NO_COUNTS,
    createdAt: now,
    expected: 1,
    finishedAt: now,
    jobCardId: traveller.jobCardId,
    lastActivityAt: now,
    sealedAt: now,
  });
  await addFile(ctx, {
    dropId,
    dueAt: now,
    inDrive: false,
    jobCardId: traveller.jobCardId,
    mimeType,
    size: 0,
    status: "saving",
    travellerId: traveller._id,
  });
  await wakeLanes(ctx);
}
