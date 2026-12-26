"use node";

import { createHash } from "node:crypto";
import { ConvexError, v } from "convex/values";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action } from "../_generated/server";
import { cleanupUnreferencedUpload, readStoredFileForDownload } from "./attachmentStorage";
import { recordCompletedDocumentAccess } from "./documentPreviewAudit";
import {
  canUploadExpenseProof,
  checkProofFile,
  claimedProofTypeError,
  proofFileName,
} from "./expenseProofFile";
import {
  downloadFileResultValidator,
  fileOperationSuccessValidator,
  uploadUrlResultValidator,
} from "./fileReturnContracts";
import { enforcePortalFileDownloadLimit } from "./lib/portalFileDownloadLimit";
import { PERMISSIONS } from "./lib/rolePolicy";

export const generateUploadUrl = action({
  args: {
    expenseId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
    if (!(access?.allowed && canUploadExpenseProof(access))) {
      throw new ConvexError("FORBIDDEN");
    }
    await ctx.runQuery(api.crm.expenseAttachments.verifyExpenseProofMutationAccess, {
      expenseId: args.expenseId,
    });
    return await ctx.storage.generateUploadUrl();
  },
  returns: uploadUrlResultValidator,
});

export const attachProof = action({
  args: {
    expenseId: v.string(),
    fileName: v.string(),
    fileSize: v.number(),
    mimeType: v.string(),
    storageId: v.id("_storage"),
  },
  handler: async (ctx, args) => {
    const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
    if (!(access?.allowed && canUploadExpenseProof(access))) {
      throw new ConvexError("FORBIDDEN");
    }
    const { id: expenseId } = await ctx.runQuery(
      api.crm.expenseAttachments.verifyExpenseProofMutationAccess,
      { expenseId: args.expenseId }
    );
    const cleanupRejectedUpload = async () => {
      await cleanupUnreferencedUpload(ctx, args.storageId, "rejected expense proof");
    };

    const claimError = claimedProofTypeError(args.mimeType);
    if (claimError) {
      await cleanupRejectedUpload();
      throw new ConvexError(claimError);
    }

    const blob = await ctx.storage.get(args.storageId);
    if (!blob) {
      throw new ConvexError("Uploaded file not found in storage");
    }
    const { error: fileError, mimeType } = checkProofFile(blob, args);
    if (fileError) {
      await cleanupRejectedUpload();
      throw new ConvexError(fileError);
    }
    const bytes = Buffer.from(await blob.arrayBuffer());
    const contentDigest = createHash("sha256").update(bytes).digest("hex");

    try {
      await ctx.runMutation(internal.crm.expenseAttachments.saveExpenseProof, {
        contentDigest,
        createdBy: access.authUserId || "unknown",
        expenseId,
        fileName: proofFileName(args.fileName),
        mimeType,
        storageId: args.storageId,
      });
    } catch (error) {
      await cleanupRejectedUpload();
      throw error;
    }

    return { success: true };
  },
  returns: fileOperationSuccessValidator,
});

export const getDownloadUrl = action({
  args: {
    attachmentId: v.string(),
  },
  handler: async (
    ctx,
    args
  ): Promise<{ bytes: ArrayBuffer; fileName: string; mimeType: string }> => {
    const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
    if (!(access?.allowed && access.permissions.includes(PERMISSIONS.VIEW_EXPENSES))) {
      throw new ConvexError("FORBIDDEN");
    }
    await enforcePortalFileDownloadLimit(ctx, access);

    const record = await ctx.runQuery(api.crm.expenseAttachments.getAttachmentRecord, {
      attachmentId: args.attachmentId,
    });
    if (!record?.storageId) {
      throw new ConvexError("Attachment not found");
    }

    const file = await readStoredFileForDownload(ctx, record);
    await recordCompletedDocumentAccess(ctx, {
      // SAFETY: the expense-attachment record was loaded through a validator-backed Convex query.
      expectedSourceStorageId: record.storageId as Id<"_storage">,
      operation: "download",
      sourceId: args.attachmentId,
      sourceType: "expenseAttachment",
    });
    return file;
  },
  returns: downloadFileResultValidator,
});

export const getDownloadFile = action({
  args: {
    attachmentId: v.string(),
  },
  handler: async (
    ctx,
    args
  ): Promise<{ bytes: ArrayBuffer; fileName: string; mimeType: string }> => {
    const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
    if (!(access?.allowed && access.permissions.includes(PERMISSIONS.VIEW_EXPENSES))) {
      throw new ConvexError("FORBIDDEN");
    }
    await enforcePortalFileDownloadLimit(ctx, access);

    const record = await ctx.runQuery(api.crm.expenseAttachments.getAttachmentRecord, {
      attachmentId: args.attachmentId,
    });
    if (!record?.storageId) {
      throw new ConvexError("Attachment not found");
    }

    const file = await readStoredFileForDownload(ctx, record);
    await recordCompletedDocumentAccess(ctx, {
      // SAFETY: the expense-attachment record was loaded through a validator-backed Convex query.
      expectedSourceStorageId: record.storageId as Id<"_storage">,
      operation: "download",
      sourceId: args.attachmentId,
      sourceType: "expenseAttachment",
    });
    return file;
  },
  returns: downloadFileResultValidator,
});

export const removeProof = action({
  args: {
    attachmentId: v.string(),
  },
  handler: async (ctx, args) => {
    const record = await ctx.runQuery(api.crm.expenseAttachments.getAttachmentRecord, {
      attachmentId: args.attachmentId,
    });
    if (!record) {
      throw new ConvexError("Attachment not found");
    }
    await ctx.runQuery(api.crm.expenseAttachments.verifyExpenseProofMutationAccess, {
      expenseId: record.expenseId,
    });

    await ctx.runMutation(internal.crm.expenseAttachments.deleteExpenseProof, {
      attachmentId: record.id,
    });

    return { success: true };
  },
  returns: fileOperationSuccessValidator,
});
