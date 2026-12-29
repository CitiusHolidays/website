import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";

const HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

function refusal(error: string, status: number) {
  return Response.json({ error }, { headers: HEADERS, status });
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
      return refusal("TRY_AGAIN", 503);
    }
    const address = map.kind === "file" && (await ctx.storage.getUrl(map.storageId));
    if (!address) {
      return refusal("NOT_FOUND", 404);
    }
    // Passed on as it arrives: `storage.get` could hold all of it in this runtime's 64 MB.
    const file = await fetch(address);
    if (!(file.ok && file.body)) {
      await file.body?.cancel();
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
