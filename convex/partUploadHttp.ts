import { ConvexError } from "convex/values";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { readBoundedBody } from "./lib/boundedBody";
import { MAX_PART_BODY_BYTES, PART_UPLOAD_ERRORS } from "./lib/partUploads";
import { isRuntimeString } from "./lib/runtimeValues";

const HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};
const PART_INDEX = /^\d{1,6}$/;
const ERROR_STATUS = new Map<unknown, number>([
  [PART_UPLOAD_ERRORS.conflict, 409],
  [PART_UPLOAD_ERRORS.invalid, 400],
  [PART_UPLOAD_ERRORS.notFound, 404],
  [PART_UPLOAD_ERRORS.unauthorized, 401],
]);

function refusal(error: string, status: number) {
  return Response.json({ error }, { headers: HEADERS, status });
}

/**
 * One part of an upload (`lib/partUploads`), as raw bytes. The bearer is the caller's Convex token;
 * `X-Upload-Id` and `X-Upload-Part` say where it goes. A 5xx means "send this part again".
 */
export const uploadPart = httpAction(async (ctx, request) => {
  try {
    if (Number(request.headers.get("content-length")) > MAX_PART_BODY_BYTES) {
      return refusal(PART_UPLOAD_ERRORS.invalid, 413);
    }
    // An expired token must read as signed out, so the phone gets a new one and tries again.
    if (!(await ctx.auth.getUserIdentity().catch(() => null))) {
      return refusal(PART_UPLOAD_ERRORS.unauthorized, 401);
    }
    const partIndex = request.headers.get("x-upload-part") ?? "";
    if (!PART_INDEX.test(partIndex)) {
      return refusal(PART_UPLOAD_ERRORS.invalid, 400);
    }
    const body = await readBoundedBody(request, MAX_PART_BODY_BYTES);
    if (!body) {
      return refusal(PART_UPLOAD_ERRORS.invalid, 413);
    }
    await ctx.runMutation(internal.partUploads.receive, {
      bytes: await body.arrayBuffer(),
      partIndex: Number(partIndex),
      uploadId: request.headers.get("x-upload-id") ?? "",
    });
    return Response.json({ stored: true }, { headers: HEADERS });
  } catch (error) {
    if (error instanceof ConvexError && isRuntimeString(error.data)) {
      // Any other refusal is the purpose's own: the caller may no longer add to that record.
      return refusal(error.data, ERROR_STATUS.get(error.data) ?? 403);
    }
    // Without the error itself: it can quote what was sent.
    console.error("An upload part could not be stored.");
    return refusal("TRY_AGAIN", 503);
  }
});
