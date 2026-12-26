import { makeFunctionReference } from "convex/server";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export const METRIC_REBUILD_KEY = "crm-stored-totals-rebuild";

const rebuildStepRef = makeFunctionReference<"mutation", { step: number }, unknown>(
  "crm/metricRebuild:rebuildStep"
);

export async function loadMetricRebuild(ctx: QueryCtx | MutationCtx) {
  return await ctx.db
    .query("dataMigrationRegistry")
    .withIndex("by_key", (q) => q.eq("key", METRIC_REBUILD_KEY))
    .unique();
}

export function isMetricRebuildRunning(rebuild: Doc<"dataMigrationRegistry"> | null) {
  return rebuild?.status === "running";
}

/**
 * True while stored rows are being deleted. A change added then would be taken from a total that is
 * already gone, so writers leave it in the queue until the counting starts.
 */
export async function isClearingStoredTotals(ctx: QueryCtx | MutationCtx) {
  const rebuild = await loadMetricRebuild(ctx);
  return isMetricRebuildRunning(rebuild) && Boolean(rebuild?.stage.startsWith("clear"));
}

/** A step runs only while its number is still the current one, so asking for it twice is harmless. */
export async function scheduleRebuildStep(ctx: MutationCtx, step: number) {
  await ctx.scheduler.runAfter(0, rebuildStepRef, { step });
}
