"use node";

import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { ConvexError, v } from "convex/values";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { action, internalAction } from "../_generated/server";
import {
  decryptBuffer,
  decryptPassportDetails,
  EncryptionConfigurationError,
  encryptBuffer,
  encryptPassportFields,
  hash,
  mergePassportPayloads,
} from "../lib/encryption";
import { hasOwnKey, propertiesWhen } from "../lib/runtimeValues";
import { cleanupUnreferencedUpload } from "./attachmentStorage";
import { recordCompletedDocumentAccess } from "./documentPreviewAudit";
import {
  downloadFileResultValidator,
  fileOperationSuccessValidator,
  uploadUrlResultValidator,
} from "./fileReturnContracts";
import { knownPassportFields } from "./lib/passportFields";
import { enforcePortalFileDownloadLimit } from "./lib/portalFileDownloadLimit";
import { PERMISSIONS } from "./lib/rolePolicy";
import { passportDocumentResultValidator } from "./operationsReturnContracts";
import { normalizePassportExpiryDate } from "./passportExpiry";

const MAX_PASSPORT_FILE_BYTES = 15 * 1024 * 1024;
const ALLOWED_PASSPORT_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

function isAllowedPassportMimeType(mimeType: string) {
  return ALLOWED_PASSPORT_MIME_TYPES.has(mimeType.trim().toLowerCase());
}

function inferPassportMimeType(fileName: string, mimeType: string) {
  const normalized = mimeType.trim().toLowerCase();
  if (normalized) {
    return normalized;
  }
  const extension = fileName.split(".").pop()?.toLowerCase() ?? "";
  const byExtension = {
    jpeg: "image/jpeg",
    jpg: "image/jpeg",
    pdf: "application/pdf",
    png: "image/png",
    webp: "image/webp",
  } satisfies Record<string, string>;
  return hasOwnKey(byExtension, extension) ? byExtension[extension] : "";
}

function encryptPassportPayload(buffer: Buffer) {
  try {
    return encryptBuffer(buffer);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Encryption failed";
    if (message.includes("ENCRYPTION_KEY")) {
      const configurationError = new ConvexError(
        "Encryption is not configured. Ask an admin to set ENCRYPTION_KEY in the Convex deployment."
      );
      Object.defineProperty(configurationError, "cause", { value: error });
      throw configurationError;
    }
    const encryptionError = new ConvexError(`Failed to encrypt passport scan: ${message}`);
    Object.defineProperty(encryptionError, "cause", { value: error });
    throw encryptionError;
  }
}

function passportUploadValidationError(
  fileBlob: Blob,
  args: { fileSize?: number; mimeType: string; fileName: string }
) {
  const resolvedMimeType = inferPassportMimeType(args.fileName, args.mimeType);
  if (!isAllowedPassportMimeType(resolvedMimeType)) {
    return {
      message: "Passport scans must be PDF, JPEG, PNG, or WebP files.",
      resolvedMimeType,
    };
  }
  const actualSize = fileBlob.size ?? args.fileSize ?? 0;
  if (actualSize < 1 || actualSize > MAX_PASSPORT_FILE_BYTES) {
    return {
      message: "Passport scans must be between 1 byte and 15 MB.",
      resolvedMimeType,
    };
  }
  return { message: null, resolvedMimeType };
}

/** The details typed beside an upload, whichever of them were typed; blanks stay unknown. */
function typedPassportDetails(args: {
  dateOfBirth?: string;
  expiryDate?: string;
  nationality?: string;
  number?: string;
}) {
  const fields = knownPassportFields({
    dateOfBirth: args.dateOfBirth,
    expiryDate: args.expiryDate,
    nationality: args.nationality,
    number: args.number,
  });
  return {
    encryptedPayload: encryptPassportFields(fields),
    expiryDate: normalizePassportExpiryDate(fields.expiryDate),
    lastFour: fields.number?.slice(-4),
    // The same hash as the spreadsheet import, so the same number is found either way.
    passportNumberHash: fields.number ? hash(fields.number.toUpperCase()) : undefined,
  };
}

const savePassportMetadataRef = internal.crm.passport.savePassportMetadata;
type UploadedPassport = FunctionReturnType<typeof savePassportMetadataRef>;

/** A merge is asked for again only when someone changes the same passport in between. */
const PASSPORT_MERGE_ATTEMPTS = 4;

/**
 * Stores an upload, merging the typed details with the stored ones whenever the transaction finds
 * that staff typed only some of them. Returns the scan it took the place of.
 */
async function saveUploadedPassport(
  ctx: ActionCtx,
  upload: Omit<FunctionArgs<typeof savePassportMetadataRef>, "mergedPayload">
): Promise<Id<"_storage"> | null> {
  let mergedPayload: string | undefined;
  for (let attempt = 0; attempt < PASSPORT_MERGE_ATTEMPTS; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each attempt merges what the last one found.
    const result: UploadedPassport = await ctx.runMutation(savePassportMetadataRef, {
      ...upload,
      ...propertiesWhen(mergedPayload, () => ({ mergedPayload })),
    });
    if (result.mergeWith === undefined) {
      return result.displacedStorageId;
    }
    mergedPayload = mergePassportPayloads(result.mergeWith, upload.encryptedPayload);
  }
  throw new ConvexError("This passport changed while the scan was saved. Upload it again.");
}

export const generateUploadUrl = action({
  args: {
    travellerId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
    if (!(access?.allowed && access.permissions.includes(PERMISSIONS.MANAGE_VISA))) {
      throw new ConvexError("FORBIDDEN");
    }

    await ctx.runQuery(api.crm.passport.getPassportMetadata, {
      travellerId: args.travellerId,
    });

    return await ctx.storage.generateUploadUrl();
  },
  returns: uploadUrlResultValidator,
});

export const encryptAndStorePassport = action({
  args: {
    dateOfBirth: v.optional(v.string()),
    expiryDate: v.optional(v.string()),
    fileName: v.string(),
    fileSize: v.optional(v.number()),
    mimeType: v.string(),
    nationality: v.optional(v.string()),
    number: v.optional(v.string()),
    tempStorageId: v.id("_storage"),
    travellerId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
    if (!(access?.allowed && access.permissions.includes(PERMISSIONS.MANAGE_VISA))) {
      throw new ConvexError("FORBIDDEN");
    }

    await ctx.runQuery(api.crm.passport.getPassportMetadata, {
      travellerId: args.travellerId,
    });

    const fileBlob = await ctx.storage.get(args.tempStorageId);
    if (!fileBlob) {
      throw new ConvexError("Uploaded passport file not found");
    }

    // The unencrypted upload must not outlive this action. deleteIfUnreferenced schedules its own
    // retries when the storage delete fails, and never deletes a blob a record references (so a
    // tempStorageId naming another record's file cannot remove it). A failure is logged without
    // replacing the validation or processing error.
    const cleanupTempUpload = () =>
      cleanupUnreferencedUpload(ctx, args.tempStorageId, "temporary passport upload");

    const validation = passportUploadValidationError(fileBlob, args);
    if (validation.message) {
      await cleanupTempUpload();
      throw new ConvexError(validation.message);
    }
    const { resolvedMimeType } = validation;

    let encryptedStorageId: Id<"_storage"> | null = null;
    let committed = false;
    let displacedStorageId: Id<"_storage"> | null = null;
    try {
      const fileBytes = new Uint8Array(await fileBlob.arrayBuffer());
      const encryptedBuffer = encryptPassportPayload(Buffer.from(fileBytes));
      // Convex storage refuses a file without a type when a Node action stores it.
      encryptedStorageId = await ctx.storage.store(
        new Blob([new Uint8Array(encryptedBuffer)], { type: "application/octet-stream" })
      );

      displacedStorageId = await saveUploadedPassport(ctx, {
        ...typedPassportDetails(args),
        createdBy: access.authUserId || "unknown",
        fileName: args.fileName,
        mimeType: resolvedMimeType,
        storageId: encryptedStorageId,
        travellerId: args.travellerId,
      });
      committed = true;
    } catch (error) {
      if (encryptedStorageId) {
        try {
          await ctx.storage.delete(encryptedStorageId);
        } catch (cleanupError) {
          console.error("Failed to clean up rejected encrypted passport file:", cleanupError);
        }
      }
      throw error;
    } finally {
      // Delete plaintext regardless of which processing step failed, including
      // encryption, metadata encryption, and the final authorization check.
      // A failure here is logged by cleanupTempUpload rather than masking the
      // original operation result.
      await cleanupTempUpload();
    }

    if (committed && displacedStorageId) {
      try {
        await ctx.storage.delete(displacedStorageId);
      } catch (err) {
        console.error("Failed to delete old passport storage file:", err);
      }
    }

    return { success: true };
  },
  returns: fileOperationSuccessValidator,
});

type PassportMetadata = {
  storageId?: Id<"_storage">;
  mimeType?: string;
  fileName?: string;
} | null;

async function readPassportFile(
  ctx: ActionCtx,
  travellerId: string,
  operation: "download" | "preview"
) {
  const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
  if (!(access?.allowed && access.permissions.includes(PERMISSIONS.VIEW_VISA))) {
    throw new ConvexError("FORBIDDEN");
  }
  await enforcePortalFileDownloadLimit(ctx, access);

  const existing: PassportMetadata = await ctx.runQuery(api.crm.passport.getPassportMetadata, {
    travellerId,
  });

  if (!existing?.storageId) {
    throw new ConvexError("Passport document not found for this traveller");
  }

  const encryptedBlob = await ctx.storage.get(existing.storageId);
  if (!encryptedBlob) {
    throw new ConvexError("Encrypted passport file not found in storage");
  }

  const encryptedBytes = new Uint8Array(await encryptedBlob.arrayBuffer());
  const decryptedBuffer = decryptBuffer(Buffer.from(encryptedBytes));

  const decryptedBytes = new Uint8Array(decryptedBuffer);
  const responseBytes = new Uint8Array(decryptedBytes.byteLength);
  responseBytes.set(decryptedBytes);

  await recordCompletedDocumentAccess(ctx, {
    expectedSourceStorageId: existing.storageId,
    operation,
    sourceId: travellerId,
    sourceType: "passport",
  });

  return {
    bytes: responseBytes.buffer,
    fileName: existing.fileName || "passport.pdf",
    mimeType: existing.mimeType || "application/pdf",
  };
}

export const getPassportDocument = action({
  args: {
    travellerId: v.string(),
  },
  handler: async (
    ctx,
    args
  ): Promise<{ success: true; bytes: ArrayBuffer; fileName: string; mimeType: string }> => {
    const file = await readPassportFile(ctx, args.travellerId, "download");
    return {
      success: true,
      ...file,
    };
  },
  returns: passportDocumentResultValidator,
});

export const getPassportFile = action({
  args: {
    travellerId: v.string(),
  },
  handler: async (ctx, args): Promise<{ bytes: ArrayBuffer; fileName: string; mimeType: string }> =>
    await readPassportFile(ctx, args.travellerId, "download"),
  returns: downloadFileResultValidator,
});

export const removePassport = action({
  args: {
    travellerId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
    if (!(access?.allowed && access.permissions.includes(PERMISSIONS.MANAGE_VISA))) {
      throw new ConvexError("FORBIDDEN");
    }

    await ctx.runQuery(api.crm.passport.getPassportMetadata, {
      travellerId: args.travellerId,
    });

    const deletedStorageId: Id<"_storage"> | null = await ctx.runMutation(
      internal.crm.passport.deletePassportMetadata,
      {
        travellerId: args.travellerId,
      }
    );

    if (deletedStorageId) {
      try {
        await ctx.storage.delete(deletedStorageId);
      } catch (err) {
        console.error("Failed to delete passport storage file:", err);
      }
    }

    return { success: true };
  },
  returns: fileOperationSuccessValidator,
});

/**
 * The stored expiry date of one passport payload, or undefined when that payload is unreadable.
 * A missing encryption key is not a per-row problem and is rethrown.
 */
function readableExpiryDate(encryptedPayload: string) {
  try {
    return normalizePassportExpiryDate(decryptPassportDetails(encryptedPayload).expiryDate);
  } catch (error) {
    if (error instanceof EncryptionConfigurationError) {
      throw error;
    }
  }
}

export const backfillPassportExpiryDates = internalAction({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    limit: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args
  ): Promise<{
    continueCursor: string;
    isDone: boolean;
    processed: number;
    scanned: number;
    skipped: number;
    updated: number;
  }> => {
    const result: {
      continueCursor: string;
      isDone: boolean;
      page: Array<{ id: Id<"passportDetails">; encryptedPayload: string }>;
      scanned: number;
    } = await ctx.runQuery(internal.crm.passport.listPassportDetailsForBackfill, {
      cursor: args.cursor ?? null,
      limit: args.limit ?? 100,
    });
    const rows = result.page;
    const outcomes = await Promise.all(
      rows.map(async (row) => {
        const expiryDate = readableExpiryDate(row.encryptedPayload);
        if (!expiryDate) {
          return "skipped" as const;
        }
        // A failed write rejects the page so the same cursor can be retried; reporting it as
        // skipped would let the backfill finish with rows it never updated.
        await ctx.runMutation(internal.crm.passport.backfillPassportExpiryDate, {
          expiryDate,
          passportId: row.id,
        });
        return "updated" as const;
      })
    );
    const updated = outcomes.filter((outcome) => outcome === "updated").length;
    const skipped = outcomes.filter((outcome) => outcome === "skipped").length;

    return {
      continueCursor: result.continueCursor,
      isDone: result.isDone,
      processed: rows.length,
      scanned: result.scanned,
      skipped,
      updated,
    };
  },
  returns: v.object({
    continueCursor: v.string(),
    isDone: v.boolean(),
    processed: v.number(),
    scanned: v.number(),
    skipped: v.number(),
    updated: v.number(),
  }),
});
