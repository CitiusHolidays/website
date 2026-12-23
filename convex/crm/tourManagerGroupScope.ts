import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { loadDecidingQuery, MAX_TOUR_MANAGER_ASSIGNMENTS_PER_JOB_CARD } from "./jobCardVisibility";
import {
  type JobCardRecordGrant,
  jobCardRecordGrant,
  ownsAuthRecord,
  ownsNamedRecord,
  type QueryVisibilityRecord,
} from "./lib/recordScope";
import { PERMISSIONS } from "./lib/rolePolicy";
import { type PortalAccess, requireStaff } from "./lib/staffAccess";

/**
 * Which travellers on one Job Card the actor may see. Office access is the whole Job Card.
 * A Tour Manager whose only route to the Job Card is their assignment sees the travel batches
 * they are assigned to, or the whole Job Card when an assignment names no batch.
 */
export type TravellerGroupScope =
  | { kind: "jobCard" }
  | { kind: "batches"; travelBatchIds: ReadonlySet<string> };

const WHOLE_JOB_CARD: TravellerGroupScope = { kind: "jobCard" };
const NO_TRAVELLERS: TravellerGroupScope = { kind: "batches", travelBatchIds: new Set() };

type ScopeAssignment = Pick<
  Doc<"tourManagerAssignments">,
  "externalProfileId" | "name" | "staffId" | "status" | "travelBatchId"
>;
type ScopeBatch = Pick<Doc<"travelBatches">, "_id" | "tourManagerName">;

function scopeFromAssignments(own: readonly ScopeAssignment[]): TravellerGroupScope | null {
  if (own.length === 0) {
    return null;
  }
  if (own.some((assignment) => !assignment.travelBatchId)) {
    return WHOLE_JOB_CARD;
  }
  return {
    kind: "batches",
    travelBatchIds: new Set(own.map((assignment) => String(assignment.travelBatchId))),
  };
}

/**
 * Pure scope rule.
 *
 * 1. The caller's own active staff assignments: any without a batch opens the whole Job Card,
 *    otherwise the assigned batches.
 * 2. Only when `legacyNames` is allowed and no employee assignment (a staff identity without an
 *    external profile) is on the Job Card:
 *    active name-only rows (no staff id, no external profile) that match the caller's name.
 * 3. Only when the Job Card has no assignment rows at all: the batch-level, then Job Card-level,
 *    `tourManagerName`.
 *
 * External profile names never match. An external tour manager's login uses rule 1 alone, and on
 * a Job Card with Travel Batches only its assignments that name a batch count. Anything else is an
 * empty group, never the whole roster.
 */
export function tourManagerGroupScopeFrom(input: {
  access: PortalAccess;
  assignments: readonly ScopeAssignment[];
  batches: readonly ScopeBatch[];
  job: { tourManagerName?: string | null };
  /** Whether the Job Card has Travel Batches; only read for an external tour manager's login. */
  jobHasBatches?: boolean;
  legacyNames?: boolean;
}): TravellerGroupScope {
  const { access, assignments } = input;
  const ownStaff = assignments.filter(
    (assignment) =>
      assignment.status === "Assigned" &&
      Boolean(assignment.staffId && access.staffId) &&
      String(assignment.staffId) === String(access.staffId)
  );
  if (access.externalTourManager === true) {
    // Fail closed: on a Job Card split into Travel Batches, an external login's assignment
    // without a batch opens no group until Operations sets the batch.
    const usable =
      input.jobHasBatches === false
        ? ownStaff
        : ownStaff.filter((assignment) => Boolean(assignment.travelBatchId));
    return scopeFromAssignments(usable) ?? NO_TRAVELLERS;
  }
  const fromStaff = scopeFromAssignments(ownStaff);
  if (fromStaff) {
    return fromStaff;
  }
  // Only employee assignments end the legacy name route; an external login never does.
  if (
    input.legacyNames === false ||
    assignments.some((assignment) => assignment.staffId && !assignment.externalProfileId)
  ) {
    return NO_TRAVELLERS;
  }
  const ownNamed = assignments.filter(
    (assignment) =>
      assignment.status === "Assigned" &&
      !assignment.externalProfileId &&
      ownsNamedRecord(access, assignment.name)
  );
  const fromNames = scopeFromAssignments(ownNamed);
  if (fromNames) {
    return fromNames;
  }
  if (assignments.length > 0) {
    return NO_TRAVELLERS;
  }
  const namedBatches = input.batches.filter((batch) =>
    ownsNamedRecord(access, batch.tourManagerName)
  );
  if (namedBatches.length > 0) {
    return {
      kind: "batches",
      travelBatchIds: new Set(namedBatches.map((batch) => String(batch._id))),
    };
  }
  return ownsNamedRecord(access, input.job.tourManagerName) ? WHOLE_JOB_CARD : NO_TRAVELLERS;
}

export async function loadTourManagerGroupScope(
  ctx: QueryCtx | MutationCtx,
  access: PortalAccess,
  job: Pick<Doc<"jobCards">, "_id" | "tourManagerName">,
  options: { legacyNames?: boolean } = {}
): Promise<TravellerGroupScope> {
  const assignments = await ctx.db
    .query("tourManagerAssignments")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
    .take(MAX_TOUR_MANAGER_ASSIGNMENTS_PER_JOB_CARD + 1);
  if (assignments.length > MAX_TOUR_MANAGER_ASSIGNMENTS_PER_JOB_CARD) {
    throw new ConvexError(
      "This Job Card has too many tour manager assignments. Remove unused assignments first."
    );
  }
  const batches =
    assignments.length > 0 || options.legacyNames === false
      ? []
      : await ctx.db
          .query("travelBatches")
          .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
          .take(MAX_TOUR_MANAGER_ASSIGNMENTS_PER_JOB_CARD);
  const jobHasBatches =
    access.externalTourManager === true
      ? (await ctx.db
          .query("travelBatches")
          .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
          .first()) !== null
      : undefined;
  return tourManagerGroupScopeFrom({
    access,
    assignments,
    batches,
    job,
    jobHasBatches,
    ...options,
  });
}

/**
 * The caller's grant on a Job Card and the traveller scope it allows, or null when the Job Card
 * is not visible. Office access keeps the whole roster; a Tour Manager-only grant is narrowed
 * to the actor's group.
 */
export async function resolveTravellerAccess(
  ctx: QueryCtx | MutationCtx,
  access: PortalAccess,
  job: Doc<"jobCards">,
  linkedQuery?: QueryVisibilityRecord | null
): Promise<{ grant: JobCardRecordGrant; scope: TravellerGroupScope } | null> {
  const grant = jobCardRecordGrant(access, job, linkedQuery);
  if (grant === null) {
    return null;
  }
  if (grant === "office") {
    return { grant, scope: WHOLE_JOB_CARD };
  }
  return { grant, scope: await loadTourManagerGroupScope(ctx, access, job) };
}

export async function resolveTravellerGroupScope(
  ctx: QueryCtx | MutationCtx,
  access: PortalAccess,
  job: Doc<"jobCards">,
  linkedQuery?: QueryVisibilityRecord | null
): Promise<TravellerGroupScope | null> {
  return (await resolveTravellerAccess(ctx, access, job, linkedQuery))?.scope ?? null;
}

/**
 * Operations with the whole Job Card in view: what a trip's travellers see is written, and counted,
 * for every group, so a tour manager's grant for one group is not enough.
 */
export async function requireWholeTrip(ctx: QueryCtx | MutationCtx, rawJobCardId: string) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_OPERATIONS);
  const jobCardId = ctx.db.normalizeId("jobCards", rawJobCardId);
  const job = jobCardId ? await ctx.db.get("jobCards", jobCardId) : null;
  const linkedQuery = job ? await loadDecidingQuery(ctx, access, job) : null;
  const scope = job ? await resolveTravellerGroupScope(ctx, access, job, linkedQuery) : null;
  if (!job || scope?.kind !== "jobCard") {
    throw new ConvexError("Job Card not found or not assigned to you");
  }
  return { access, job };
}

export function travellerInGroupScope(
  scope: TravellerGroupScope,
  traveller: { travelBatchId?: Id<"travelBatches"> | string | null }
) {
  if (scope.kind === "jobCard") {
    return true;
  }
  return (
    Boolean(traveller.travelBatchId) && scope.travelBatchIds.has(String(traveller.travelBatchId))
  );
}

type ScopeReaderEntry = {
  grant: JobCardRecordGrant;
  job: Doc<"jobCards">;
  scope: TravellerGroupScope;
} | null;

/**
 * Per-request reader for lists whose rows name a traveller (visa, ticket, seat). Each Job Card's
 * grant and scope is resolved once. `jobForTraveller` returns the Job Card only when the row's
 * traveller is inside the caller's scope; a row without a traveller is visible only with
 * whole-Job Card scope. `knownJobs` lets a caller reuse Job Cards it already loaded.
 */
export function createTravellerScopeReader(
  ctx: QueryCtx | MutationCtx,
  access: PortalAccess,
  knownJobs?: ReadonlyMap<string, Doc<"jobCards">>
) {
  const entries = new Map<string, Promise<ScopeReaderEntry>>();
  const load = (jobCardId: Id<"jobCards">) => {
    const key = String(jobCardId);
    let entry = entries.get(key);
    if (!entry) {
      entry = (async () => {
        const job = knownJobs?.get(key) ?? (await ctx.db.get("jobCards", jobCardId));
        if (!job) {
          return null;
        }
        const linkedQuery = await loadDecidingQuery(ctx, access, job);
        const resolved = await resolveTravellerAccess(ctx, access, job, linkedQuery);
        return resolved ? { ...resolved, job } : null;
      })();
      entries.set(key, entry);
    }
    return entry;
  };
  return {
    async jobForTraveller(
      jobCardId: Id<"jobCards">,
      traveller: { travelBatchId?: Id<"travelBatches"> | string | null } | null
    ) {
      const entry = await load(jobCardId);
      if (!entry) {
        return null;
      }
      if (entry.scope.kind === "jobCard") {
        return entry.job;
      }
      return traveller && travellerInGroupScope(entry.scope, traveller) ? entry.job : null;
    },
    load,
  };
}

/**
 * Staff writes on a Job Card follow the scope its lists are read with: the group a row is in now
 * and the group it would go to must both be the writer's. Who has the whole Job Card passes every
 * check below without a read. Everybody else gets the same plain refusal, before anything about
 * the row is said, so the checks run before `assertStillAsSeen` and before the first write.
 */
const refuse = (): never => {
  throw new ConvexError("FORBIDDEN");
};

/** The Job Card and how much of it the caller may write, or null when they cannot see it. */
export async function loadWritableJob(
  ctx: QueryCtx | MutationCtx,
  access: PortalAccess,
  jobCardId: Id<"jobCards">
) {
  const job = await ctx.db.get("jobCards", jobCardId);
  if (!job) {
    return null;
  }
  const linkedQuery = await loadDecidingQuery(ctx, access, job);
  const scope = await resolveTravellerGroupScope(ctx, access, job, linkedQuery);
  return scope ? { job, scope } : null;
}

/** `loadWritableJob` for an existing row: a Job Card the caller cannot see is refused. */
export async function requireWritableJob(
  ctx: QueryCtx | MutationCtx,
  access: PortalAccess,
  jobCardId: Id<"jobCards">
) {
  return (await loadWritableJob(ctx, access, jobCardId)) ?? refuse();
}

/** For what belongs to every group: the Job Card's own fields, owners, Travel Batches and plan. */
export async function assertWholeJobCard(
  ctx: QueryCtx | MutationCtx,
  access: PortalAccess,
  job: Doc<"jobCards">,
  linkedQuery: QueryVisibilityRecord | null
) {
  const scope = await resolveTravellerGroupScope(ctx, access, job, linkedQuery);
  if (scope?.kind !== "jobCard") {
    refuse();
  }
}

/** Every row must name a group of the writer's. A row that names none is the whole Job Card's. */
export function assertInGroup(
  scope: TravellerGroupScope,
  ...rows: readonly ({ travelBatchId?: string | null } | null)[]
) {
  if (!rows.every((row) => travellerInGroupScope(scope, row ?? {}))) {
    refuse();
  }
}

/** The same for rows that name a traveller, by the traveller's group. Takes ids as they were sent. */
export async function assertTravellersInGroup(
  ctx: QueryCtx | MutationCtx,
  scope: TravellerGroupScope,
  ...travellerIds: readonly (string | null | undefined)[]
) {
  if (scope.kind === "jobCard") {
    return;
  }
  const travellers = await Promise.all(
    [...new Set(travellerIds)].map((raw) => {
      const id = raw ? ctx.db.normalizeId("travellers", raw) : null;
      return id ? ctx.db.get("travellers", id) : null;
    })
  );
  assertInGroup(scope, ...travellers);
}

/** More tickets or seats than this on one PNR are not checked one by one: the PNR is refused. */
const MAX_PNR_ROWS_CHECKED = 500;

/**
 * A PNR names no group. It is the writer's when they made it and every ticket and seat on it is of
 * their group. Who put a ticket there says nothing: anybody can move an own traveller onto a PNR.
 */
export async function isPnrInGroup(
  ctx: QueryCtx | MutationCtx,
  access: PortalAccess,
  scope: TravellerGroupScope,
  { _id: pnrId, createdBy }: Pick<Doc<"pnrs">, "_id" | "createdBy">
) {
  if (scope.kind === "jobCard") {
    return true;
  }
  if (!ownsAuthRecord(access, createdBy)) {
    return false;
  }
  const [tickets, seats] = await Promise.all([
    ctx.db
      .query("tickets")
      .withIndex("by_pnrId", (q) => q.eq("pnrId", pnrId))
      .take(MAX_PNR_ROWS_CHECKED + 1),
    ctx.db
      .query("seatAllocations")
      .withIndex("by_pnrId", (q) => q.eq("pnrId", pnrId))
      .take(MAX_PNR_ROWS_CHECKED + 1),
  ]);
  if (Math.max(tickets.length, seats.length) > MAX_PNR_ROWS_CHECKED) {
    return false;
  }
  const travellerIds = new Set([...tickets, ...seats].map((row) => row.travellerId));
  const travellers = await Promise.all(
    [...travellerIds].map((id) => (id ? ctx.db.get("travellers", id) : null))
  );
  return travellers.every((traveller) => travellerInGroupScope(scope, traveller ?? {}));
}

export async function assertPnrInGroup(
  ctx: MutationCtx,
  access: PortalAccess,
  scope: TravellerGroupScope,
  pnr: Doc<"pnrs">
) {
  if (!(await isPnrInGroup(ctx, access, scope, pnr))) {
    refuse();
  }
}
