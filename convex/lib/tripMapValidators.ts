import { v } from "convex/values";

export const tripMapStateValidator = v.union(
  v.literal("waiting"),
  v.literal("ready"),
  /** Its squares pass the size limit. */
  v.literal("tooLarge"),
  v.literal("gaveUp")
);

/** How a cut ended. */
export const tripMapCutResultValidator = v.union(
  v.object({
    bytes: v.number(),
    kind: v.literal("stored"),
    storageId: v.id("_storage"),
    version: v.string(),
  }),
  v.object({ kind: v.literal("tooLarge") }),
  v.object({ kind: v.literal("failed") })
);
