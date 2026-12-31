import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { propertiesWhen } from "../lib/runtimeValues";
import { deleteStorageFile } from "./lib";
import { isMadeHere } from "./lib/driveServer";
import { nameTokens } from "./lib/passportNameMatching";
import { payloadNumberHash } from "./passportDetailsWrite";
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
type Guest = Pick<Doc<"travellers">, "_id" | "fullName" | "givenName" | "jobCardId" | "surname">;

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
 * Deletes what the CRM holds of a file that is not wanted: its copy, and the file in Drive when the
 * CRM made it. The row stays, dismissed, so the numbers add up and the sweep does not take somebody's
 * own file in again.
 */
export async function clearCopies(ctx: MutationCtx, file: File) {
  const ours = isOurs(file);
  if (ours && file.driveFileId && file.driveAccount && isInOurDrive(file)) {
    await queueDriveDeletion(ctx, {
      accountEmail: file.driveAccount,
      checksum: file.driveChecksum,
      driveFileId: file.driveFileId,
      jobCardId: file.jobCardId,
      kind: "file",
    });
  }
  await deleteStorageFile(ctx, file.storageId, "trip passport");
  await moveFile(ctx, file, {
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
  if (file.driveFileId && file.driveAccount && isInOurDrive(file)) {
    await queueDriveDeletion(ctx, {
      accountEmail: file.driveAccount,
      checksum: file.driveChecksum,
      driveFileId: file.driveFileId,
      jobCardId: file.jobCardId,
      kind: "file",
    });
  }
  await deleteStorageFile(ctx, file.storageId, "trip passport");
  await removeFile(ctx, file);
}

const NUMBER_OF_ANOTHER = new Set(["number_on_other_name", "number_on_several"]);

const isSame = (left: Set<string>, right: Set<string>) =>
  left.size > 0 && left.size === right.size && [...left].every((word) => right.has(word));

/**
 * Whether a waiting file with the guest's number is surely the guest's: it has their whole name too. The
 * number may have been typed on the wrong person, and a mother and her daughter have names that come
 * close. In doubt it stays, for staff to settle.
 */
function isTheirs(file: File, { fullName, givenName, surname }: Guest) {
  const theirs = givenName && surname ? nameTokens(givenName, surname) : nameTokens(fullName);
  return (
    !NUMBER_OF_ANOTHER.has(file.reason ?? "") &&
    isSame(nameTokens(file.givenNames, file.surname), theirs)
  );
}

/**
 * A passport or a guest goes: so do the files the guest's passport came from, here and in Drive, and
 * any file still waiting that is surely theirs. `olderThan` leaves what arrived since alone.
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
  const [theirs, waiting, numbers] = await Promise.all([
    ctx.db
      .query("tripPassportFiles")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", traveller._id))
      .collect(),
    ctx.db
      .query("tripPassportFiles")
      .withIndex("by_jobCardId_and_status", (q) =>
        q.eq("jobCardId", traveller.jobCardId).eq("status", "waiting")
      )
      .collect(),
    Promise.all(passports.map(({ encryptedPayload }) => payloadNumberHash(encryptedPayload))),
  ]);
  const theirNumbers = new Set(numbers);
  const held = await Promise.all(
    waiting.map(async (file) => {
      if (!isTheirs(file, traveller)) {
        return null;
      }
      const hash = file.detailsCiphertext && (await payloadNumberHash(file.detailsCiphertext));
      return hash && theirNumbers.has(hash) ? file : null;
    })
  );
  const going = [...theirs, ...held.filter((row) => row !== null)].filter(
    ({ createdAt }) => createdAt < olderThan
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
