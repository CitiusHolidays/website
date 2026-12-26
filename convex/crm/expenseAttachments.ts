import { ConvexError, type ObjectType, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx, mutation, query } from "../_generated/server";
import {
  discardArrivedPartUploads,
  joinParts,
  markPartUploadFinished,
  openPartUpload,
  requireOwnPartUpload,
} from "../lib/partUploads";
import {
  finishedPartUploadValidator,
  startedPartUploadValidator,
} from "../lib/partUploadValidators";
import { propertiesWhen } from "../lib/runtimeValues";
import {
  invalidateDocumentPreviewSource,
  scheduleDocumentPreviewPreparation,
} from "./documentPreviewLifecycle";
import { isUnsentExpenseDraft } from "./expenseLifecycle";
import {
  invalidatePendingExpenseApprovals,
  proofChangeResetPatch,
} from "./expenseMaterialIntegrity";
import {
  checkProofFile,
  claimedProofSizeError,
  claimedProofTypeError,
  proofFileName,
} from "./expenseProofFile";
import {
  requireExpenseProofUploader,
  requireMutableExpenseProof,
  requireVisibleExpense,
} from "./expenseScope";
import { normalizeMimeType } from "./fileValidation";
import { scheduleFinanceMetricSync } from "./financeMetricSync";
import {
  expenseAttachmentRecordResultValidator,
  expenseIdResultValidator,
} from "./miscReturnContracts";

export const verifyExpenseAccess = query({
  args: {
    expenseId: v.string(),
  },
  handler: async (ctx, args) => {
    const expenseId = ctx.db.normalizeId("expenseEntries", args.expenseId);
    if (!expenseId) {
      throw new ConvexError("Invalid expense id");
    }
    await requireVisibleExpense(ctx, expenseId);
    return { id: expenseId };
  },
  returns: expenseIdResultValidator,
});

export const verifyExpenseProofMutationAccess = query({
  args: {
    expenseId: v.string(),
  },
  handler: async (ctx, args) => {
    const expenseId = ctx.db.normalizeId("expenseEntries", args.expenseId);
    if (!expenseId) {
      throw new ConvexError("Invalid expense id");
    }
    await requireMutableExpenseProof(ctx, expenseId);
    return { id: expenseId };
  },
  returns: expenseIdResultValidator,
});

export const getAttachmentRecord = query({
  args: {
    attachmentId: v.string(),
  },
  handler: async (ctx, args) => {
    const attachmentId = ctx.db.normalizeId("attachments", args.attachmentId);
    if (!attachmentId) {
      return null;
    }
    const row = await ctx.db.get("attachments", attachmentId);
    if (row?.entityType !== "expense") {
      return null;
    }
    const expenseId = ctx.db.normalizeId("expenseEntries", row.entityId);
    if (!expenseId) {
      return null;
    }
    await requireVisibleExpense(ctx, expenseId);
    return {
      expenseId,
      fileName: row.fileName,
      id: row._id,
      mimeType: row.mimeType ?? "application/octet-stream",
      storageId: row.storageId ?? "",
    };
  },
  returns: expenseAttachmentRecordResultValidator,
});

const expenseProofArgs = {
  contentDigest: v.string(),
  createdBy: v.string(),
  expenseId: v.id("expenseEntries"),
  fileName: v.string(),
  mimeType: v.string(),
  storageId: v.id("_storage"),
};

/** Makes a checked, stored file the expense's receipt, in place of the one it had. */
async function saveProof(ctx: MutationCtx, args: ObjectType<typeof expenseProofArgs>) {
  const { access, expense } = await requireMutableExpenseProof(ctx, args.expenseId);
  let previousStorageId: Id<"_storage"> | null = null;
  if (expense.proofAttachmentId) {
    // SAFETY: proofAttachmentId is a legacy string field populated only from attachments IDs.
    const previous = await ctx.db.get(
      "attachments",
      expense.proofAttachmentId as Id<"attachments">
    );
    // SAFETY: attachment storageId values are written exclusively from Convex _storage IDs.
    previousStorageId = (previous?.storageId as Id<"_storage"> | undefined) ?? null;
    if (previous) {
      await invalidateDocumentPreviewSource(ctx, "expenseAttachment", String(previous._id));
      await ctx.db.delete("attachments", previous._id);
    }
  }
  const attachmentId = await ctx.db.insert("attachments", {
    contentDigest: args.contentDigest,
    createdAt: Date.now(),
    createdBy: access.authUserId ?? args.createdBy,
    entityId: args.expenseId,
    entityType: "expense",
    fileName: args.fileName,
    mimeType: args.mimeType,
    storageId: args.storageId,
  });
  await scheduleDocumentPreviewPreparation(ctx, "expenseAttachment", String(attachmentId));
  const now = Date.now();
  const resetsReview =
    (expense.proofDigest ?? "") !== args.contentDigest &&
    !(await isUnsentExpenseDraft(ctx, expense));
  if (resetsReview) {
    await invalidatePendingExpenseApprovals(ctx, args.expenseId, now);
  }
  await ctx.db.patch("expenseEntries", args.expenseId, {
    ...propertiesWhen(resetsReview, () => proofChangeResetPatch(expense, args.contentDigest, now)),
    proofAttachmentId: attachmentId,
    proofDigest: args.contentDigest,
    updatedAt: now,
  });
  await scheduleFinanceMetricSync(ctx, "expenseEntries", args.expenseId);
  if (previousStorageId) {
    await ctx.scheduler.runAfter(0, internal.crm.storageReferences.deleteIfUnreferenced, {
      storageId: previousStorageId,
    });
  }
  return { attachmentId, previousStorageId };
}

export const saveExpenseProof = internalMutation({
  args: expenseProofArgs,
  handler: saveProof,
  returns: v.object({
    attachmentId: v.id("attachments"),
    previousStorageId: v.union(v.id("_storage"), v.null()),
  }),
});

/** What sending this file would do to the receipt the expense already has, or null: nothing. */
function currentReceiptState(
  expense: Doc<"expenseEntries">,
  file: { replaces?: Id<"attachments">; sha256: string }
) {
  const attachmentId = expense.proofAttachmentId;
  if (!attachmentId) {
    return null;
  }
  if (expense.proofDigest === file.sha256) {
    return { state: "finished" as const };
  }
  return attachmentId === file.replaces ? null : { attachmentId, state: "hasReceipt" as const };
}

/**
 * Starts sending a receipt in parts (`POST /upload-part`), or picks up where it stopped: the same
 * person, expense and file always get the same upload. `generateUploadUrl` stays for a good line.
 */
export const startProofUpload = mutation({
  args: {
    expenseId: v.string(),
    fileName: v.string(),
    fileSize: v.number(),
    mimeType: v.string(),
    /** The receipt the person agreed to replace, from an earlier `hasReceipt`. */
    replaces: v.optional(v.id("attachments")),
    sha256: v.string(),
  },
  handler: async (ctx, { expenseId: rawExpenseId, ...claim }) => {
    const expenseId = ctx.db.normalizeId("expenseEntries", rawExpenseId);
    if (!expenseId) {
      throw new ConvexError("Invalid expense id");
    }
    const { expense } = await requireExpenseProofUploader(ctx, expenseId);
    const claimError =
      claimedProofTypeError(claim.mimeType) ?? claimedProofSizeError(claim.fileSize);
    if (claimError) {
      throw new ConvexError(claimError);
    }
    const file = { ...claim, mimeType: normalizeMimeType(claim.mimeType) };
    const receipt = currentReceiptState(expense, file);
    if (receipt?.state === "finished") {
      await discardArrivedPartUploads(ctx, expenseId, file.sha256);
    }
    return receipt ?? (await openPartUpload(ctx, { expenseId, kind: "expenseProof" }, file));
  },
  returns: startedPartUploadValidator,
});

/** Joins, checks and attaches the receipt in one transaction. Safe to send again. */
export const finishProofUpload = mutation({
  args: { uploadId: v.string() },
  handler: async (ctx, args) => {
    const upload = await requireOwnPartUpload(ctx, args.uploadId);
    if (upload.status === "finished") {
      return { state: "finished" as const };
    }
    const { expenseId } = upload.purpose;
    const { access, expense } = await requireExpenseProofUploader(ctx, expenseId);
    const receipt = currentReceiptState(expense, upload);
    if (receipt) {
      if (receipt.state === "finished") {
        await markPartUploadFinished(ctx, upload);
      }
      return receipt;
    }
    const joined = await joinParts(ctx, upload);
    if (joined.state !== "whole") {
      return joined;
    }
    const { error, mimeType } = checkProofFile(joined.file, upload);
    if (error) {
      throw new ConvexError(error);
    }
    await saveProof(ctx, {
      contentDigest: upload.sha256,
      createdBy: access.authUserId ?? upload.ownerAuthUserId,
      expenseId,
      fileName: proofFileName(upload.fileName),
      mimeType,
      storageId: await ctx.storage.store(joined.file),
    });
    await markPartUploadFinished(ctx, upload);
    return { state: "finished" as const };
  },
  returns: finishedPartUploadValidator,
});

export const deleteExpenseProof = internalMutation({
  args: {
    attachmentId: v.id("attachments"),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get("attachments", args.attachmentId);
    if (row?.entityType !== "expense") {
      return { storageId: null };
    }
    const expenseId = ctx.db.normalizeId("expenseEntries", row.entityId);
    if (expenseId) {
      const { expense } = await requireMutableExpenseProof(ctx, expenseId);
      if (expense?.proofAttachmentId === args.attachmentId) {
        const now = Date.now();
        const resetsReview =
          Boolean(expense.proofDigest || row.storageId) &&
          !(await isUnsentExpenseDraft(ctx, expense));
        if (resetsReview) {
          await invalidatePendingExpenseApprovals(ctx, expenseId, now);
        }
        await ctx.db.patch("expenseEntries", expenseId, {
          ...propertiesWhen(resetsReview, () => proofChangeResetPatch(expense, "", now)),
          proofAttachmentId: undefined,
          proofDigest: "",
          updatedAt: now,
        });
        await scheduleFinanceMetricSync(ctx, "expenseEntries", expenseId);
      }
    }
    await invalidateDocumentPreviewSource(ctx, "expenseAttachment", String(row._id));
    await ctx.db.delete("attachments", args.attachmentId);
    if (row.storageId) {
      // SAFETY: attachment storageId values are written exclusively from Convex _storage IDs.
      await ctx.scheduler.runAfter(0, internal.crm.storageReferences.deleteIfUnreferenced, {
        storageId: row.storageId as Id<"_storage">,
      });
    }
    return { storageId: row.storageId ?? null };
  },
  returns: v.object({ storageId: v.union(v.string(), v.null()) }),
});
