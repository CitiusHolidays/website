import { RateLimiter } from "@convex-dev/rate-limiter";
import type { Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { insertWithE2eOwnership } from "../crm/lib/e2eOwnership";
import { rateLimiterComponent } from "./rateLimiterComponent";
import { TRIP_MAP_FORMAT } from "./tripMapCut";
import type { tripMapCutResultValidator } from "./tripMapValidators";

/**
 * Each trip's map for the customer app, cut once from OpenFreeMap's world file and kept in Convex
 * storage. The app names the squares it needs; everyone on the trip who needs the same ones shares
 * one piece. Cuts wait in one queue for all trips and run one at a time, so OpenFreeMap never gets
 * more requests at once than one cut makes.
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const MAX_ZOOM = 14;
/** A tour of 21 days needs about 150 before the reference screens are joined. */
export const MAX_MAP_TILES = 400;
/** A tour of 21 days needs about 9 MB. */
export const MAX_MAP_BYTES = 20 * 1000 * 1000;
/** Groups of one trip can have different plans. The one asked for longest ago goes. */
export const MAX_MAPS_PER_TRIP = 4;
export const MAX_NEW_MAPS_PER_TRIP_A_DAY = 6;
/** A piece nobody on the trip asked for in this time goes; asking again cuts it again. */
export const KEEP_UNASKED_MS = 30 * DAY;
/** `askedAt` is this exact, so opening a trip seldom writes. */
const ASKED_AT_GRAIN_MS = HOUR;

/** An upload to storage may last two minutes, and the file is read during its upload. */
export const CUT_MS = 100 * 1000;
/** After this a cut that has not reported is dead: its action was stopped. */
export const CUT_LEASE_MS = 5 * MINUTE;
/** The pause after each failed cut. After the last one the piece is given up for a day. */
export const CUT_PAUSES_MS = [MINUTE, 10 * MINUTE, HOUR, 6 * HOUR];

/** Marks our files, so that one nobody points to can be found. */
export const TRIP_MAP_CONTENT_TYPE = "application/vnd.citius.trip-map";

const SQUARE = /^(\d|1[0-4])\/(0|[1-9]\d{0,4})\/(0|[1-9]\d{0,4})$/;
const NEW_MAP_LIMIT = "customerTripMap:new";
const rateLimiter = new RateLimiter(rateLimiterComponent);

function isSquare(square: string) {
  const [, z, x, y] = SQUARE.exec(square) ?? [];
  const across = 2 ** Number(z);
  return z !== undefined && Number(z) <= MAX_ZOOM && Number(x) < across && Number(y) < across;
}

/** Each square once, sorted, so the same squares are always the same list; null when refused. */
export function acceptedSquares(tiles: string[]) {
  if (tiles.length === 0 || tiles.length > MAX_MAP_TILES || !tiles.every(isSquare)) {
    return null;
  }
  return [...new Set(tiles)].sort();
}

export async function tripMapKey(squares: string[]) {
  const text = new TextEncoder().encode([TRIP_MAP_FORMAT, ...squares].join("\n"));
  const digest = await crypto.subtle.digest("SHA-256", text);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The key of the trip's piece with these squares, which is cut if need be; null when refused. */
export async function askForTripMap(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  squares: string[]
) {
  const key = await tripMapKey(squares);
  const now = Date.now();
  const known = await ctx.db
    .query("customerTripMaps")
    .withIndex("by_jobCardId_and_key", (q) => q.eq("jobCardId", jobCardId).eq("key", key))
    .unique();
  if (known?.state === "tooLarge") {
    return null;
  }
  if (known && !(known.state === "gaveUp" && known.nextCutAt <= now)) {
    if (known.askedAt + ASKED_AT_GRAIN_MS <= now) {
      await ctx.db.patch("customerTripMaps", known._id, { askedAt: now });
    }
    return key;
  }
  const { ok } = await rateLimiter.limit(ctx, NEW_MAP_LIMIT, {
    config: { kind: "fixed window", period: DAY, rate: MAX_NEW_MAPS_PER_TRIP_A_DAY },
    key: jobCardId,
  });
  if (!ok) {
    return null;
  }
  const fresh = { askedAt: now, failedCuts: 0, nextCutAt: now, state: "waiting" as const };
  if (known) {
    await ctx.db.patch("customerTripMaps", known._id, fresh);
  } else {
    const mapId = await insertWithE2eOwnership(ctx, "customerTripMaps", {
      ...fresh,
      jobCardId,
      key,
      tiles: squares,
    });
    await ctx.scheduler.runAfter(KEEP_UNASKED_MS, internal.customerTripMap.removeUnasked, {
      mapId,
    });
  }
  await ctx.scheduler.runAfter(0, internal.customerTripMap.startCut, {});
  return key;
}

/** Row and file go together, in the caller's transaction. */
export async function removeTripMap(ctx: MutationCtx, map: Doc<"customerTripMaps">) {
  await ctx.db.delete("customerTripMaps", map._id);
  if (map.storageId) {
    await ctx.storage.delete(map.storageId);
  }
}

/** With the trip gone, its count of new pieces goes too. Its pieces are the caller's to remove. */
export async function forgetTripMapLimit(ctx: MutationCtx, jobCardId: Id<"jobCards">) {
  await rateLimiter.reset(ctx, NEW_MAP_LIMIT, { key: jobCardId });
}

/** Of a trip's pieces, and of those that could not be made, the ones asked for last stay. */
async function removeSurplus(ctx: MutationCtx, jobCardId: Id<"jobCards">) {
  const maps = await ctx.db
    .query("customerTripMaps")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .collect();
  const latestFirst = maps.sort((a, b) => b.askedAt - a.askedAt);
  const surplus = [
    ...latestFirst.filter(({ state }) => state === "ready").slice(MAX_MAPS_PER_TRIP),
    ...latestFirst
      .filter(({ state }) => state === "tooLarge" || state === "gaveUp")
      .slice(MAX_MAPS_PER_TRIP),
  ];
  await Promise.all(surplus.map((map) => removeTripMap(ctx, map)));
}

async function cutUnderWay(ctx: MutationCtx) {
  return await ctx.db.query("customerTripMapCuts").first();
}

/** Starts the cut that has waited longest, unless one is under way: that one's end starts it. */
export async function startNextCut(ctx: MutationCtx) {
  if (await cutUnderWay(ctx)) {
    return;
  }
  const now = Date.now();
  const map = await ctx.db
    .query("customerTripMaps")
    .withIndex("by_state_and_nextCutAt", (q) => q.eq("state", "waiting").lte("nextCutAt", now))
    .first();
  if (!map) {
    return;
  }
  const cutId = await ctx.db.insert("customerTripMapCuts", { mapId: map._id, startedAt: now });
  await ctx.scheduler.runAfter(0, internal.customerTripMap.cut, { cutId, squares: map.tiles });
  await ctx.scheduler.runAfter(CUT_LEASE_MS, internal.customerTripMap.clearAfterCut, {
    cutId,
    startedAt: now,
  });
}

async function cutLater(ctx: MutationCtx, map: Doc<"customerTripMaps">) {
  const now = Date.now();
  const pause = CUT_PAUSES_MS[map.failedCuts];
  await ctx.db.patch("customerTripMaps", map._id, {
    failedCuts: map.failedCuts + 1,
    nextCutAt: now + (pause ?? DAY),
    state: pause === undefined ? "gaveUp" : "waiting",
  });
  if (pause !== undefined) {
    await ctx.scheduler.runAfter(pause, internal.customerTripMap.startCut, {});
  }
}

/**
 * Takes what a cut reports and starts the next. A file is kept only when the cut still counts, its
 * piece is still wanted and storage has all of it; otherwise it is deleted here.
 */
export async function endCut(
  ctx: MutationCtx,
  cutId: Id<"customerTripMapCuts">,
  result: Infer<typeof tripMapCutResultValidator>
) {
  const cut = await ctx.db.get("customerTripMapCuts", cutId);
  const map = cut && (await ctx.db.get("customerTripMaps", cut.mapId));
  const file =
    result.kind === "stored" ? await ctx.db.system.get("_storage", result.storageId) : null;
  if (map && result.kind === "stored" && file?.size === result.bytes) {
    const { bytes, storageId, version } = result;
    await ctx.db.patch("customerTripMaps", map._id, { bytes, state: "ready", storageId, version });
  } else {
    if (file) {
      await ctx.storage.delete(file._id);
    }
    if (map && result.kind === "tooLarge") {
      await ctx.db.patch("customerTripMaps", map._id, { state: "tooLarge" });
    } else if (map) {
      await cutLater(ctx, map);
    }
  }
  if (map) {
    await removeSurplus(ctx, map.jobCardId);
  }
  if (cut) {
    await ctx.db.delete("customerTripMapCuts", cutId);
    await startNextCut(ctx);
  }
}

/**
 * Deletes files a cut stored without anyone being told, because its action was stopped in between
 * or its upload arrived after it gave up. A file younger than the cut under way may be that cut's.
 */
export async function deleteLostFiles(ctx: MutationCtx, startedAt: number) {
  const underWay = await cutUnderWay(ctx);
  const files = await ctx.db.system
    .query("_storage")
    .withIndex("by_creation_time", (q) => {
      const since = q.gte("_creationTime", startedAt - MINUTE);
      return underWay ? since.lt("_creationTime", underWay.startedAt) : since;
    })
    .filter((q) => q.eq(q.field("contentType"), TRIP_MAP_CONTENT_TYPE))
    .collect();
  await Promise.all(
    files.map(async ({ _id }) => {
      const owner = await ctx.db
        .query("customerTripMaps")
        .withIndex("by_storageId", (q) => q.eq("storageId", _id))
        .first();
      if (!owner) {
        await ctx.storage.delete(_id);
      }
    })
  );
}
