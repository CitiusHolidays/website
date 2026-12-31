import { ConvexError, v } from "convex/values";
import { getSite } from "../../src/lib/sacredBharat/catalogue";
import { internal } from "../_generated/api";
import { mutation, query } from "../_generated/server";
import { createActivity } from "./lib";
import { patchWithE2eOwnership } from "./lib/e2eOwnership";
import { requireWholeTrip } from "./tourManagerGroupScope";

/** Sacred places passport: which of its places a trip visits. Its travellers get them lit after it. */

const same = (one: readonly string[], other: readonly string[]) =>
  one.length === other.length && one.every((id, index) => id === other[index]);

export const forTrip = query({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    const { job } = await requireWholeTrip(ctx, args.jobCardId);
    return { hasEndDate: Boolean(job.travelEndDate), siteIds: job.sacredSiteIds ?? [] };
  },
  returns: v.object({ hasEndDate: v.boolean(), siteIds: v.array(v.string()) }),
});

/** Saves the whole list. `seen` is the list as the page showed it: nobody's change is overwritten. */
export const setForTrip = mutation({
  args: { jobCardId: v.string(), seen: v.array(v.string()), siteIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const { access, job } = await requireWholeTrip(ctx, args.jobCardId);
    const before = job.sacredSiteIds ?? [];
    if (!same(args.seen, before)) {
      throw new ConvexError("Someone else changed the sacred places. Nothing was saved.");
    }
    const siteIds = [...new Set(args.siteIds)];
    const names = siteIds.map((id) => getSite(id)?.name);
    if (names.includes(undefined)) {
      throw new ConvexError("One of these places is not in the passport. Nothing was saved.");
    }
    if (same(siteIds, before)) {
      return null;
    }
    await patchWithE2eOwnership(ctx, "jobCards", job._id, {
      sacredSiteIds: siteIds.length > 0 ? siteIds : undefined,
      updatedAt: Date.now(),
    });
    await createActivity(ctx, access, {
      action: "updated",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode} sacred places set to ${names.join(", ") || "none"}`,
    });
    await ctx.scheduler.runAfter(0, internal.sacredBharatTripStamps.syncJobCardStamps, {
      jobCardId: job._id,
    });
    return null;
  },
  returns: v.null(),
});
