import { ConvexError } from "convex/values";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { httpAction } from "../_generated/server";
import { resolveAuthOrigin } from "../lib/authOriginPolicy";
import { isRuntimeString } from "../lib/runtimeValues";
import { PERMISSIONS } from "./lib";
import { MAX_OCR_SOURCE_BYTES } from "./lib/googleDriveApi";
import { type PassportFileType, passportFileType } from "./lib/passportFileType";
import { withSteadyWrites } from "./lib/steadyWrites";

/**
 * Passport files on their way in (ADR 0023), straight from the browser to this backend: the website's
 * own server takes no body this large. The bytes are encrypted in memory before anything is stored,
 * so no plain copy exists in storage at any moment, a crash included. The bearer is the caller's own
 * Convex token; authority is checked by the mutation that records the file. The file's name is never
 * sent.
 */

const IV_BYTES = 16;
const TAG_BYTES = 16;

function headers() {
  return {
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Drop-Id, X-Traveller-Id",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Origin": resolveAuthOrigin(process.env),
    "Access-Control-Max-Age": "86400",
    "Cache-Control": "private, no-store, max-age=0",
    Vary: "Origin",
    "X-Content-Type-Options": "nosniff",
  };
}

function refusal(error: string, message: string, status: number) {
  return Response.json({ error, message }, { headers: headers(), status });
}

export const preflight = httpAction(() =>
  Promise.resolve(new Response(null, { headers: headers(), status: 204 }))
);

/** The whole body in one buffer, or null past the cap: a passport is held here once, not twice. */
async function readBody(request: Request, cap: number) {
  if (Number(request.headers.get("content-length")) > cap) {
    return null;
  }
  const reader = request.body?.getReader();
  if (!reader) {
    return new Uint8Array(0);
  }
  let bytes = new Uint8Array(Number(request.headers.get("content-length")) || 1024 * 1024);
  let size = 0;
  for (;;) {
    // biome-ignore lint/performance/noAwaitInLoops: a body is read one chunk after another.
    const { done, value } = await reader.read();
    if (done) {
      return bytes.subarray(0, size);
    }
    if (size + value.byteLength > cap) {
      await reader.cancel();
      return null;
    }
    if (size + value.byteLength > bytes.byteLength) {
      const wider = new Uint8Array(Math.min(cap, (size + value.byteLength) * 2));
      wider.set(bytes.subarray(0, size));
      bytes = wider;
    }
    bytes.set(value, size);
    size += value.byteLength;
  }
}

/** The same sealed form `convex/lib/encryption.ts` makes: IV, tag, ciphertext. */
async function sealed(bytes: Uint8Array<ArrayBuffer>) {
  const key = process.env.ENCRYPTION_KEY;
  if (!key) {
    throw new Error("ENCRYPTION_KEY is not configured");
  }
  const keyBytes = Uint8Array.from(atob(key), (character) => character.charCodeAt(0));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { iv, name: "AES-GCM" },
      await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]),
      bytes
    )
  );
  const cut = cipher.byteLength - TAG_BYTES;
  return new Blob([iv, cipher.subarray(cut), cipher.subarray(0, cut)], {
    type: "application/octet-stream",
  });
}

async function hashOf(bytes: Uint8Array<ArrayBuffer>) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

interface Arrived {
  bytes: Uint8Array<ArrayBuffer>;
  mimeType: PassportFileType;
}

/** The file of a signed-in caller, or the answer that refuses it. */
async function arrive(ctx: ActionCtx, request: Request): Promise<Arrived | Response> {
  if (!(await ctx.auth.getUserIdentity().catch(() => null))) {
    return refusal("SIGNED_OUT", "Sign in again, then retry.", 401);
  }
  const bytes = await readBody(request, MAX_OCR_SOURCE_BYTES);
  if (!bytes) {
    return refusal("TOO_LARGE", "This file is over 10 MB. Upload a smaller one.", 413);
  }
  const mimeType = passportFileType(bytes);
  return mimeType
    ? { bytes, mimeType }
    : refusal("UNSUPPORTED_TYPE", "Upload a JPEG, PNG, HEIC or PDF file.", 415);
}

/** Runs one upload; whatever is refused leaves nothing in storage. A 503 means "send it again". */
async function takeIn(
  ctx: ActionCtx,
  request: Request,
  keep: (file: Arrived, storageId: Id<"_storage">) => Promise<Response>,
  /** Throws for a caller who may not, before anything of theirs is stored. */
  assertMay?: () => Promise<void>
) {
  let storageId: Id<"_storage"> | null = null;
  try {
    const file = await arrive(ctx, request);
    if (file instanceof Response) {
      return file;
    }
    await assertMay?.();
    storageId = await ctx.storage.store(await sealed(file.bytes));
    return await keep(file, storageId);
  } catch (error) {
    if (storageId) {
      await ctx
        .runMutation(internal.crm.storageReferences.deleteIfUnreferenced, { storageId })
        .catch(() => console.error("The copy of a refused passport upload could not be deleted."));
    }
    if (error instanceof ConvexError && isRuntimeString(error.data)) {
      return error.data === "FORBIDDEN"
        ? refusal("FORBIDDEN", "You cannot upload passports to this trip.", 403)
        : refusal("REFUSED", error.data, 409);
    }
    // Without the error itself: it can quote what was sent.
    console.error("A passport upload could not be stored.");
    return refusal("TRY_AGAIN", "The file did not arrive. Try again.", 503);
  }
}

/** One file of a drop. Sending the same file again is safe: it is known by its content. */
export const uploadToTrip = httpAction((rawCtx, request) => {
  const ctx = withSteadyWrites(rawCtx);
  return takeIn(ctx, request, async ({ bytes, mimeType }, storageId) => {
    const answer = await ctx.runMutation(internal.crm.tripPassportFlow.receive, {
      contentHash: await hashOf(bytes),
      dropId: request.headers.get("x-drop-id") ?? "",
      mimeType,
      size: bytes.byteLength,
      storageId,
    });
    if (!answer.accepted) {
      throw new ConvexError("FORBIDDEN");
    }
    return Response.json(
      { already: answer.already, fileId: answer.fileId },
      { headers: headers() }
    );
  });
});

/** The picture for one traveller, from the window that checks their passport. */
export const uploadForTraveller = httpAction((ctx, request) => {
  const travellerId = request.headers.get("x-traveller-id") ?? "";
  return takeIn(
    ctx,
    request,
    async ({ mimeType }, storageId) => {
      await ctx.runAction(internal.crm.tripPassportActions.keepForTraveller, {
        mimeType,
        storageId,
        travellerId,
      });
      return Response.json({ stored: true }, { headers: headers() });
    },
    async () => {
      const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
      if (!(access?.allowed && access.permissions.includes(PERMISSIONS.MANAGE_VISA))) {
        throw new ConvexError("FORBIDDEN");
      }
      await ctx.runQuery(api.crm.passport.getPassportMetadata, { travellerId });
    }
  );
});
