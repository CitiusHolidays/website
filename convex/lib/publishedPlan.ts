import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { dayPlanDayValidator, numberedDays } from "./dayPlan";

/** The published day plan, as the customer app and Citius Connect read it. */

type Ctx = QueryCtx | MutationCtx;

export const publishedPlanFields = {
  /** What changed in this version; null for the first. Missing on plans from before day plans. */
  changeNote: v.optional(v.union(v.string(), v.null())),
  content: v.string(),
  days: v.optional(v.array(dayPlanDayValidator.extend({ day: v.number() }))),
  /** "group": the plan of one Travel Batch. */
  scope: v.optional(v.union(v.literal("trip"), v.literal("group"))),
  title: v.string(),
  updatedAt: v.number(),
  version: v.number(),
};

/** The newest version ever published, also when its Travel Batch has gone back to the trip's plan. */
export async function newestPlanVersion(
  ctx: Ctx,
  jobCardId: Id<"jobCards">,
  travelBatchId?: Id<"travelBatches">
) {
  return await ctx.db
    .query("itineraries")
    .withIndex("by_jobCardId_and_travelBatchId_and_frozen_and_version", (q) =>
      q.eq("jobCardId", jobCardId).eq("travelBatchId", travelBatchId).eq("frozen", true)
    )
    .order("desc")
    .first();
}

/** Nothing once the Travel Batch has gone back to the trip's plan. */
export function planInUse(newest: Doc<"itineraries"> | null) {
  return newest?.withdrawnAt ? null : newest;
}

/** The published plan of the trip, or the one a Travel Batch has of its own. */
export async function latestPublishedPlan(
  ctx: Ctx,
  jobCardId: Id<"jobCards">,
  travelBatchId?: Id<"travelBatches">
) {
  return planInUse(await newestPlanVersion(ctx, jobCardId, travelBatchId));
}

/** A traveller's plan: their own Travel Batch's when it has one, otherwise the trip's. */
export async function planForGroup(
  ctx: Ctx,
  jobCardId: Id<"jobCards">,
  travelBatchId: Id<"travelBatches"> | undefined
) {
  const own = travelBatchId ? await latestPublishedPlan(ctx, jobCardId, travelBatchId) : null;
  return own ?? (await latestPublishedPlan(ctx, jobCardId));
}

export function publicPlan(row: Doc<"itineraries">) {
  const plan = {
    content: row.content ?? "",
    title: row.title,
    updatedAt: row.updatedAt,
    version: row.version,
  };
  return row.days
    ? {
        ...plan,
        changeNote: row.changeNote ?? null,
        days: numberedDays(row.days),
        scope: row.travelBatchId ? ("group" as const) : ("trip" as const),
      }
    : plan;
}
