import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { requireExpenseProofUploader } from "./crm/expenseScope";
import { requireOwnPartUpload, storePart } from "./lib/partUploads";

/** 2 MiB of parts at a time, well inside one transaction. */
const PURGE_BATCH_SIZE = 64;

/** One part from `POST /upload-part`. Who may add it is asked again for every part. */
export const receive = internalMutation({
  args: { bytes: v.bytes(), partIndex: v.number(), uploadId: v.string() },
  handler: async (ctx, { bytes, partIndex, uploadId }) => {
    const upload = await requireOwnPartUpload(ctx, uploadId);
    if (upload.status === "finished") {
      // A late repeat of a part that is already in the saved file.
      return null;
    }
    await requireExpenseProofUploader(ctx, upload.purpose.expenseId);
    await storePart(ctx, upload, { bytes, partIndex });
    return null;
  },
  returns: v.null(),
});

/** Deletes an upload's parts, then its row once it has expired. */
export const purge = internalMutation({
  args: { uploadId: v.id("partUploads") },
  handler: async (ctx, { uploadId }) => {
    const parts = await ctx.db
      .query("partUploadParts")
      .withIndex("by_uploadId_and_partIndex", (q) => q.eq("uploadId", uploadId))
      .take(PURGE_BATCH_SIZE);
    await Promise.all(parts.map((part) => ctx.db.delete("partUploadParts", part._id)));
    if (parts.length === PURGE_BATCH_SIZE) {
      await ctx.scheduler.runAfter(0, internal.partUploads.purge, { uploadId });
      return null;
    }
    const upload = await ctx.db.get("partUploads", uploadId);
    if (upload && upload.expiresAt <= Date.now()) {
      await ctx.db.delete("partUploads", uploadId);
    }
    return null;
  },
  returns: v.null(),
});
