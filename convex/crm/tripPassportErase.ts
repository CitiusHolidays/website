import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { propertiesWhen } from "../lib/runtimeValues";
import { deleteStorageFile } from "./lib";
import { isMadeHere } from "./lib/driveServer";
import { hasSameNumber, passportConflicts } from "./lib/passportDecision";
import type { PassportFields } from "./lib/passportFields";
import { nameTokens } from "./lib/passportNameMatching";
import { recordedSex } from "./lib/recordedSex";
import { passportDetailsOf, readPassportPayload } from "./passportDetailsWrite";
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
type Guest = Pick<
  Doc<"travellers">,
  "_id" | "fullName" | "gender" | "givenName" | "jobCardId" | "surname"
>;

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

/** Why a file waits, when that says nothing against its being the guest's own. Any other reason does. */
const NOTHING_AGAINST = new Set<string | undefined>([
  // Taken back after "Not a passport".
  undefined,
  "already_verified",
  "birth_year_unclear",
  "check_digits_wrong",
  "name_cut_short",
  "no_machine_readable_lines",
  "one_name_only",
  "trip_too_large",
  "undone",
  "which_group",
]);

const isSame = (left: Set<string>, right: Set<string>) =>
  left.size > 0 && left.size === right.size && [...left].every((word) => right.has(word));

/**
 * Whether a waiting file is surely the guest's, so that it goes with them. It has their number and their
 * whole name, and nothing speaks against it: not the reason it waits for, no detail their passport has
 * otherwise, and no gender. The number may have been typed on the wrong person, a mother and her daughter
 * have names that come close, and a father and his son can have the very same one. In doubt it stays, for
 * staff to settle.
 */
async function isSurelyTheirs(file: File, guest: Guest, theirPassports: readonly PassportFields[]) {
  const { fullName, gender, givenName, surname } = guest;
  const theirs = givenName && surname ? nameTokens(givenName, surname) : nameTokens(fullName);
  if (
    !(NOTHING_AGAINST.has(file.reason) && isSame(nameTokens(file.givenNames, file.surname), theirs))
  ) {
    return false;
  }
  const read = file.detailsCiphertext ? await readPassportPayload(file.detailsCiphertext) : null;
  if (!read) {
    return false;
  }
  const [recorded, printed] = [recordedSex(gender), recordedSex(read.sex)];
  return (
    !(recorded && printed && recorded !== printed) &&
    theirPassports.some(
      (stored) => hasSameNumber(stored, read) && passportConflicts(stored, read).length === 0
    )
  );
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
 * A passport or a guest goes: so do the files the guest's passport came from, here and in Drive, and
 * any file still waiting, or marked as not a passport a moment ago, that is surely theirs. `olderThan` leaves what arrived since alone.
 */
export async function forgetTripPassports(
  ctx: MutationCtx,
  input: {
    olderThan?: number;
    passports: Pick<Doc<"passportDetails">, "encryptedPayload">[];
    traveller: Guest;
  }
) {
  const { olderThan = Number.POSITIVE_INFINITY, passports, traveller } = input;
  const onTrip = (status: "dismissed" | "waiting") =>
    ctx.db
      .query("tripPassportFiles")
      .withIndex("by_jobCardId_and_status", (q) =>
        q.eq("jobCardId", traveller.jobCardId).eq("status", status)
      )
      .collect();
  const [theirs, waiting, dismissed, stored] = await Promise.all([
    ctx.db
      .query("tripPassportFiles")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", traveller._id))
      .collect(),
    onTrip("waiting"),
    onTrip("dismissed"),
    Promise.all(passports.map(({ encryptedPayload }) => readPassportPayload(encryptedPayload))),
  ]);
  const theirPassports = stored.flatMap((fields) => fields ?? []);
  const held = await Promise.all(
    [...waiting, ...dismissed].map(async (file) =>
      (await isSurelyTheirs(file, traveller, theirPassports)) ? file : null
    )
  );
  const going = [...theirs, ...held.filter((row) => row !== null)].filter(
    ({ updatedAt }) => updatedAt < olderThan
  );
  for (const file of going) {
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
