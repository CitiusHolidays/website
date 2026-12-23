import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { query } from "../_generated/server";
import { CALLING_BOARD_MAX_ASSIGNMENTS, CALLING_BOARD_MAX_TRAVELLERS } from "./callingBoardPolicy";
import { PERMISSIONS, requireStaff } from "./lib";
import { callingBoardResultValidator } from "./operationsReturnContracts";
import { loadRowsByIdInBatches, mapInBoundedBatches } from "./paginationPolicy";
import { createTravellerScopeReader, type TravellerGroupScope } from "./tourManagerGroupScope";

type Traveller = Doc<"travellers">;

/** One index range of travellers. `travelBatchId: null` is the whole Job Card. */
interface TravellerGroup {
  job: Doc<"jobCards">;
  travelBatchId: Id<"travelBatches"> | null;
}

/** Batches assigned on each Job Card, in list order; null when an assignment covers all of it. */
function assignedBatchesByJobCard(assignments: readonly Doc<"tourManagerAssignments">[]) {
  const byJobCard = new Map<Id<"jobCards">, Set<Id<"travelBatches">> | null>();
  for (const { jobCardId, travelBatchId } of assignments) {
    if (!jobCardId) {
      continue;
    }
    const batches = byJobCard.get(jobCardId);
    if (!travelBatchId || batches === null) {
      byJobCard.set(jobCardId, null);
    } else if (batches) {
      batches.add(travelBatchId);
    } else {
      byJobCard.set(jobCardId, new Set([travelBatchId]));
    }
  }
  return [...byJobCard];
}

/** The assigned batches the caller may see; null when that is the whole Job Card. */
function visibleBatches(
  ctx: QueryCtx,
  assigned: ReadonlySet<Id<"travelBatches">> | null,
  scope: TravellerGroupScope
) {
  if (scope.kind === "jobCard") {
    return assigned && [...assigned];
  }
  if (assigned) {
    return [...assigned].filter((batchId) => scope.travelBatchIds.has(String(batchId)));
  }
  return [...scope.travelBatchIds].flatMap((rawId) => {
    const batchId = ctx.db.normalizeId("travelBatches", rawId);
    return batchId ? [batchId] : [];
  });
}

function readGroup(ctx: QueryCtx, { job, travelBatchId }: TravellerGroup, count: number) {
  const travellers = ctx.db.query("travellers");
  const group = travelBatchId
    ? travellers.withIndex("by_jobCardId_and_travelBatchId", (q) =>
        q.eq("jobCardId", job._id).eq("travelBatchId", travelBatchId)
      )
    : travellers.withIndex("by_jobCardId_createdAt", (q) => q.eq("jobCardId", job._id));
  return group.order("desc").take(count);
}

/** Reads group after group until one traveller past the limit proves that more exist. */
async function readTravellers(ctx: QueryCtx, groups: readonly TravellerGroup[]) {
  const found: { job: Doc<"jobCards">; traveller: Traveller }[] = [];
  for (const group of groups) {
    const remaining = CALLING_BOARD_MAX_TRAVELLERS + 1 - found.length;
    if (remaining === 0) {
      break;
    }
    // biome-ignore lint/performance/noAwaitInLoops: each read may take only what the groups before it left of the limit.
    const travellers = await readGroup(ctx, group, remaining);
    found.push(...travellers.map((traveller) => ({ job: group.job, traveller })));
  }
  return found;
}

function isOnboarded(traveller: Traveller) {
  return Boolean(traveller.fullName && traveller.travelHub && traveller.foodPreference);
}

function hasDocsPending(traveller: Traveller) {
  const visaDone = traveller.visaStatus === "Approved" || traveller.visaStatus === "Not Required";
  return !visaDone || traveller.ticketStatus !== "Issued";
}

/** Only what the board shows: no contact, passport or guardian details. */
function boardRow(traveller: Traveller, job: Doc<"jobCards">) {
  return {
    callingStatus: traveller.callingStatus,
    cancellation: traveller.cancellation ?? false,
    fullName: traveller.fullName,
    guestType: traveller.guestType,
    id: traveller._id,
    jobCardId: traveller.jobCardId,
    jobCode: job.jobCode,
    lastMinuteDrop: traveller.lastMinuteDrop ?? false,
    travelBatchCode: traveller.travelBatchCode ?? "",
    travelBatchId: traveller.travelBatchId ?? ("" as const),
    travelBatchReference: traveller.travelBatchReference ?? "",
    travelHub: traveller.travelHub ?? "",
  };
}

/**
 * The travellers the Tour Managers listed on screen look after. `totals` counts every traveller
 * read, `rows` holds the first `rowLimit` of them, and `complete` is false when the read stopped
 * at the limit, so the totals are then "at least". The assignment ids only choose groups; which
 * travellers come back is decided by the same Job Card and group scope as the traveller list.
 */
export const forTourManagers = query({
  args: { assignmentIds: v.array(v.string()), rowLimit: v.number() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_TOUR_MANAGERS);
    if (!access.permissions.includes(PERMISSIONS.VIEW_TRAVELLERS)) {
      throw new ConvexError("FORBIDDEN");
    }
    if (args.assignmentIds.length > CALLING_BOARD_MAX_ASSIGNMENTS) {
      throw new ConvexError(
        `The calling board covers at most ${CALLING_BOARD_MAX_ASSIGNMENTS} Tour Managers`
      );
    }
    const assignmentIds = args.assignmentIds.map((rawId) => {
      const id = ctx.db.normalizeId("tourManagerAssignments", rawId);
      if (!id) {
        throw new ConvexError("Invalid Tour Manager id");
      }
      return id;
    });
    const assignments = await loadRowsByIdInBatches(
      ctx,
      "tourManagerAssignments",
      assignmentIds,
      CALLING_BOARD_MAX_ASSIGNMENTS
    );
    const scopes = createTravellerScopeReader(ctx, access);
    const groups = await mapInBoundedBatches(
      assignedBatchesByJobCard(assignments),
      async ([jobCardId, assigned]): Promise<TravellerGroup[]> => {
        const visible = await scopes.load(jobCardId);
        if (!visible) {
          return [];
        }
        const { job, scope } = visible;
        const batches = visibleBatches(ctx, assigned, scope);
        return batches
          ? batches.map((travelBatchId) => ({ job, travelBatchId }))
          : [{ job, travelBatchId: null }];
      }
    );
    const found = await readTravellers(ctx, groups.flat());
    const counted = found.slice(0, CALLING_BOARD_MAX_TRAVELLERS);
    const rowLimit = Math.max(1, Math.min(Math.floor(args.rowLimit), CALLING_BOARD_MAX_TRAVELLERS));
    return {
      complete: found.length === counted.length,
      rows: counted.slice(0, rowLimit).map(({ job, traveller }) => boardRow(traveller, job)),
      totals: {
        docsPending: counted.filter(({ traveller }) => hasDocsPending(traveller)).length,
        onboarded: counted.filter(({ traveller }) => isOnboarded(traveller)).length,
        total: counted.length,
      },
    };
  },
  returns: callingBoardResultValidator,
});
