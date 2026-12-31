import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { type AppSurface, isAppPilotOn, requireAppPilotForSurface } from "./appPilot";
import { CLOSED_JOB_CARD_STATUS, DEPARTURE_WINDOW_DAYS, listSet } from "./figureLists";
import { getVisibleJob } from "./jobCardVisibility";
import {
  canEditContractingRecord,
  canEditOperationsRecord,
  canSeeJobCardRecord,
  canSeeQueryRecord,
  PERMISSIONS,
  publicJobCard,
  publicTravelBatch,
  requireStaff,
} from "./lib";
import { getPortalAccess, type PortalAccess } from "./lib/staffAccess";
import { assertListSearchReady } from "./listSearch";
import {
  applyCrmCreatedAtIndexRange,
  applyCrmCursorFilters,
  applyCrmDateIndexRange,
  boundedPaginationOptions,
  loadRowsByIdInBatches,
  mapInBoundedBatches,
} from "./paginationPolicy";
import { assertReferenceDate, shiftCalendarDate } from "./referenceTimePolicy";
import { resolveTravellerGroupScope } from "./tourManagerGroupScope";

export function projectJobCardListRow(
  job: Parameters<typeof publicJobCard>[0],
  linkedQuery?: Parameters<typeof publicJobCard>[1]
) {
  const {
    collaboratorStaffIds,
    paymentTerms: _paymentTerms,
    preDepartureChecklist: _checklist,
    ...listRow
  } = publicJobCard(job, linkedQuery);
  return { ...listRow, hasCollaborators: collaboratorStaffIds.length > 0 };
}

/** The reader's day for the groups that leave soon. Those are read by travel date, the next one first. */
function departingFrom({ referenceDate, show }: { referenceDate?: string; show?: string }) {
  return show === "departing" ? assertReferenceDate(referenceDate ?? "") : null;
}

function jobCardListSource(
  ctx: QueryCtx,
  args: { createdAtFrom?: number; createdAtTo?: number },
  search: string | undefined,
  leavesFrom: string | null
) {
  const jobCards = ctx.db.query("jobCards");
  if (search) {
    return jobCards.withSearchIndex("search_list", (q) => q.search("listSearchText", search));
  }
  return leavesFrom
    ? jobCards
        .withIndex("by_travelStartDate", (q) =>
          applyCrmDateIndexRange(q, "travelStartDate", {
            before: shiftCalendarDate(leavesFrom, DEPARTURE_WINDOW_DAYS + 1),
            from: leavesFrom,
          })
        )
        .order("asc")
    : jobCards.withIndex("by_createdAt", (q) => applyCrmCreatedAtIndexRange(q, args)).order("desc");
}

export async function handleJobCardListPage(
  ctx: QueryCtx,
  args: {
    createdAtFrom?: number;
    createdAtTo?: number;
    paginationOpts: { numItems: number; cursor: string | null };
    queryType?: string;
    referenceDate?: string;
    search?: string;
    show?: "departing" | "open";
    status?: string;
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_JOB_CARDS);
  const leavesFrom = departingFrom(args);
  const search = args.search?.trim();
  await assertListSearchReady(ctx, "jobCards", search);
  const byCreation = !(search || leavesFrom);
  const source = jobCardListSource(ctx, args, search, leavesFrom);
  // Both sets leave closed Job Cards out, so a page is not cut short by them.
  const shownSource = args.show
    ? source.filter((q) => q.neq(q.field("status"), CLOSED_JOB_CARD_STATUS))
    : source;
  const filteredSource = applyCrmCursorFilters(shownSource, {
    createdAtFrom: byCreation ? undefined : args.createdAtFrom,
    createdAtTo: byCreation ? undefined : args.createdAtTo,
    equals: { queryType: args.queryType, status: args.status },
  });
  const sourcePage = await filteredSource.paginate(boundedPaginationOptions(args.paginationOpts));
  const set = listSet("jobCards", args.show);
  const jobs = set
    ? sourcePage.page.filter((job) => set.holds(job, leavesFrom ?? ""))
    : sourcePage.page;
  const linkedQueries = await loadRowsByIdInBatches(
    ctx,
    "queries",
    jobs.flatMap((job) => (job.queryId ? [job.queryId] : [])),
    jobs.length
  );
  const queryById = new Map(linkedQueries.map((row) => [String(row._id), row]));
  const visibleRows = jobs.filter((job) =>
    canSeeJobCardRecord(access, job, job.queryId ? queryById.get(String(job.queryId)) : null)
  );
  const page = await mapInBoundedBatches(visibleRows, async (job) => {
    const linkedQuery = (job.queryId && queryById.get(String(job.queryId))) || null;
    return {
      ...projectJobCardListRow(job, linkedQuery),
      ...(await jobCardHolderFlags(ctx, access, job, linkedQuery)),
    };
  });
  return { ...sourcePage, page };
}

/** What this person may do with the Job Card, by the rules `update` and `updateStatus` check. */
export async function jobCardHolderFlags(
  ctx: QueryCtx,
  access: PortalAccess,
  job: Doc<"jobCards">,
  linkedQuery: Doc<"queries"> | null
) {
  const held = new Set(access.permissions);
  const may = (permissions: string[]) => permissions.some((permission) => held.has(permission));
  const { MANAGE_FINANCE, MANAGE_JOB_CARDS, MANAGE_OPERATIONS } = PERMISSIONS;
  const holdsOperations = canEditOperationsRecord(access, job);
  const canEdit =
    may([MANAGE_JOB_CARDS, MANAGE_OPERATIONS]) &&
    (holdsOperations || canEditContractingRecord(access, job));
  const canMoveOn = may([MANAGE_JOB_CARDS, MANAGE_OPERATIONS, MANAGE_FINANCE]) && holdsOperations;
  // Who leads one group of the trip holds only that group.
  const holdsWhole =
    (canEdit || canMoveOn) &&
    (await resolveTravellerGroupScope(ctx, access, job, linkedQuery))?.kind === "jobCard";
  return { canEdit: canEdit && holdsWhole, canMoveOn: canMoveOn && holdsWhole };
}

/**
 * Citius Connect trip list: Job Cards where the caller holds an active ("Assigned") staff Tour
 * Manager assignment, newest Job Card id first within the caller's assignments. Pages walk the
 * caller's own assignments, so a Job Card with several batch assignments appears once: only
 * the first assignment row for a Job Card emits it. Rows are still checked against
 * `canSeeJobCardRecord`, and the optional status filter applies after pagination, so a page
 * can be shorter than requested while `isDone` is false.
 */
export async function handleMyAssignedJobCardsPage(
  ctx: QueryCtx,
  args: {
    paginationOpts: { numItems: number; cursor: string | null };
    status?: string;
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_JOB_CARDS);
  const { staffId } = access;
  if (!staffId) {
    return { continueCursor: "", isDone: true, page: [] };
  }
  const assignmentPage = await ctx.db
    .query("tourManagerAssignments")
    .withIndex("by_staffId_and_status_and_jobCardId", (q) =>
      q.eq("staffId", staffId).eq("status", "Assigned")
    )
    .order("desc")
    .paginate(boundedPaginationOptions(args.paginationOpts));
  const firstAssignments = await Promise.all(
    assignmentPage.page.map(async (assignment) => {
      const { jobCardId } = assignment;
      if (!jobCardId) {
        return null;
      }
      const first = await ctx.db
        .query("tourManagerAssignments")
        .withIndex("by_staffId_and_status_and_jobCardId", (q) =>
          q.eq("staffId", staffId).eq("status", "Assigned").eq("jobCardId", jobCardId)
        )
        .order("desc")
        .first();
      return first && String(first._id) === String(assignment._id) ? jobCardId : null;
    })
  );
  const jobCardIds = firstAssignments.filter((id) => id !== null);
  // Rows for Job Cards whose app pilot is off are dropped below; the page cursor still walks
  // assignments, so a short or empty page does not mean the list is done.
  const jobs = await loadRowsByIdInBatches(ctx, "jobCards", jobCardIds, jobCardIds.length);
  const jobById = new Map(jobs.map((job) => [String(job._id), job]));
  const linkedQueries = await loadRowsByIdInBatches(
    ctx,
    "queries",
    jobs.flatMap((job) => (job.queryId ? [job.queryId] : [])),
    jobs.length
  );
  const queryById = new Map(linkedQueries.map((row) => [String(row._id), row]));
  const page = jobCardIds.flatMap((jobCardId) => {
    const job = jobById.get(String(jobCardId));
    if (!job || (args.status && job.status !== args.status) || !isAppPilotOn(job)) {
      return [];
    }
    const linkedQuery = job.queryId ? queryById.get(String(job.queryId)) : null;
    if (!canSeeJobCardRecord(access, job, linkedQuery)) {
      return [];
    }
    return [projectJobCardListRow(job, linkedQuery)];
  });
  return { ...assignmentPage, page };
}

async function loadVisibleJobCardRow(
  ctx: QueryCtx,
  args: {
    jobCardId?: string;
    queryId?: string;
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_JOB_CARDS);
  const normalizedJobCardId = args.jobCardId
    ? ctx.db.normalizeId("jobCards", args.jobCardId)
    : null;
  const normalizedQueryId = args.queryId ? ctx.db.normalizeId("queries", args.queryId) : null;
  let job: Doc<"jobCards"> | null = null;
  if (normalizedJobCardId) {
    job = await ctx.db.get("jobCards", normalizedJobCardId);
  } else if (normalizedQueryId) {
    job = await ctx.db
      .query("jobCards")
      .withIndex("by_queryId", (q) => q.eq("queryId", normalizedQueryId))
      .unique();
  }
  if (!job) {
    return null;
  }
  const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
  if (!canSeeJobCardRecord(access, job, linkedQuery)) {
    return null;
  }
  const queryCode =
    linkedQuery && canSeeQueryRecord(access, linkedQuery) ? linkedQuery.queryCode : undefined;
  return { job, linkedQuery, queryCode };
}

export async function handleJobCardGetListRow(
  ctx: QueryCtx,
  args: {
    jobCardId?: string;
    queryId?: string;
  }
) {
  const visible = await loadVisibleJobCardRow(ctx, args);
  return visible ? publicJobCard(visible.job, visible.linkedQuery, visible.queryCode) : null;
}

/** `getDetail`: the list row; the tour manager app surface also needs the trip's pilot on. */
export async function handleJobCardGetDetail(
  ctx: QueryCtx,
  args: { jobCardId?: string; queryId?: string; surface?: AppSurface }
) {
  const visible = await loadVisibleJobCardRow(ctx, args);
  if (!visible) {
    return null;
  }
  requireAppPilotForSurface(visible.job, args.surface);
  return publicJobCard(visible.job, visible.linkedQuery, visible.queryCode);
}

/**
 * The Job Card behind a Tour Manager assignment, for the "Tour Manager allocated" notification
 * link. Null, never an error, when the id is malformed, the assignment is gone or has no Job
 * Card, or the caller may not see that Job Card, so a stale link cannot reveal that it exists.
 */
export async function handleJobCardIdForTourManagerAssignment(
  ctx: QueryCtx,
  args: { assignmentId: string }
) {
  const access = await getPortalAccess(ctx);
  if (!(access.allowed && access.permissions.includes(PERMISSIONS.VIEW_JOB_CARDS))) {
    return null;
  }
  const assignmentId = ctx.db.normalizeId("tourManagerAssignments", args.assignmentId);
  const assignment = assignmentId ? await ctx.db.get("tourManagerAssignments", assignmentId) : null;
  if (!assignment?.jobCardId) {
    return null;
  }
  const job = await getVisibleJob(ctx, access, assignment.jobCardId);
  return job?._id ?? null;
}

export async function handleListTravelBatches(
  ctx: QueryCtx,
  args: {
    jobCardId: string;
    paginationOpts: { numItems: number; cursor: string | null };
    surface?: AppSurface;
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_JOB_CARDS);
  const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
  if (!jobCardId) {
    throw new ConvexError("Invalid Job Card id");
  }
  const job = await ctx.db.get("jobCards", jobCardId);
  if (!job) {
    throw new ConvexError("Job Card not found");
  }
  const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
  if (!canSeeJobCardRecord(access, job, linkedQuery)) {
    throw new ConvexError("FORBIDDEN");
  }
  requireAppPilotForSurface(job, args.surface);
  const page = await ctx.db
    .query("travelBatches")
    .withIndex("by_jobCardId_and_createdAt", (q) => q.eq("jobCardId", jobCardId))
    .order("asc")
    .paginate(boundedPaginationOptions(args.paginationOpts));
  return { ...page, page: page.page.map(publicTravelBatch) };
}
