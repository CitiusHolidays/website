import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, internalQuery, mutation } from "../_generated/server";
import {
  loadGoogleDriveConnection,
  MAX_AUTOMATIC_REVOKE_ATTEMPTS,
  nextRevokeAttemptAt,
} from "./googleDriveConnection";
import { leaveInDrive, serverKind } from "./lib/driveServer";
import { requireOperationalAdmin } from "./lib/operationalAdminAccess";
import { deletionsByHand, deletionsMadeHere, deletionsOfOthers } from "./tripPassportByHand";
import { clearCopies, eraseFile, isFileTouchedSince } from "./tripPassportErase";
import { queueDriveDeletion } from "./tripPassportState";

/**
 * Deleting a trip's passports (ADR 0023): the CRM's rows and copies at once, the files and the folder
 * in Drive from a queue that keeps trying. Google lets the app delete what the CRM's account owns.
 * A file somebody else put into the folder is theirs, so Google refuses; an Admin then sees it in
 * Settings, with the leftover copies of a Passport Name Scan, and deletes it by hand. A folder that
 * still holds such a file stays. Only folders the CRM made itself are ever queued here.
 */

const DELETIONS_PER_RUN = 100;
/** A folder is deleted after the files in it, so it waits for them, not for a long backoff. */
const FOLDER_PATIENCE = 4;
const FOLDER_AGAIN_MS = 60 * 1000;

/** What of this server's is due in one account. What another server made is never even looked at. */
const dueHere = (ctx: QueryCtx, accountEmail: string, now: number) =>
  deletionsMadeHere(
    ctx.db
      .query("tripPassportDriveDeletions")
      .withIndex("by_accountEmail_and_exhausted_and_nextAttemptAt", (q) =>
        q.eq("accountEmail", accountEmail).eq("exhausted", false).lte("nextAttemptAt", now)
      )
  );

export const dueDeletions = internalQuery({
  args: { accountEmail: v.string(), now: v.number() },
  handler: async (ctx, args) => {
    const due = await dueHere(ctx, args.accountEmail, args.now).take(DELETIONS_PER_RUN);
    return due
      .sort((left, right) => left.kind.localeCompare(right.kind))
      .map(({ _id, checksum, driveFileId, jobCardId, kind }) => ({
        checksum,
        driveFileId,
        id: _id,
        jobCardId,
        kind,
      }));
  },
  returns: v.array(
    v.object({
      checksum: v.optional(v.string()),
      driveFileId: v.string(),
      id: v.id("tripPassportDriveDeletions"),
      jobCardId: v.optional(v.id("jobCards")),
      kind: v.union(v.literal("file"), v.literal("folder")),
    })
  ),
});

/** The next sweep reads this folder again, though nothing in it changes. */
async function lookAgain(ctx: MutationCtx, folderId: string) {
  const row = await ctx.db
    .query("tripPassportFolders")
    .withIndex("by_folderId", (q) => q.eq("folderId", folderId))
    .first();
  if (row) {
    await ctx.db.patch("tripPassportFolders", row._id, { listingDigest: undefined });
  }
}

/** Whether one of these folders is that of another trip than this one. */
export const isInAnotherTrip = internalQuery({
  args: { folderIds: v.array(v.string()), jobCardId: v.optional(v.id("jobCards")) },
  handler: async (ctx, args) => {
    const rows = await Promise.all(
      args.folderIds.map((folderId) =>
        ctx.db
          .query("tripPassportFolders")
          .withIndex("by_folderId", (q) => q.eq("folderId", folderId))
          .first()
      )
    );
    return rows.some((row) => row && row.jobCardId !== args.jobCardId);
  },
  returns: v.boolean(),
});

export const settleDeletions = internalMutation({
  args: {
    accountEmail: v.string(),
    settled: v.array(
      v.object({
        /** Where a file that is kept lies, so that the next look takes it in. */
        folderIds: v.optional(v.array(v.string())),
        id: v.id("tripPassportDriveDeletions"),
        outcome: v.union(
          v.literal("deleted"),
          v.literal("kept"),
          v.literal("not_empty"),
          v.literal("refused"),
          v.literal("retry")
        ),
      })
    ),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    await Promise.all(
      args.settled.map(async ({ folderIds = [], id, outcome }) => {
        const row = await ctx.db.get("tripPassportDriveDeletions", id);
        if (!row) {
          return;
        }
        if (outcome === "deleted" || outcome === "kept") {
          await ctx.db.delete("tripPassportDriveDeletions", id);
          await Promise.all(folderIds.map((folderId) => lookAgain(ctx, folderId)));
          return;
        }
        const attempts = row.attempts + 1;
        const giveUpAfter =
          outcome === "not_empty" ? FOLDER_PATIENCE : MAX_AUTOMATIC_REVOKE_ATTEMPTS;
        await ctx.db.patch("tripPassportDriveDeletions", id, {
          attempts,
          exhausted: outcome === "refused" || attempts >= giveUpAfter,
          nextAttemptAt:
            outcome === "not_empty" ? now + FOLDER_AGAIN_MS : nextRevokeAttemptAt(attempts, now),
        });
      })
    );
    const next = await dueHere(ctx, args.accountEmail, now).first();
    return { more: next !== null };
  },
  returns: v.object({ more: v.boolean() }),
});

/** Queues every folder of a Job Card, or lists it for the Admin when another server made it, and forgets it. */
export async function eraseFolders(ctx: MutationCtx, jobCardId: Id<"jobCards">) {
  const folders = await ctx.db
    .query("tripPassportFolders")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .collect();
  await Promise.all(
    folders.map(async ({ _id, accountEmail, folderId, server }) => {
      if (accountEmail && folderId) {
        await queueDriveDeletion(ctx, {
          accountEmail,
          driveFileId: folderId,
          jobCardId,
          kind: "folder",
          server,
        });
      }
      await ctx.db.delete("tripPassportFolders", _id);
    })
  );
}

/** A file marked as not a passport can be taken back for this long; then its copies go. */
export const DISMISSED_KEPT_MS = 10 * 60 * 1000;

/** Deletes the copies of a file marked as not a passport, unless somebody took that back. */
export const clearDismissed = internalMutation({
  args: { fileId: v.id("tripPassportFiles"), revision: v.number() },
  handler: async (ctx, args) => {
    const file = await ctx.db.get("tripPassportFiles", args.fileId);
    if (file?.status === "dismissed" && file.revision === args.revision) {
      await clearCopies(ctx, file);
      await ctx.scheduler.runAfter(0, internal.crm.tripPassportActions.cleanDrive, {});
    }
    return null;
  },
  returns: v.null(),
});

const FILES_PER_STEP = 200;

/** The trip's next files, and which of them go: `olderThan` leaves what was touched since. */
export async function nextToErase(ctx: QueryCtx, jobCardId: Id<"jobCards">, olderThan: number) {
  const files = await ctx.db
    .query("tripPassportFiles")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(FILES_PER_STEP);
  const stays = await Promise.all(files.map((file) => isFileTouchedSince(ctx, file, olderThan)));
  return { files, going: files.filter((_, index) => !stays[index]) };
}

/**
 * Deletes a trip's passports, a bounded step at a time; false while there is more. The folder goes
 * with the last step. `olderThan` leaves what was touched since, and the folder with it. A step that
 * finds nothing to delete ends it, so a trip with more than a step of those that stay waits for them.
 */
export async function eraseTrip(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  olderThan = Number.POSITIVE_INFINITY
) {
  const { files, going } = await nextToErase(ctx, jobCardId, olderThan);
  for (const file of going) {
    // biome-ignore lint/performance/noAwaitInLoops: each removal moves the same counts.
    await eraseFile(ctx, file);
  }
  if (going.length < files.length) {
    await ctx.scheduler.runAfter(0, internal.crm.tripPassportActions.cleanDrive, {});
    return files.length < FILES_PER_STEP || going.length === 0;
  }
  if (files.length === FILES_PER_STEP) {
    return false;
  }
  const [drops, trips] = await Promise.all([
    ctx.db
      .query("tripPassportDrops")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
      .collect(),
    ctx.db
      .query("tripPassportTrips")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
      .collect(),
  ]);
  await Promise.all([
    ...drops.map((drop) => ctx.db.delete("tripPassportDrops", drop._id)),
    ...trips.map((trip) => ctx.db.delete("tripPassportTrips", trip._id)),
    eraseFolders(ctx, jobCardId),
  ]);
  await ctx.scheduler.runAfter(0, internal.crm.tripPassportActions.cleanDrive, {});
  return true;
}

export const eraseTripStep = internalMutation({
  args: { jobCardId: v.id("jobCards") },
  handler: async (ctx, args) => {
    if (!(await eraseTrip(ctx, args.jobCardId))) {
      await ctx.scheduler.runAfter(0, internal.crm.tripPassportCleanup.eraseTripStep, args);
    }
    return null;
  },
  returns: v.null(),
});

/** An exact Admin says they deleted these passports, as listed to them, in one account's Drive by hand. */
export const clearDeletedByHand = mutation({
  args: { accountEmail: v.string(), driveFileIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    await requireOperationalAdmin(ctx);
    const connection = await loadGoogleDriveConnection(ctx);
    const connected =
      connection?.status === "connected" && connection.accountEmail === args.accountEmail;
    const seen = new Set(args.driveFileIds);
    const [ours, ofOthers] = await Promise.all([
      deletionsByHand(ctx, args.accountEmail, connected),
      deletionsOfOthers(ctx, args.accountEmail),
    ]);
    // What was added since they looked, nobody has deleted yet.
    const isSeen = ({ driveFileId }: { driveFileId: string }) => seen.has(driveFileId);
    const leaveThem = leaveInDrive(serverKind());
    if (leaveThem && ofOthers.some(isSeen)) {
      throw new ConvexError(leaveThem);
    }
    const rows = [...ours, ...ofOthers].filter(isSeen);
    await Promise.all(rows.map((row) => ctx.db.delete("tripPassportDriveDeletions", row._id)));
    return { cleared: rows.length };
  },
  returns: v.object({ cleared: v.number() }),
});
