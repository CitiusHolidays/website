import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { assertBookedChangesAccepted } from "./bookedFlightChanges";
import { importedFlight, importedLegs, replacedLegs } from "./flightImportRows";
import { resolveImportTravelBatchId } from "./importProcessor";
import { getVisibleJob } from "./jobCardVisibility";
import { createActivity, PERMISSIONS, type PortalAccess, requireStaff } from "./lib";
import {
  applyCrmCursorFilters,
  boundedPaginationOptions,
  compactPageItems,
  mapInBoundedBatches,
} from "./paginationPolicy";
import { assertInGroup, loadWritableJob } from "./tourManagerGroupScope";

export const flightSegmentInput = v.object({
  airline: v.string(),
  arriveTime: v.optional(v.string()),
  dateLabel: v.string(),
  departTime: v.optional(v.string()),
  destination: v.string(),
  duration: v.optional(v.string()),
  flightNumber: v.string(),
  id: v.string(),
  importKey: v.string(),
  origin: v.string(),
  segmentIndex: v.number(),
  sourceGroupIndex: v.number(),
  sourceRowNumber: v.optional(v.number()),
  sourceSheet: v.string(),
  transit: v.optional(v.string()),
});

export const flightGroupInput = v.object({
  groupIndex: v.number(),
  id: v.string(),
  name: v.string(),
  segments: v.array(flightSegmentInput),
  sourceSheet: v.string(),
  travelBatchId: v.optional(v.string()),
  travelBatchReference: v.optional(v.string()),
});

export interface CommitFlightImportArgs {
  /** The key of the changes to booked flights this person has seen (`listBookedFlightChanges`). */
  acceptedChanges?: string;
  groups: Array<{
    id?: string;
    sourceSheet: string;
    groupIndex: number;
    name: string;
    travelBatchId?: string;
    travelBatchReference?: string;
    segments: Array<{
      id?: string;
      sourceSheet?: string;
      sourceRowNumber?: number;
      sourceGroupIndex?: number;
      segmentIndex?: number;
      importKey?: string;
      dateLabel: string;
      airline: string;
      flightNumber: string;
      departTime?: string;
      origin: string;
      arriveTime?: string;
      destination: string;
      duration?: string;
      transit?: string;
    }>;
  }>;
  jobCardId: Id<"jobCards">;
}

export async function commitFlightImportForTest(
  ctx: MutationCtx,
  args: CommitFlightImportArgs,
  access: PortalAccess
) {
  const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
  if (!jobCardId) {
    throw new Error("Invalid Job Card id");
  }
  const writable = await loadWritableJob(ctx, access, jobCardId);
  if (!writable) {
    throw new Error("FORBIDDEN");
  }
  const { job, scope } = writable;
  await assertBookedChangesAccepted(ctx, writable, args.groups, args.acceptedChanges);
  const now = Date.now();
  let createdGroups = 0;
  let updatedGroups = 0;
  let createdSegments = 0;
  let updatedSegments = 0;

  for (const group of args.groups) {
    if (group.travelBatchId?.trim()) {
      assertInGroup(scope, { travelBatchId: group.travelBatchId.trim() });
    }
    // biome-ignore lint/performance/noAwaitInLoops: each group replaces one ordered itinerary atomically.
    const travelBatchId = await resolveImportTravelBatchId(ctx, jobCardId, group);
    const groupFields = { ...importedFlight(group, travelBatchId), updatedAt: now };
    const existingGroup = await ctx.db
      .query("flightGroups")
      .withIndex("by_jobCardId_importKey", (q) =>
        q.eq("jobCardId", jobCardId).eq("importKey", groupFields.importKey)
      )
      .first();
    assertInGroup(scope, { travelBatchId }, ...(existingGroup ? [existingGroup] : []));
    let flightGroupId: Id<"flightGroups">;
    if (existingGroup) {
      await ctx.db.patch("flightGroups", existingGroup._id, groupFields);
      flightGroupId = existingGroup._id;
      updatedGroups += 1;
    } else {
      flightGroupId = await ctx.db.insert("flightGroups", {
        jobCardId,
        ...groupFields,
        createdAt: now,
        createdBy: access.authUserId ?? "unknown",
      });
      createdGroups += 1;
    }
    const existingSegments = await ctx.db
      .query("flightSegments")
      .withIndex("by_flightGroupId", (q) => q.eq("flightGroupId", flightGroupId))
      .collect();
    const { gone, written } = replacedLegs(importedLegs(group), existingSegments);
    await Promise.all(gone.map(({ _id }) => ctx.db.delete("flightSegments", _id)));
    const segmentResults = await Promise.all(
      written.map(async ({ fields, saved: existingSegment }) => {
        const segmentPatch = { ...fields, flightGroupId, jobCardId, updatedAt: now };
        if (existingSegment) {
          await ctx.db.patch("flightSegments", existingSegment._id, segmentPatch);
          return "updated";
        }
        await ctx.db.insert("flightSegments", {
          ...segmentPatch,
          createdAt: now,
          createdBy: access.authUserId ?? "unknown",
        });
        return "created";
      })
    );
    createdSegments += segmentResults.filter((result) => result === "created").length;
    updatedSegments += segmentResults.filter((result) => result === "updated").length;
  }
  await createActivity(ctx, access, {
    action: "imported",
    entityId: jobCardId,
    entityType: "flightGroup",
    message: `${createdSegments + updatedSegments} flight segments imported for ${job.jobCode}`,
  });
  return {
    createdGroups,
    createdSegments,
    totalGroups: args.groups.length,
    totalSegments: args.groups.reduce((sum, group) => sum + group.segments.length, 0),
    updatedGroups,
    updatedSegments,
  };
}

export async function commitFlightImportHandler(ctx: MutationCtx, args: CommitFlightImportArgs) {
  return await commitFlightImportForTest(
    ctx,
    args,
    await requireStaff(ctx, PERMISSIONS.MANAGE_TICKETING)
  );
}

export async function listFlightItineraryHandler(
  ctx: QueryCtx,
  args: {
    jobCardId?: Id<"jobCards">;
    paginationOpts: Parameters<typeof boundedPaginationOptions>[0];
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_TICKETING);
  const page = await applyCrmCursorFilters(
    ctx.db.query("flightGroups").withIndex("by_createdAt").order("desc"),
    { equals: { jobCardId: args.jobCardId } }
  ).paginate(boundedPaginationOptions(args.paginationOpts));
  const rows = await mapInBoundedBatches(page.page, async (group) => {
    const job = await getVisibleJob(ctx, access, group.jobCardId);
    if (!job) {
      return null;
    }
    const segments = await ctx.db
      .query("flightSegments")
      .withIndex("by_flightGroupId", (q) => q.eq("flightGroupId", group._id))
      .take(64);
    const travelBatch = group.travelBatchId
      ? await ctx.db.get("travelBatches", group.travelBatchId)
      : null;
    return {
      airline: group.airline,
      arrivalDate: group.arrivalDate ?? "",
      clientName: job.clientName,
      departureDate: group.departureDate,
      id: group._id,
      importKey: group.importKey ?? "",
      jobCardId: group.jobCardId,
      jobCode: job.jobCode,
      name: group.name,
      route: group.route,
      segments: segments
        .sort((left, right) => left.segmentIndex - right.segmentIndex)
        .map((segment) => ({
          airline: segment.airline,
          arriveTime: segment.arriveTime ?? "",
          dateLabel: segment.dateLabel,
          departTime: segment.departTime ?? "",
          destination: segment.destination,
          duration: segment.duration ?? "",
          flightNumber: segment.flightNumber,
          id: segment._id,
          importKey: segment.importKey,
          origin: segment.origin,
          transit: segment.transit ?? "",
        })),
      sourceGroupIndex: group.sourceGroupIndex ?? 0,
      sourceSheet: group.sourceSheet ?? "",
      travelBatchCode: travelBatch?.batchCode ?? "",
      travelBatchId: group.travelBatchId ?? "",
      travelBatchReference: travelBatch?.batchReference ?? "",
      updatedAt: new Date(group.updatedAt).toISOString(),
    };
  });
  return { ...page, page: compactPageItems(rows) };
}
