import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { type ActionCtx, httpAction } from "./_generated/server";

const HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

function refusal(error: string, status: number) {
  return Response.json({ error }, { headers: HEADERS, status });
}

/** Passed on as it arrives: `storage.get` could hold all of it in this runtime's 64 MB. */
async function openStored(ctx: ActionCtx, storageId: Id<"_storage">) {
  const address = await ctx.storage.getUrl(storageId);
  // Without the error itself: it can name the storage address.
  const file = address ? await fetch(address).catch(() => null) : null;
  if (file?.ok && file.body) {
    return file;
  }
  await file?.body?.cancel();
  return null;
}

/**
 * `GET /customer/trip-map?trip=<tripId>&key=<key>`, the bearer being the caller's Convex token: the
 * file itself, never its storage address, which would work for anyone. A piece that is not the
 * caller's to see reads the same as one that does not exist.
 */
export const downloadTripMap = httpAction(async (ctx, request) => {
  try {
    // An expired token must read as signed out, so the phone gets a new one and tries again.
    if (!(await ctx.auth.getUserIdentity().catch(() => null))) {
      return refusal("UNAUTHORIZED", 401);
    }
    const asked = new URL(request.url).searchParams;
    const map = await ctx.runMutation(internal.customerTripMap.openFile, {
      key: asked.get("key") ?? "",
      tripId: asked.get("trip") ?? "",
    });
    if (map.kind === "tooOften") {
      return refusal("TOO_MANY_TODAY", 429);
    }
    if (map.kind === "notFound") {
      return refusal("NOT_FOUND", 404);
    }
    const file = await openStored(ctx, map.storageId);
    if (!file) {
      // Not the traveller's doing, so it does not count toward their day.
      await ctx.runMutation(internal.customerTripMap.forgetUse, { useId: map.useId });
      return refusal("TRY_AGAIN", 503);
    }
    return new Response(file.body, {
      headers: {
        ...HEADERS,
        "Content-Length": String(map.bytes),
        "Content-Type": "application/octet-stream",
      },
    });
  } catch {
    // Without the error itself: it can name the storage address.
    console.error("A trip map could not be sent.");
    return refusal("TRY_AGAIN", 503);
  }
});
