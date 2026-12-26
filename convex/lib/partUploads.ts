import { ConvexError, type Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { canonicalAuthUserId } from "./authIdentity";
import type { partUploadPurposeValidator } from "./partUploadValidators";

/**
 * Uploads in parts, for lines too slow to send a whole file within Convex's two minutes. The phone
 * sends the parts in any order and as often as it likes; the feature that opened the upload joins
 * and saves the file in one transaction.
 */

/** At two minutes a part, this still arrives at about 2 kbit/s. */
export const UPLOAD_PART_BYTES = 32 * 1024;
/** The most a part request may carry. Above the part size, so changing that spares open uploads. */
export const MAX_PART_BODY_BYTES = 64 * 1024;
/**
 * Half of what one transaction may read and write (16 MiB each), as joining a file reads and
 * writes it whole. A larger file still has the ordinary upload.
 */
export const MAX_PART_UPLOAD_BYTES = 8 * 1024 * 1024;
/** Counted from the start, so parts arriving together never write the same row. */
export const PART_UPLOAD_TTL_MS = 3 * 24 * 60 * 60 * 1000;
export const MAX_OPEN_PART_UPLOADS = 20;
export const MAX_OPEN_PART_UPLOAD_BYTES = 5 * MAX_PART_UPLOAD_BYTES;

export const PART_UPLOAD_ERRORS = {
  conflict: "UPLOAD_PART_CONFLICT",
  invalid: "UPLOAD_PART_INVALID",
  limit: "UPLOAD_LIMIT_REACHED",
  notFound: "UPLOAD_NOT_FOUND",
  tooLarge: "UPLOAD_TOO_LARGE_FOR_PARTS",
  unauthorized: "UNAUTHORIZED",
} as const;

/** Names are free text and stand outside the byte limit, so their length is bounded here. */
const MAX_FILE_NAME_CHARACTERS = 255;
const KEPT_NAME_ENDING = 55;

const SHA256_HEX = /^[0-9a-f]{64}$/;

type Purpose = Infer<typeof partUploadPurposeValidator>;

interface PartUploadFile {
  fileName: string;
  fileSize: number;
  mimeType: string;
  /** The receipt the person agreed to replace. */
  replaces?: Id<"attachments">;
  sha256: string;
}

/** Shortened in the middle, by whole characters, so that its ending still says what it is. */
function keptFileName(fileName: string) {
  const characters = Array.from(fileName);
  return characters.length <= MAX_FILE_NAME_CHARACTERS
    ? fileName
    : [
        ...characters.slice(0, MAX_FILE_NAME_CHARACTERS - KEPT_NAME_ENDING),
        ...characters.slice(-KEPT_NAME_ENDING),
      ].join("");
}

async function requireOwner(ctx: MutationCtx) {
  const identity = await ctx.auth.getUserIdentity();
  const authUserId = identity && canonicalAuthUserId(identity);
  if (!authUserId) {
    throw new ConvexError(PART_UPLOAD_ERRORS.unauthorized);
  }
  return authUserId;
}

function partLength(upload: Pick<Doc<"partUploads">, "fileSize" | "partBytes">, index: number) {
  return Math.min(upload.partBytes, upload.fileSize - index * upload.partBytes);
}

/** In part order. */
async function storedParts(ctx: MutationCtx, upload: Doc<"partUploads">) {
  const parts = await ctx.db
    .query("partUploadParts")
    .withIndex("by_uploadId_and_partIndex", (q) => q.eq("uploadId", upload._id))
    .collect();
  const stored = new Set(parts.map((part) => part.partIndex));
  const partCount = Math.ceil(upload.fileSize / upload.partBytes);
  const missingParts = Array.from({ length: partCount }, (_, index) => index).filter(
    (index) => !stored.has(index)
  );
  return { missingParts, parts };
}

function samePurpose(left: Purpose, right: Purpose) {
  return left.kind === right.kind && left.expenseId === right.expenseId;
}

/** Opens an upload, or gives back the caller's open upload of the same file for the same purpose. */
export async function openPartUpload(ctx: MutationCtx, purpose: Purpose, file: PartUploadFile) {
  if (!SHA256_HEX.test(file.sha256)) {
    throw new ConvexError(PART_UPLOAD_ERRORS.invalid);
  }
  if (file.fileSize > MAX_PART_UPLOAD_BYTES) {
    throw new ConvexError(PART_UPLOAD_ERRORS.tooLarge);
  }
  const ownerAuthUserId = await requireOwner(ctx);
  const now = Date.now();
  const open = await ctx.db
    .query("partUploads")
    .withIndex("by_ownerAuthUserId_and_status_and_expiresAt", (q) =>
      q.eq("ownerAuthUserId", ownerAuthUserId).eq("status", "open").gt("expiresAt", now)
    )
    .take(MAX_OPEN_PART_UPLOADS);
  const existing = open.find(
    (upload) =>
      samePurpose(upload.purpose, purpose) &&
      upload.sha256 === file.sha256 &&
      upload.fileSize === file.fileSize &&
      upload.mimeType === file.mimeType
  );
  if (existing) {
    if (existing.replaces !== file.replaces) {
      await ctx.db.patch("partUploads", existing._id, { replaces: file.replaces });
    }
    const { missingParts } = await storedParts(ctx, existing);
    return {
      expiresAt: existing.expiresAt,
      missingParts,
      partBytes: existing.partBytes,
      state: "open" as const,
      uploadId: existing._id,
    };
  }
  const openBytes = open.reduce((total, upload) => total + upload.fileSize, 0);
  if (
    open.length >= MAX_OPEN_PART_UPLOADS ||
    openBytes + file.fileSize > MAX_OPEN_PART_UPLOAD_BYTES
  ) {
    throw new ConvexError(PART_UPLOAD_ERRORS.limit);
  }
  const expiresAt = now + PART_UPLOAD_TTL_MS;
  const uploadId = await ctx.db.insert("partUploads", {
    ...file,
    expiresAt,
    fileName: keptFileName(file.fileName),
    ownerAuthUserId,
    partBytes: UPLOAD_PART_BYTES,
    purpose,
    status: "open",
  });
  await ctx.scheduler.runAt(expiresAt, internal.partUploads.purge, { uploadId });
  return {
    expiresAt,
    missingParts: Array.from(
      { length: Math.ceil(file.fileSize / UPLOAD_PART_BYTES) },
      (_, index) => index
    ),
    partBytes: UPLOAD_PART_BYTES,
    state: "open" as const,
    uploadId,
  };
}

/** The caller's own upload. Someone else's reads the same as one that never existed. */
export async function requireOwnPartUpload(ctx: MutationCtx, rawUploadId: string) {
  const ownerAuthUserId = await requireOwner(ctx);
  const uploadId = ctx.db.normalizeId("partUploads", rawUploadId);
  const upload = uploadId && (await ctx.db.get("partUploads", uploadId));
  if (!upload || upload.ownerAuthUserId !== ownerAuthUserId || upload.expiresAt <= Date.now()) {
    throw new ConvexError(PART_UPLOAD_ERRORS.notFound);
  }
  return upload;
}

function sameBytes(left: ArrayBuffer, right: ArrayBuffer) {
  const [a, b] = [new Uint8Array(left), new Uint8Array(right)];
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

/** Keeps one part. The same part again changes nothing; other bytes for it are refused. */
export async function storePart(
  ctx: MutationCtx,
  upload: Doc<"partUploads">,
  part: { bytes: ArrayBuffer; partIndex: number }
) {
  const { bytes, partIndex } = part;
  if (
    !Number.isSafeInteger(partIndex) ||
    partIndex < 0 ||
    partIndex * upload.partBytes >= upload.fileSize ||
    bytes.byteLength !== partLength(upload, partIndex)
  ) {
    throw new ConvexError(PART_UPLOAD_ERRORS.invalid);
  }
  const existing = await ctx.db
    .query("partUploadParts")
    .withIndex("by_uploadId_and_partIndex", (q) =>
      q.eq("uploadId", upload._id).eq("partIndex", partIndex)
    )
    .unique();
  if (!existing) {
    await ctx.db.insert("partUploadParts", { bytes, partIndex, uploadId: upload._id });
  } else if (!sameBytes(existing.bytes, bytes)) {
    throw new ConvexError(PART_UPLOAD_ERRORS.conflict);
  }
}

async function sha256Hex(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The whole file, once every part is here. A file whose hash is not the one announced is deleted:
 * no resend could repair it, so the phone starts a new upload.
 */
export async function joinParts(ctx: MutationCtx, upload: Doc<"partUploads">) {
  const { missingParts, parts } = await storedParts(ctx, upload);
  if (missingParts.length > 0) {
    return { missingParts, state: "incomplete" as const };
  }
  const file = new Blob(
    parts.map((part) => part.bytes),
    { type: upload.mimeType }
  );
  if ((await sha256Hex(await file.arrayBuffer())) !== upload.sha256) {
    await discardPartUpload(ctx, upload);
    return { state: "damaged" as const };
  }
  return { file, state: "whole" as const };
}

/** Called in the transaction that saves the file. The row stays until it expires, for a retry. */
export async function markPartUploadFinished(ctx: MutationCtx, upload: Doc<"partUploads">) {
  await ctx.db.patch("partUploads", upload._id, { status: "finished" });
  await ctx.scheduler.runAfter(0, internal.partUploads.purge, { uploadId: upload._id });
}

/** Without its row nobody can add to or finish the upload; its parts follow at once, in batches. */
export async function discardPartUpload(ctx: MutationCtx, upload: Doc<"partUploads">) {
  await ctx.db.delete("partUploads", upload._id);
  await ctx.scheduler.runAfter(0, internal.partUploads.purge, { uploadId: upload._id });
}

function expensePartUploads(ctx: MutationCtx, expenseId: Id<"expenseEntries">) {
  return ctx.db
    .query("partUploads")
    .withIndex("by_purpose_expenseId", (q) => q.eq("purpose.expenseId", expenseId))
    .collect();
}

/** With the expense gone, everyone's uploads for it go too. */
export async function discardExpensePartUploads(ctx: MutationCtx, expenseId: Id<"expenseEntries">) {
  const uploads = await expensePartUploads(ctx, expenseId);
  await Promise.all(uploads.map((upload) => discardPartUpload(ctx, upload)));
}

/** The caller's file is already the receipt, so what they were still sending of it can go. */
export async function discardArrivedPartUploads(
  ctx: MutationCtx,
  expenseId: Id<"expenseEntries">,
  sha256: string
) {
  const [ownerAuthUserId, uploads] = await Promise.all([
    requireOwner(ctx),
    expensePartUploads(ctx, expenseId),
  ]);
  const arrived = uploads.filter(
    (upload) =>
      upload.status === "open" &&
      upload.ownerAuthUserId === ownerAuthUserId &&
      upload.sha256 === sha256
  );
  await Promise.all(arrived.map((upload) => discardPartUpload(ctx, upload)));
}
