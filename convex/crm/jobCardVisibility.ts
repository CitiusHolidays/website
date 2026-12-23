import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { canSeeJobCardRecord } from "./lib";
import { type E2eOwnershipActor, patchWithE2eOwnership } from "./lib/e2eOwnership";
import { canSeeEveryJobCard, personNameKey } from "./lib/recordScope";
import type { PortalAccess } from "./lib/staffAccess";

/** The query behind a Job Card, read only when it can decide whether the actor sees the Job Card. */
export async function loadDecidingQuery(
  ctx: MutationCtx | QueryCtx,
  access: PortalAccess,
  job: Pick<Doc<"jobCards">, "queryId">
) {
  return job.queryId && !canSeeEveryJobCard(access)
    ? await ctx.db.get("queries", job.queryId)
    : null;
}

export async function getVisibleJob(
  ctx: MutationCtx | QueryCtx,
  access: PortalAccess,
  jobCardId: Id<"jobCards">
) {
  const job = await ctx.db.get("jobCards", jobCardId);
  if (!job) {
    return null;
  }
  return canSeeJobCardRecord(access, job, await loadDecidingQuery(ctx, access, job)) ? job : null;
}

/**
 * A Job Card's named Tour Manager: `tourManagerId` points at the assignment and
 * `tourManagerName` is that assignment's name, written only here so the two cannot disagree.
 * No assignment means no name: the name is never typed in on its own, because the legacy name
 * match (recordScope, post-tour feedback and reports) grants a same-named Tour Manager scope.
 */
export function jobCardTourManagerLink(
  assignment: Pick<Doc<"tourManagerAssignments">, "_id" | "name"> | null | undefined
) {
  return {
    tourManagerId: assignment?._id,
    tourManagerName: assignment?.name.trim() ?? "",
  };
}

/** Upper bound on assignment rows read when deriving one Job Card's Tour Manager set. */
export const MAX_TOUR_MANAGER_ASSIGNMENTS_PER_JOB_CARD = 500;

type AssignmentIdentity = Pick<
  Doc<"tourManagerAssignments">,
  "externalProfileId" | "staffId" | "status"
>;
type AssignmentName = Pick<
  Doc<"tourManagerAssignments">,
  "externalProfileId" | "name" | "staffId" | "status"
>;

/**
 * Normalized names of active name-only assignments: no staff identity and no external profile.
 * These are the only names the legacy Tour Manager name fallback may match.
 */
export function legacyTourManagerNamesFrom(assignments: readonly AssignmentName[]) {
  const names = new Set<string>();
  for (const assignment of assignments) {
    const key = personNameKey(assignment.name);
    if (
      assignment.status === "Assigned" &&
      !assignment.staffId &&
      !assignment.externalProfileId &&
      key
    ) {
      names.add(key);
    }
  }
  return [...names].sort((left, right) => left.localeCompare(right));
}

function activeStaffIds(
  assignments: readonly AssignmentIdentity[],
  external: boolean
): Id<"staffUsers">[] {
  const ids = new Set<Id<"staffUsers">>();
  for (const assignment of assignments) {
    if (
      assignment.status === "Assigned" &&
      assignment.staffId &&
      Boolean(assignment.externalProfileId) === external
    ) {
      ids.add(assignment.staffId);
    }
  }
  return [...ids].sort((left, right) => String(left).localeCompare(String(right)));
}

/**
 * Employee Tour Managers with an active assignment, deduplicated and sorted so the stored array
 * is deterministic. Name-only and external-profile rows (even when they carry an external app
 * login's staffId) are left out: this list also decides whether the legacy name route still
 * applies, and an external login must never switch that off for an employee.
 */
export function assignedTourManagerStaffIdsFrom(assignments: readonly AssignmentIdentity[]) {
  return activeStaffIds(assignments, false);
}

/** App logins of external tour managers with an active assignment (profile and staffId). */
export function externalTourManagerStaffIdsFrom(assignments: readonly AssignmentIdentity[]) {
  return activeStaffIds(assignments, true);
}

export function sameTourManagerStaffIds(
  current: readonly Id<"staffUsers">[] | undefined,
  next: readonly Id<"staffUsers">[]
) {
  const sorted = (ids: readonly Id<"staffUsers">[]) =>
    ids.map(String).sort((left, right) => left.localeCompare(right));
  const stored = sorted(current ?? []);
  const derived = sorted(next);
  return stored.length === derived.length && stored.every((id, index) => id === derived[index]);
}

export async function expectedAssignedTourManagerStaffIds(
  ctx: MutationCtx | QueryCtx,
  jobCardId: Id<"jobCards">
) {
  const assignments = await ctx.db
    .query("tourManagerAssignments")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(MAX_TOUR_MANAGER_ASSIGNMENTS_PER_JOB_CARD + 1);
  if (assignments.length > MAX_TOUR_MANAGER_ASSIGNMENTS_PER_JOB_CARD) {
    throw new ConvexError(
      "This Job Card has too many tour manager assignments. Remove unused assignments first."
    );
  }
  return assignedTourManagerStaffIdsFrom(assignments);
}

/**
 * The derived Tour Manager fields a Job Card should hold, or null when all are already stored and
 * current. Shared by the live writer and the backfill migrations. A missing
 * `externalTourManagerStaffIds` counts as empty, so Job Cards without an external login are not
 * stale on its account.
 */
export async function staleTourManagerVisibilityPatch(
  ctx: MutationCtx | QueryCtx,
  job: Pick<
    Doc<"jobCards">,
    "_id" | "assignedTourManagerStaffIds" | "externalTourManagerStaffIds" | "legacyTourManagerNames"
  >
) {
  const assignments = await ctx.db
    .query("tourManagerAssignments")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
    .take(MAX_TOUR_MANAGER_ASSIGNMENTS_PER_JOB_CARD + 1);
  if (assignments.length > MAX_TOUR_MANAGER_ASSIGNMENTS_PER_JOB_CARD) {
    throw new ConvexError(
      "This Job Card has too many tour manager assignments. Remove unused assignments first."
    );
  }
  const next = assignedTourManagerStaffIdsFrom(assignments);
  const external = externalTourManagerStaffIdsFrom(assignments);
  const names = legacyTourManagerNamesFrom(assignments);
  const storedNames = job.legacyTourManagerNames;
  if (
    job.assignedTourManagerStaffIds !== undefined &&
    sameTourManagerStaffIds(job.assignedTourManagerStaffIds, next) &&
    sameTourManagerStaffIds(job.externalTourManagerStaffIds, external) &&
    storedNames !== undefined &&
    storedNames.length === names.length &&
    storedNames.every((name, index) => name === names[index])
  ) {
    return null;
  }
  return {
    assignedTourManagerStaffIds: next,
    externalTourManagerStaffIds: external,
    legacyTourManagerNames: names,
  };
}

/**
 * Recomputes `jobCards.assignedTourManagerStaffIds` and `legacyTourManagerNames` from
 * `tourManagerAssignments`. Call it after every assignment write that can change a Job
 * Card's active set: create, update (including moving to another Job Card), and delete. Both
 * fields are written the first time even when empty, which ends the `tourManagerName`
 * fallback for that Job Card. A missing Job Card (deleted by the cascade) is a no-op. Only the
 * derived fields are patched, so list ordering by `updatedAt` is unaffected.
 */
export async function syncJobCardTourManagerVisibility(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  actor?: E2eOwnershipActor
) {
  const job = await ctx.db.get("jobCards", jobCardId);
  if (!job) {
    return;
  }
  const patch = await staleTourManagerVisibilityPatch(ctx, job);
  if (!patch) {
    return;
  }
  if (actor) {
    await patchWithE2eOwnership(ctx, "jobCards", jobCardId, patch, actor);
    return;
  }
  await ctx.db.patch("jobCards", jobCardId, patch);
}
