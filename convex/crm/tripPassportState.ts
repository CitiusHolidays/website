import type { FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { jobCardRecordGrant, PERMISSIONS, type PortalAccess, requireStaff } from "./lib";
import { isMadeHere } from "./lib/driveServer";
import { resolveOperationalControl } from "./lib/operationalControls";
import type { JobCardRecordGrant } from "./lib/recordScope";
import { portalAccessForStaff } from "./lib/staffAccess";
import {
  canReadPassportInStaffWorkspace,
  canScanPassportNamesInStaffWorkspace,
} from "./passportPolicy";
import { NO_ROW_DETAILS } from "./passportScanRowDetails";
import type { TripPassportCounts } from "./tripPassportTables";

/**
 * The state of a trip's passport files (ADR 0023): who may act, how a file moves from one state to
 * the next, and how the workers are woken. `moveFile` is the only way a file changes, so the numbers
 * on the drop and on the trip always add up.
 */

export const TRIP_PASSPORTS_CONTROL = "files.trip_passports" as const;
export const SWITCHED_OFF = "Trip passports are switched off. Ask an Admin.";

/** Files read side by side. Drive allows far more; this keeps a drop from crowding the CRM out. */
export const LANES = 6;
/** Longer than any single piece of work can run, so a lane or a claim that lapsed has died. */
export const LEASE_MS = 10 * 60 * 1000;

/** Everything a settled or refused file must not keep of a passport. */
export const NO_READING = {
  ...NO_ROW_DETAILS,
  candidateTravellerIds: undefined,
  givenNames: undefined,
  nameSource: undefined,
  nameWarnings: undefined,
  reason: undefined,
  reasonFields: undefined,
  surname: undefined,
};

export async function tripPassportsOn(ctx: QueryCtx | MutationCtx, at = Date.now()) {
  return (await resolveOperationalControl(ctx, TRIP_PASSPORTS_CONTROL, { at })).enabled;
}

export async function requireSwitchedOn(ctx: QueryCtx | MutationCtx) {
  if (!(await tripPassportsOn(ctx))) {
    throw new ConvexError(SWITCHED_OFF);
  }
}

async function grantOn(ctx: QueryCtx | MutationCtx, access: PortalAccess, job: Doc<"jobCards">) {
  const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
  return jobCardRecordGrant(access, job, linkedQuery);
}

/**
 * Whether they may upload and read passports on a Job Card and change its travellers. The trip tells
 * its page the same, as `canAddPassports`, so the page never offers what is refused here.
 */
export const mayAddPassports = (access: PortalAccess, grant: JobCardRecordGrant | null) =>
  access.permissions.includes(PERMISSIONS.MANAGE_VISA) &&
  access.permissions.includes(PERMISSIONS.MANAGE_TRAVELLERS) &&
  canScanPassportNamesInStaffWorkspace(access, grant);

const mayWork = async (ctx: QueryCtx | MutationCtx, access: PortalAccess, job: Doc<"jobCards">) =>
  mayAddPassports(access, await grantOn(ctx, access, job));

/** Whether a staff member may see passports on this Job Card now; decides who gets the bell. */
export async function maySeePassports(
  ctx: QueryCtx | MutationCtx,
  staff: Doc<"staffUsers"> | null,
  job: Doc<"jobCards">
) {
  if (!staff?.active) {
    return false;
  }
  const access = portalAccessForStaff(staff);
  return (
    access.permissions.includes(PERMISSIONS.VIEW_VISA) &&
    canReadPassportInStaffWorkspace(access, await grantOn(ctx, access, job))
  );
}

async function jobCardFor(ctx: QueryCtx | MutationCtx, jobCardIdRaw: string) {
  const jobCardId = ctx.db.normalizeId("jobCards", jobCardIdRaw);
  const job = jobCardId ? await ctx.db.get("jobCards", jobCardId) : null;
  if (!job) {
    throw new ConvexError("FORBIDDEN");
  }
  return job;
}

/** The caller and the Job Card, or FORBIDDEN: the authority to upload passports there. */
export async function requireTripWork(ctx: QueryCtx | MutationCtx, jobCardIdRaw: string) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_VISA);
  const job = await jobCardFor(ctx, jobCardIdRaw);
  const { staffId } = access;
  if (!(staffId && (await mayWork(ctx, access, job)))) {
    throw new ConvexError("FORBIDDEN");
  }
  return { access, job, staffId };
}

/** The caller and the Job Card, or FORBIDDEN: the authority to read passports there. */
export async function requireTripRead(ctx: QueryCtx | MutationCtx, jobCardIdRaw: string) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_VISA);
  const job = await jobCardFor(ctx, jobCardIdRaw);
  if (!canReadPassportInStaffWorkspace(access, await grantOn(ctx, access, job))) {
    throw new ConvexError("FORBIDDEN");
  }
  return { access, job };
}

/** The file with its Job Card and the caller, who may work on it, or FORBIDDEN. */
export async function requireFileWork(ctx: QueryCtx | MutationCtx, fileIdRaw: string) {
  const fileId = ctx.db.normalizeId("tripPassportFiles", fileIdRaw);
  const file = fileId ? await ctx.db.get("tripPassportFiles", fileId) : null;
  if (!file) {
    throw new ConvexError("FORBIDDEN");
  }
  return { ...(await requireTripWork(ctx, file.jobCardId)), file };
}

/** Nobody dropped a file that was put into the folder: Drive decided who may put one there. */
const FOLDER_READER: PortalAccess = {
  allowed: true,
  email: "",
  name: "Passport folder",
  permissions: [PERMISSIONS.MANAGE_TRAVELLERS, PERMISSIONS.MANAGE_VISA],
  roles: [],
};

/**
 * On whose authority a file is worked on, checked as it stands now, or null once they lost it.
 * Asked again in every transaction that writes.
 */
export async function actingAccess(
  ctx: QueryCtx | MutationCtx,
  file: Doc<"tripPassportFiles">,
  job: Doc<"jobCards">
): Promise<PortalAccess | null> {
  if (!file.actorStaffId) {
    return FOLDER_READER;
  }
  const staff = await ctx.db.get("staffUsers", file.actorStaffId);
  if (!staff?.active) {
    return null;
  }
  const access = portalAccessForStaff(staff);
  return (await mayWork(ctx, access, job)) ? access : null;
}

export const NO_COUNTS: TripPassportCounts = {
  completed: 0,
  created: 0,
  dismissed: 0,
  failed: 0,
  processing: 0,
  same: 0,
  waiting: 0,
};

type Counted = Pick<Doc<"tripPassportFiles">, "outcome" | "status">;

function countOf({ outcome, status }: Counted): keyof TripPassportCounts {
  switch (status) {
    case "waiting":
    case "failed":
    case "dismissed":
      return status;
    case "done":
      return outcome === "created" || outcome === "completed" ? outcome : "same";
    default:
      return "processing";
  }
}

function recount(counts: TripPassportCounts, from: Counted | null, to: Counted | null) {
  const next = { ...counts };
  if (from) {
    next[countOf(from)] = Math.max(0, next[countOf(from)] - 1);
  }
  if (to) {
    next[countOf(to)] += 1;
  }
  return next;
}

export async function tripCounts(ctx: QueryCtx | MutationCtx, jobCardId: Id<"jobCards">) {
  return await ctx.db
    .query("tripPassportTrips")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .first();
}

/** Marked as not a passport, and its copies are deleted: only the row is left. */
export const isCleared = ({ inDrive, status, storageId }: Doc<"tripPassportFiles">) =>
  status === "dismissed" && !(storageId || inDrive);

/** Moves one file's place in the numbers of its drop and its trip, and ends the drop with its last. */
async function count(
  ctx: MutationCtx,
  file: Pick<Doc<"tripPassportFiles">, "dropId" | "jobCardId">,
  from: Counted | null,
  to: Counted | null
) {
  if (from && to && countOf(from) === countOf(to)) {
    return;
  }
  const now = Date.now();
  const [trip, drop] = await Promise.all([
    tripCounts(ctx, file.jobCardId),
    ctx.db.get("tripPassportDrops", file.dropId),
  ]);
  if (trip) {
    await ctx.db.patch("tripPassportTrips", trip._id, {
      counts: recount(trip.counts, from, to),
      updatedAt: now,
    });
  } else {
    await ctx.db.insert("tripPassportTrips", {
      counts: recount(NO_COUNTS, from, to),
      jobCardId: file.jobCardId,
      updatedAt: now,
    });
  }
  if (drop) {
    const counts = recount(drop.counts, from, to);
    await ctx.db.patch("tripPassportDrops", drop._id, { counts, lastActivityAt: now });
    await finishDrop(ctx, { ...drop, counts });
  }
}

/** Ends a drop once no more files are coming and none is on its way, and rings the bell once. */
export async function finishDrop(ctx: MutationCtx, drop: Doc<"tripPassportDrops">) {
  if (drop.finishedAt || !drop.sealedAt || drop.counts.processing > 0) {
    return;
  }
  await ctx.db.patch("tripPassportDrops", drop._id, { finishedAt: Date.now() });
  await ctx.scheduler.runAfter(0, internal.crm.tripPassportFlow.ringForDrop, { dropId: drop._id });
}

type NewFile = Omit<
  Doc<"tripPassportFiles">,
  "_creationTime" | "_id" | "attempts" | "claim" | "createdAt" | "revision" | "updatedAt"
>;

export async function addFile(ctx: MutationCtx, file: NewFile) {
  const now = Date.now();
  const id = await ctx.db.insert("tripPassportFiles", {
    ...file,
    attempts: 0,
    claim: 0,
    createdAt: now,
    revision: 1,
    updatedAt: now,
  });
  await count(ctx, file, null, file);
  return id;
}

/** Every change of a file goes through here. A change of state is a new revision for reviewers. */
export async function moveFile(
  ctx: MutationCtx,
  file: Doc<"tripPassportFiles">,
  patch: Partial<Doc<"tripPassportFiles">>
) {
  const next = { ...file, ...patch };
  const moved = next.status !== file.status || next.outcome !== file.outcome;
  await ctx.db.patch("tripPassportFiles", file._id, {
    ...patch,
    revision: file.revision + (moved ? 1 : 0),
    updatedAt: Date.now(),
  });
  await count(ctx, file, file, next);
}

export async function removeFile(ctx: MutationCtx, file: Doc<"tripPassportFiles">) {
  await ctx.db.delete("tripPassportFiles", file._id);
  await count(ctx, file, file, null);
}

/** Wakes the workers that are not at work. Does nothing while the switch is off. */
export async function wakeLanes(ctx: MutationCtx, delayMs = 0) {
  const now = Date.now();
  if (!(await tripPassportsOn(ctx, now))) {
    return;
  }
  const rows = await ctx.db.query("tripPassportLanes").withIndex("by_lane").take(LANES);
  const byLane = new Map(rows.map((row) => [row.lane, row]));
  // Annotated: the generated references would otherwise need this module's own type.
  const runLane: FunctionReference<"action", "internal", { lane: number; turn: number }, null> =
    internal.crm.tripPassportActions.runLane;
  for (let lane = 0; lane < LANES; lane += 1) {
    const row = byLane.get(lane);
    if (row && row.leaseUntil > now) {
      continue;
    }
    const turn = (row?.turn ?? 0) + 1;
    const leaseUntil = now + delayMs + LEASE_MS;
    if (row) {
      // biome-ignore lint/performance/noAwaitInLoops: a handful of lanes, written in order.
      await ctx.db.patch("tripPassportLanes", row._id, { leaseUntil, turn });
    } else {
      await ctx.db.insert("tripPassportLanes", { lane, leaseUntil, turn });
    }
    await ctx.scheduler.runAfter(delayMs, runLane, { lane, turn });
  }
}

/**
 * Has Drive delete a file or folder the CRM is done with, however long that takes. What another server
 * made is never deleted: it goes on the Admin's list, because nothing else would know of it any more.
 */
export async function queueDriveDeletion(
  ctx: MutationCtx,
  target: Pick<
    Doc<"tripPassportDriveDeletions">,
    "accountEmail" | "checksum" | "driveFileId" | "kind"
  > & {
    /** So that the last look knows the trip's own folder. */
    jobCardId: Id<"jobCards">;
    /** The mark of the server that made it. */
    server: string | undefined;
  }
) {
  const queued = await ctx.db
    .query("tripPassportDriveDeletions")
    .withIndex("by_driveFileId", (q) => q.eq("driveFileId", target.driveFileId))
    .first();
  if (queued) {
    // Somebody may be on the old row, having seen no file before the upload arrived: their "it is gone"
    // is about that row, and this one is looked at afresh.
    await ctx.db.delete("tripPassportDriveDeletions", queued._id);
  }
  const now = Date.now();
  await ctx.db.insert("tripPassportDriveDeletions", {
    ...target,
    attempts: 0,
    createdAt: now,
    exhausted: !isMadeHere(target),
    nextAttemptAt: now,
  });
}
