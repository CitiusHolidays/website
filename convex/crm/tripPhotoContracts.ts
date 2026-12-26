import { v } from "convex/values";

/** Whose photo it is: a destination page, or a Job Card with or without one Travel Batch. */
export const photoOwnerArgs = {
  destinationGuideId: v.optional(v.id("destinationGuides")),
  jobCardId: v.optional(v.id("jobCards")),
  travelBatchId: v.optional(v.id("travelBatches")),
};

export const focusValidator = v.object({ x: v.number(), y: v.number() });

export const photoResultValidator = v.object({
  focus: focusValidator,
  height: v.number(),
  path: v.string(),
  placeholder: v.string(),
  width: v.number(),
});
