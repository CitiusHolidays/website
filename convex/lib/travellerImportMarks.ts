import { type Infer, v } from "convex/values";

/** Where the rebuild of `crm/personalHashRebuild` stands: a table, and how far it is in it. */
export const rebuildStageValidator = v.union(
  v.literal("passports"),
  v.literal("receipts"),
  v.literal("batches"),
  v.literal("imports"),
  v.literal("guests"),
  v.literal("importedValues"),
  /** On the way back: what is kept of rows that are gone. */
  v.literal("kept")
);
export type RebuildStage = Infer<typeof rebuildStageValidator>;
export const rebuildPlaceValidator = v.object({
  cursor: v.union(v.string(), v.null()),
  stage: rebuildStageValidator,
});
export type RebuildPlace = Infer<typeof rebuildPlaceValidator>;

export const travellerImportMarkFields = {
  /** The way back runs, not the rebuild. */
  isWayBack: v.optional(v.boolean()),
  /** `forgotten`: the old values were deleted, and there is no way back any more. */
  kind: v.union(v.literal("import"), v.literal("rebuild"), v.literal("forgotten")),
  /** Where the rebuild goes on, also after its mark has ended. */
  next: v.optional(rebuildPlaceValidator),
  until: v.number(),
};

export const personalHashKeptFields = {
  rowId: v.string(),
  /** The values before and after the rebuild, encrypted (`personalHashKept.ts`). */
  sealed: v.string(),
  stage: rebuildStageValidator,
};
