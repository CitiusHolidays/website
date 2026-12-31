import { type Infer, v } from "convex/values";

/** Where the rebuild of `crm/personalHashRebuild` stands: a table, and how far it is in it. */
export const rebuildStageValidator = v.union(
  v.literal("passports"),
  v.literal("receipts"),
  v.literal("batches"),
  v.literal("imports"),
  v.literal("guests"),
  v.literal("importedValues")
);
export type RebuildStage = Infer<typeof rebuildStageValidator>;
export const rebuildPlaceValidator = v.object({
  cursor: v.union(v.string(), v.null()),
  stage: rebuildStageValidator,
});
export type RebuildPlace = Infer<typeof rebuildPlaceValidator>;

export const travellerImportMarkFields = {
  kind: v.union(v.literal("import"), v.literal("rebuild")),
  /** Where the rebuild goes on, also after its mark has ended. */
  next: v.optional(rebuildPlaceValidator),
  until: v.number(),
};
