import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/**
 * Where a trip's passport files stand, for other parts of the CRM: one small row, never the files.
 * `doubtful` ones wait for a person; `failed` ones do too, to be tried again or typed in.
 */
export async function passportFileFacts(ctx: QueryCtx, jobCardId: Id<"jobCards">) {
  const trip = await ctx.db
    .query("tripPassportTrips")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .first();
  return {
    beingRead: trip?.counts.processing ?? 0,
    doubtful: trip?.counts.waiting ?? 0,
    failed: trip?.counts.failed ?? 0,
  };
}
