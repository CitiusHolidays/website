import { type Infer, type ObjectType, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalAction, internalMutation, internalQuery } from "../_generated/server";
import { assertMigrationSecret } from "../migrationAuth";
import { googleDriveConnectionState, loadGoogleDriveConnection } from "./googleDriveConnection";
import { isMadeHere, thisServer } from "./lib/driveServer";
import { insertWithE2eOwnership } from "./lib/e2eOwnership";
import { MAX_OCR_SOURCE_BYTES } from "./lib/googleDriveApi";
import { driveName } from "./lib/googleDriveFiles";
import { RETENTION_PERIODS, retentionCutoff, tripRetentionVerdict } from "./lib/retentionSchedule";
import { tripEndLookup } from "./lib/retentionTrips";
import { workDateFor } from "./officeCheckInVerification";
import {
  addFile,
  finishDrop,
  moveFile,
  NO_COUNTS,
  queueDriveDeletion,
  tripPassportsOn,
  wakeLanes,
} from "./tripPassportState";

/**
 * The one Drive folder of a Job Card (ADR 0023). A row says what Drive should hold; the action in
 * `tripPassportActions` makes it so, now or whenever Drive is there again. The folder's id is
 * reserved at Google and stored here before the folder is made, so nothing makes a second one.
 *
 * A folder belongs to the account it was made in. When an Admin connects another account, trips that
 * have not ended get a new folder there; the old one stays where it is, and comes back into use if
 * the old account does.
 */

const RETRY_BASE_MS = 60 * 1000;
const RETRY_MAX_MS = 60 * 60 * 1000;
/** Longer than one pass over the folders can take. */
const FOLDERS_PER_PASS = 25;
const FOLDERS_PER_PAGE = 200;
const PAGE = 50;
/** An open drop with no sign of life for this long gets no more files. */
const DROP_IDLE_MS = 10 * 60 * 1000;
const FETCHABLE_TYPES = new Set([
  "application/octet-stream",
  "application/pdf",
  "image/heic",
  "image/heif",
  "image/jpeg",
  "image/png",
]);

type Folder = Doc<"tripPassportFolders">;

async function connectedAccount(ctx: QueryCtx | MutationCtx) {
  const connection = await loadGoogleDriveConnection(ctx);
  return connection?.status === "connected" ? connection.accountEmail : undefined;
}

/** The trip's folder row for the connected account, or null. */
async function findFolder(ctx: MutationCtx, jobCardId: Id<"jobCards">) {
  const [account, rows] = await Promise.all([
    connectedAccount(ctx),
    ctx.db
      .query("tripPassportFolders")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
      .collect(),
  ]);
  const usable = rows.filter((row) => row.status !== "gone" && isMadeHere(row));
  const found = account
    ? (usable.find((row) => row.accountEmail === account) ??
      usable.find((row) => !row.accountEmail))
    : usable[0];
  return found ?? null;
}

/** The trip's folder row for the connected account, made when there is none. */
export async function ensureFolder(ctx: MutationCtx, jobCardId: Id<"jobCards">): Promise<Folder> {
  const found = await findFolder(ctx, jobCardId);
  if (found) {
    return found;
  }
  const now = Date.now();
  const id = await insertWithE2eOwnership(ctx, "tripPassportFolders", {
    attempts: 0,
    createdAt: now,
    jobCardId,
    nextAttemptAt: now,
    server: thisServer(),
    status: "waiting",
    updatedAt: now,
  });
  const folder = await ctx.db.get("tripPassportFolders", id);
  if (!folder) {
    throw new Error("A folder row that was just made is gone");
  }
  return folder;
}

/**
 * Asks for a Job Card's folder, or for its new name. Called in a transaction of its own by whoever
 * makes or renames a Job Card, so whatever goes wrong here never stops them.
 */
export const want = internalMutation({
  args: { jobCardId: v.id("jobCards") },
  handler: async (ctx, args) => {
    if (!(await ctx.db.get("jobCards", args.jobCardId))) {
      return null;
    }
    const end = await tripEndLookup(ctx).forJobCard(args.jobCardId);
    const cutoff = retentionCutoff(Date.now(), RETENTION_PERIODS.passportScansAfterTrip);
    // Its passports are deleted, and the folder with them: a new name makes no new one.
    const isOver = end !== "missing" && tripRetentionVerdict(end, cutoff) === "expired";
    const folder = isOver
      ? await findFolder(ctx, args.jobCardId)
      : await ensureFolder(ctx, args.jobCardId);
    if (!folder) {
      return null;
    }
    await ctx.db.patch("tripPassportFolders", folder._id, {
      attempts: 0,
      nextAttemptAt: Date.now(),
    });
    if (await tripPassportsOn(ctx)) {
      await ctx.scheduler.runAfter(0, internal.crm.tripPassportActions.tendFolders, {});
    }
    return null;
  },
  returns: v.null(),
});

/** For the code that makes or renames a Job Card. Never throws; the sweep catches up. */
export async function wantTripFolder(ctx: MutationCtx, jobCardId: Id<"jobCards">) {
  try {
    await ctx.runMutation(internal.crm.tripPassportFolders.want, { jobCardId });
  } catch {
    console.error("A trip's passport folder could not be asked for.");
  }
}

const folderWork = v.object({
  appliedName: v.optional(v.string()),
  folderId: v.optional(v.string()),
  id: v.id("tripPassportFolders"),
  jobCardId: v.id("jobCards"),
  name: v.string(),
  status: v.union(v.literal("ready"), v.literal("waiting")),
});

export function folderName(job: Pick<Doc<"jobCards">, "clientName" | "jobCode">) {
  return driveName(job.jobCode, job.clientName);
}

/** The next folders Drive has work for. Each is put off first, so a pass that dies is retried. */
export const claimFolders = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (!(await tripPassportsOn(ctx)) || (await googleDriveConnectionState(ctx)) !== "connected") {
      return [];
    }
    const now = Date.now();
    const [account, due] = await Promise.all([
      connectedAccount(ctx),
      ctx.db
        .query("tripPassportFolders")
        .withIndex("by_nextAttemptAt", (q) => q.gt("nextAttemptAt", 0).lte("nextAttemptAt", now))
        .take(FOLDERS_PER_PASS),
    ]);
    const claimed = await Promise.all(
      due.map(async (row) => {
        const job = await ctx.db.get("jobCards", row.jobCardId);
        const mine = isMadeHere(row) && (!row.accountEmail || row.accountEmail === account);
        const { status } = row;
        await ctx.db.patch("tripPassportFolders", row._id, {
          attempts: row.attempts + 1,
          // A folder in another account waits for that account, not for a clock.
          nextAttemptAt:
            job && mine && status !== "gone"
              ? now + Math.min(RETRY_BASE_MS * 2 ** row.attempts, RETRY_MAX_MS)
              : undefined,
        });
        return job && mine && status !== "gone"
          ? {
              appliedName: row.appliedName,
              folderId: row.folderId,
              id: row._id,
              jobCardId: row.jobCardId,
              name: folderName(job),
              status,
            }
          : null;
      })
    );
    return claimed.filter((row) => row !== null);
  },
  returns: v.array(folderWork),
});

/** Stores the id reserved for a folder; whoever came first decides, and everyone uses theirs. */
export const reserveFolder = internalMutation({
  args: { accountEmail: v.string(), folderId: v.string(), id: v.id("tripPassportFolders") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get("tripPassportFolders", args.id);
    if (!row || row.status === "gone") {
      return null;
    }
    if (row.folderId) {
      return row.accountEmail === args.accountEmail ? row.folderId : null;
    }
    await ctx.db.patch("tripPassportFolders", row._id, {
      accountEmail: args.accountEmail,
      folderId: args.folderId,
      updatedAt: Date.now(),
    });
    return args.folderId;
  },
  returns: v.union(v.string(), v.null()),
});

/** Drive confirmed the folder and its name. A Job Card renamed meanwhile is looked at again. */
export const settleFolder = internalMutation({
  args: {
    accountEmail: v.string(),
    appliedName: v.string(),
    folderId: v.string(),
    id: v.id("tripPassportFolders"),
    jobCardId: v.id("jobCards"),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get("tripPassportFolders", args.id);
    if (!row) {
      // The trip was deleted while Google made its folder, so nobody would ever delete that.
      await queueDriveDeletion(ctx, {
        accountEmail: args.accountEmail,
        driveFileId: args.folderId,
        jobCardId: args.jobCardId,
        kind: "folder",
        server: thisServer(),
      });
    }
    const job = row ? await ctx.db.get("jobCards", row.jobCardId) : null;
    if (row && row.status !== "gone") {
      const renamed = job !== null && folderName(job) !== args.appliedName;
      await ctx.db.patch("tripPassportFolders", row._id, {
        appliedName: args.appliedName,
        attempts: 0,
        nextAttemptAt: renamed ? Date.now() : undefined,
        status: "ready",
        updatedAt: Date.now(),
      });
    }
    return null;
  },
  returns: v.null(),
});

/** Whether the trip has a folder in Drive that goes with it (`eraseFolders`). */
export async function hasOwnFolder(ctx: QueryCtx, jobCardId: Id<"jobCards">) {
  const rows = await ctx.db
    .query("tripPassportFolders")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .collect();
  return rows.some((row) => row.folderId && row.status !== "gone" && isMadeHere(row));
}

/** A person binned or deleted the folder: the trip gets another, and this one is never reused. */
export async function retireFolder(ctx: MutationCtx, id: Id<"tripPassportFolders">) {
  const row = await ctx.db.get("tripPassportFolders", id);
  if (row && row.status !== "gone") {
    await ctx.db.patch("tripPassportFolders", row._id, {
      nextAttemptAt: undefined,
      status: "gone",
      updatedAt: Date.now(),
    });
  }
  if (row) {
    await ensureFolder(ctx, row.jobCardId);
  }
}

export const folderGone = internalMutation({
  args: { id: v.id("tripPassportFolders") },
  handler: async (ctx, args) => {
    await retireFolder(ctx, args.id);
    return null;
  },
  returns: v.null(),
});

/** The folder one file goes to, for the worker that holds the file. */
export const folderFor = internalMutation({
  args: { jobCardId: v.id("jobCards") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get("jobCards", args.jobCardId);
    if (!job) {
      return null;
    }
    const { _id, appliedName, folderId, status } = await ensureFolder(ctx, args.jobCardId);
    return status === "gone"
      ? null
      : {
          appliedName,
          folderId,
          id: _id,
          jobCardId: args.jobCardId,
          name: folderName(job),
          status,
        };
  },
  returns: v.union(folderWork, v.null()),
});

/** Another account was connected: trips that have not ended get a folder there. A page at a time. */
export const moveToAccount = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("tripPassportFolders")
      .paginate({ cursor: args.cursor, numItems: PAGE });
    const trips = tripEndLookup(ctx);
    const today = workDateFor(Date.now());
    for (const { jobCardId } of page.page) {
      // biome-ignore lint/performance/noAwaitInLoops: two rows of one trip must see each other.
      const end = await trips.forJobCard(jobCardId);
      if (end !== "missing" && (end === null || end >= today)) {
        await ensureFolder(ctx, jobCardId);
      }
    }
    if (page.isDone) {
      await wakeLanes(ctx);
      await ctx.scheduler.runAfter(0, internal.crm.tripPassportActions.tendFolders, {});
    } else {
      await ctx.scheduler.runAfter(0, internal.crm.tripPassportFolders.moveToAccount, {
        cursor: page.continueCursor,
      });
    }
    return null;
  },
  returns: v.null(),
});

const folderPage = v.object({
  folders: v.array(
    v.object({
      digest: v.optional(v.string()),
      filesInside: v.number(),
      folderId: v.string(),
      id: v.id("tripPassportFolders"),
    })
  ),
  next: v.union(v.string(), v.null()),
});

/** One page of the folders of trips that have not ended, the newest first. */
async function foldersOfOpenTrips(ctx: QueryCtx | MutationCtx, cursor: string | null) {
  const account = await connectedAccount(ctx);
  if (!account || (await googleDriveConnectionState(ctx)) !== "connected") {
    return { folders: [], next: null };
  }
  const page = await ctx.db
    .query("tripPassportFolders")
    .withIndex("by_accountEmail_and_status", (q) =>
      q.eq("accountEmail", account).eq("status", "ready")
    )
    .order("desc")
    .paginate({ cursor, numItems: FOLDERS_PER_PAGE });
  const trips = tripEndLookup(ctx);
  const today = workDateFor(Date.now());
  const open = await Promise.all(
    page.page.map(async (row) => {
      const end = await trips.forJobCard(row.jobCardId);
      return row.folderId && isMadeHere(row) && end !== "missing" && (end === null || end >= today)
        ? {
            digest: row.listingDigest,
            filesInside: row.filesInside ?? 0,
            folderId: row.folderId,
            id: row._id,
          }
        : null;
    })
  );
  return {
    folders: open.filter((row) => row !== null),
    next: page.isDone ? null : page.continueCursor,
  };
}

/** Start of a sweep: wakes the workers, ends drops whose browser went away, names the folders. */
export const beginSweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (!(await tripPassportsOn(ctx))) {
      return { folders: [], next: null };
    }
    const now = Date.now();
    const idle = await ctx.db
      .query("tripPassportDrops")
      .withIndex("by_sealedAt_and_lastActivityAt", (q) =>
        q.eq("sealedAt", undefined).lte("lastActivityAt", now - DROP_IDLE_MS)
      )
      .take(PAGE);
    await Promise.all(
      idle.map(async (drop) => {
        await ctx.db.patch("tripPassportDrops", drop._id, { sealedAt: now });
        await finishDrop(ctx, { ...drop, sealedAt: now });
      })
    );
    await wakeLanes(ctx);
    return await foldersOfOpenTrips(ctx, null);
  },
  returns: folderPage,
});

/** The next page of folders to look into. */
export const openFolders = internalQuery({
  args: { cursor: v.string() },
  handler: async (ctx, args) => await foldersOfOpenTrips(ctx, args.cursor),
  returns: folderPage,
});

function firstState(file: { mimeType: string; size: number }) {
  if (!FETCHABLE_TYPES.has(file.mimeType)) {
    return { failureCode: "unsupported_type" as const, status: "failed" as const };
  }
  return file.size > MAX_OCR_SOURCE_BYTES
    ? { failureCode: "too_large" as const, status: "failed" as const }
    : { dueAt: Date.now(), status: "fetching" as const };
}

const listedFile = v.object({
  checksum: v.optional(v.string()),
  id: v.string(),
  mimeType: v.string(),
  size: v.number(),
});
type ListedFile = Infer<typeof listedFile>;

const GONE_UNREAD = {
  dueAt: undefined,
  failureCode: "file_gone_from_drive",
  status: "failed",
} as const;
const NOTHING_MORE = {} as const;

/** Whether this trip has yet to take the file in. One being deleted is left alone. */
async function isNewToUs(ctx: MutationCtx, listed: ListedFile, jobCardId: Id<"jobCards">) {
  const [known, going] = await Promise.all([
    ctx.db
      .query("tripPassportFiles")
      .withIndex("by_driveFileId", (q) => q.eq("driveFileId", listed.id))
      .first(),
    ctx.db
      .query("tripPassportDriveDeletions")
      .withIndex("by_driveFileId", (q) => q.eq("driveFileId", listed.id))
      .first(),
  ]);
  if (going || !known) {
    return !going;
  }
  const isMoved = known.jobCardId !== jobCardId;
  const isReplaced = Boolean(known.driveChecksum && known.driveChecksum !== listed.checksum);
  if (isReplaced && !isMoved && known.status === "fetching") {
    // Not brought here yet, so the content that is there now is the one that will be.
    await ctx.db.patch("tripPassportFiles", known._id, { driveChecksum: listed.checksum });
    return false;
  }
  if (isMoved || isReplaced) {
    // Drive's file is this trip's, or another passport, now. The CRM keeps what it had of it.
    await moveFile(ctx, known, {
      driveAccount: undefined,
      driveChecksum: undefined,
      driveFileId: undefined,
      driveServer: undefined,
      inDrive: false,
      ...(known.status === "fetching" ? GONE_UNREAD : NOTHING_MORE),
    });
    return true;
  }
  if (!known.driveChecksum && listed.checksum && known.inDrive) {
    await ctx.db.patch("tripPassportFiles", known._id, { driveChecksum: listed.checksum });
  }
  return false;
}

/** One listing's new files, as one drop that nobody made. */
async function takeIn(ctx: MutationCtx, folder: Folder, found: ListedFile[]) {
  const now = Date.now();
  const { accountEmail, jobCardId } = folder;
  const dropId = await ctx.db.insert("tripPassportDrops", {
    arrived: found.length,
    counts: NO_COUNTS,
    createdAt: now,
    expected: found.length,
    jobCardId,
    lastActivityAt: now,
  });
  for (const listed of found) {
    // biome-ignore lint/performance/noAwaitInLoops: every file adds to the same counts.
    await addFile(ctx, {
      driveAccount: accountEmail,
      driveChecksum: listed.checksum,
      driveFileId: listed.id,
      driveServer: thisServer(),
      dropId,
      inDrive: true,
      jobCardId,
      mimeType: listed.mimeType,
      size: listed.size,
      ...firstState(listed),
    });
  }
  const drop = await ctx.db.get("tripPassportDrops", dropId);
  if (drop) {
    await ctx.db.patch("tripPassportDrops", dropId, { sealedAt: now });
    await finishDrop(ctx, { ...drop, sealedAt: now });
  }
  await wakeLanes(ctx);
}

/** Takes in what a folder holds that the CRM does not know: put there by hand, or replaced. */
export const recordListing = internalMutation({
  args: {
    /** Set with the last part of a listing only. */
    digest: v.optional(v.string()),
    files: v.array(listedFile),
    id: v.id("tripPassportFolders"),
  },
  handler: async (ctx, args) => {
    const folder = await ctx.db.get("tripPassportFolders", args.id);
    if (!folder || folder.status === "gone" || !(await tripPassportsOn(ctx))) {
      return null;
    }
    const found: ListedFile[] = [];
    for (const listed of args.files) {
      // biome-ignore lint/performance/noAwaitInLoops: a replaced file moves the trip's counts.
      if (await isNewToUs(ctx, listed, folder.jobCardId)) {
        found.push(listed);
      }
    }
    if (found.length > 0) {
      await takeIn(ctx, folder, found);
    }
    if (args.digest) {
      await ctx.db.patch("tripPassportFolders", folder._id, { listingDigest: args.digest });
    }
    return null;
  },
  returns: v.null(),
});

const backfillCounts = v.object({
  already: v.number(),
  ended: v.number(),
  isDone: v.boolean(),
  scanned: v.number(),
  wanted: v.number(),
});

/** One page of Job Cards and what each needs, without a change. */
async function backfillPage(ctx: QueryCtx | MutationCtx, cursor: string | null) {
  const page = await ctx.db.query("jobCards").paginate({ cursor, numItems: PAGE });
  const trips = tripEndLookup(ctx);
  const today = workDateFor(Date.now());
  const needs = await Promise.all(
    page.page.map(async (job) => {
      const end = await trips.forJobCard(job._id);
      if (end === "missing" || (end !== null && end < today) || job.status === "Closed") {
        return { jobCardId: job._id, need: "ended" as const };
      }
      const folders = await ctx.db
        .query("tripPassportFolders")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
        .collect();
      const need = folders.some(isMadeHere) ? ("already" as const) : ("wanted" as const);
      return { jobCardId: job._id, need };
    })
  );
  return { needs, page };
}

const backfillArgs = { cursor: v.union(v.string(), v.null()), secret: v.string() };
type BackfillArgs = ObjectType<typeof backfillArgs>;
const backfillResult = backfillCounts.extend({ continueCursor: v.string() });

function tally({ needs, page }: Awaited<ReturnType<typeof backfillPage>>) {
  const countOf = (need: string) => needs.filter((row) => row.need === need).length;
  return {
    already: countOf("already"),
    continueCursor: page.continueCursor,
    ended: countOf("ended"),
    isDone: page.isDone,
    scanned: needs.length,
    wanted: countOf("wanted"),
  };
}

export const backfillDryRunPage = internalQuery({
  args: backfillArgs,
  handler: async (ctx, args) => {
    assertMigrationSecret(args.secret);
    return tally(await backfillPage(ctx, args.cursor));
  },
  returns: backfillResult,
});

export const backfillPageNow = internalMutation({
  args: backfillArgs,
  handler: async (ctx, args) => {
    assertMigrationSecret(args.secret);
    const found = await backfillPage(ctx, args.cursor);
    for (const { jobCardId, need } of found.needs) {
      if (need === "wanted") {
        // biome-ignore lint/performance/noAwaitInLoops: one small insert each, in a bounded page.
        await ensureFolder(ctx, jobCardId);
      }
    }
    return tally(found);
  },
  returns: backfillResult,
});

const BACKFILL_PAGES = 200;

/**
 * Asks for the folders of Job Cards that were there before the switch: every trip that has not
 * ended, undated ones included. `dryRun` counts and changes nothing. The folders appear within one
 * sweep once the switch is on and Drive is connected.
 */
export const backfill = internalAction({
  args: { dryRun: v.boolean(), secret: v.string() },
  handler: async (ctx, args) => {
    const total = { already: 0, ended: 0, isDone: false, scanned: 0, wanted: 0 };
    let cursor: string | null = null;
    for (let pages = 0; pages < BACKFILL_PAGES && !total.isDone; pages += 1) {
      const pageArgs: BackfillArgs = { cursor, secret: args.secret };
      const page: ReturnType<typeof tally> = args.dryRun
        ? // biome-ignore lint/performance/noAwaitInLoops: each page starts where the last ended.
          await ctx.runQuery(internal.crm.tripPassportFolders.backfillDryRunPage, pageArgs)
        : await ctx.runMutation(internal.crm.tripPassportFolders.backfillPageNow, pageArgs);
      total.already += page.already;
      total.ended += page.ended;
      total.scanned += page.scanned;
      total.wanted += page.wanted;
      total.isDone = page.isDone;
      cursor = page.continueCursor;
    }
    return total;
  },
  returns: backfillCounts,
});
