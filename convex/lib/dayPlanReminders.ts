import { makeFunctionReference } from "convex/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

export const dayPlanAnnouncement = makeFunctionReference<
  "mutation",
  { after?: number; planId: Id<"itineraries"> },
  null
>("customerTripReminders:announcePlan");

/**
 * Tells the Travel Account's reminders that the trip's own plan is published. A Travel Batch's plan
 * is not in the Account, so nobody is told of one.
 */
export async function announceDayPlan(
  ctx: MutationCtx,
  job: Pick<Doc<"jobCards">, "queryId">,
  planId: Id<"itineraries">
) {
  if (job.queryId) {
    await ctx.scheduler.runAfter(0, dayPlanAnnouncement, { planId });
  }
}
