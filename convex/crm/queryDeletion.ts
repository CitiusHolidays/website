import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import { createActivity, deleteEntityNotifications, PERMISSIONS, requireStaff } from "./lib";
import { markListSearchDirty } from "./listSearch";
import { assertMayDeleteQuery } from "./queryActions";

export async function handleQueryRemove(
  ctx: MutationCtx,
  args: {
    queryId: string;
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_QUERIES);
  const queryId = ctx.db.normalizeId("queries", args.queryId);
  if (!queryId) {
    throw new ConvexError("Invalid query id");
  }
  const current = await ctx.db.get("queries", queryId);
  if (!current) {
    throw new ConvexError("Query not found");
  }
  await assertMayDeleteQuery(ctx, access, current);

  const assignments = await ctx.db
    .query("contractingAssignments")
    .withIndex("by_queryId", (q) => q.eq("queryId", queryId))
    .collect();
  await Promise.all(
    assignments.map((assignment) => ctx.db.delete("contractingAssignments", assignment._id))
  );

  await ctx.runMutation(internal.crm.commercialFiles.markFilesDeletedForSource, {
    sourceId: String(queryId),
    sourceType: "query",
  });
  const recoverableCommercialFiles = await ctx.db
    .query("commercialFiles")
    .withIndex("by_source", (q) => q.eq("sourceType", "query").eq("sourceId", String(queryId)))
    .collect();
  const recoverableStorageIds = new Set(
    recoverableCommercialFiles.map((file) => String(file.storageId))
  );

  const { storageIds } = await ctx.runMutation(internal.crm.queryAttachments.deleteAllForQuery, {
    queryId,
  });
  await Promise.all(
    storageIds.map(async (storageId: Id<"_storage">) => {
      if (recoverableStorageIds.has(String(storageId))) {
        return;
      }
      try {
        await ctx.storage.delete(storageId);
      } catch (err) {
        console.error("Failed to delete query attachment file:", err);
      }
    })
  );

  await Promise.all([
    createActivity(ctx, access, {
      action: "deleted",
      entityId: queryId,
      entityType: "query",
      message: `${current.queryCode} deleted`,
    }),
    deleteEntityNotifications(ctx, "query", queryId),
    ctx.db.delete("queries", queryId),
  ]);
  await markListSearchDirty(ctx, "queries", String(queryId));
  await scheduleCrmMetricSync(ctx, "queries", String(queryId));
  return { id: queryId };
}
