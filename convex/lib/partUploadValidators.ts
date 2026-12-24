import { v } from "convex/values";

/**
 * What an upload in parts is for, and so who may add to it. A closed list: parts wait unencrypted
 * in the database, so a passport scan must never become one of these.
 */
export const partUploadPurposeValidator = v.object({
  expenseId: v.id("expenseEntries"),
  kind: v.literal("expenseProof"),
});

export const partUploadStatusValidator = v.union(v.literal("open"), v.literal("finished"));

/** The expense has another receipt, which the person must agree to replace first. */
const hasReceiptValidator = v.object({
  attachmentId: v.id("attachments"),
  state: v.literal("hasReceipt"),
});

export const startedPartUploadValidator = v.union(
  v.object({
    expiresAt: v.number(),
    missingParts: v.array(v.number()),
    partBytes: v.number(),
    state: v.literal("open"),
    uploadId: v.id("partUploads"),
  }),
  v.object({ state: v.literal("finished") }),
  hasReceiptValidator
);

export const finishedPartUploadValidator = v.union(
  v.object({ missingParts: v.array(v.number()), state: v.literal("incomplete") }),
  v.object({ state: v.literal("damaged") }),
  v.object({ state: v.literal("finished") }),
  hasReceiptValidator
);
