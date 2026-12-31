import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from "./_generated/server";
import { loadOwnTrip } from "./customerApp";
import { canonicalAuthUserId } from "./lib/authIdentity";
import { openTripMapCut, TripMapTooLarge } from "./lib/tripMapCut";
import {
  ASKED_LATELY_MS,
  acceptedLists,
  askForTripMap,
  CUT_AND_UPLOAD_MS,
  CUT_MS,
  countDownload,
  deleteLostFiles,
  endCut,
  KEEP_UNASKED_MS,
  LAST_LOOK_MS,
  MAX_MAP_BYTES,
  removeTripMap,
  startNextCut,
  TRIP_MAP_CONTENT_TYPE,
} from "./lib/tripMaps";
import { tripMapCutResultValidator } from "./lib/tripMapValidators";

/**
 * The map of a trip for the customer app, to use without a signal (`lib/tripMaps`). Only people the
 * trip is open to can ask for a piece, learn of it, or fetch it (`customerTripMapHttp`).
 */

async function callerId(ctx: MutationCtx) {
  const identity = await ctx.auth.getUserIdentity();
  return identity && canonicalAuthUserId(identity);
}

/**
 * Asks for the piece with these squares ("z/x/y") and, for its hills, these heights; it is cut
 * unless the trip has it. The same lists always give the same key. Null: refused, or not the caller's trip.
 */
export const ask = mutation({
  args: {
    heights: v.optional(v.array(v.string())),
    tiles: v.array(v.string()),
    tripId: v.string(),
  },
  handler: async (ctx, { heights, tiles, tripId }) => {
    const lists = acceptedLists(tiles, heights ?? []);
    const trip = lists && (await loadOwnTrip(ctx, tripId));
    const person = trip && (await callerId(ctx));
    if (!person) {
      return null;
    }
    const key = await askForTripMap(ctx, { jobCardId: trip.job._id, lists, person });
    return key ? { key } : null;
  },
  returns: v.union(v.null(), v.object({ key: v.string() })),
});

async function readyMap(ctx: QueryCtx | MutationCtx, tripId: string, key: string) {
  const trip = await loadOwnTrip(ctx, tripId);
  if (!trip) {
    return null;
  }
  const map = await ctx.db
    .query("customerTripMaps")
    .withIndex("by_jobCardId_and_key", (q) => q.eq("jobCardId", trip.job._id).eq("key", key))
    .unique();
  if (map?.state !== "ready" || !map.storageId || !map.bytes || !map.version) {
    return null;
  }
  return { bytes: map.bytes, storageId: map.storageId, version: map.version };
}

const tripAndKey = { key: v.string(), tripId: v.string() };

/** The piece, once it can be fetched. Null also for anyone who may not see it. */
export const get = query({
  args: tripAndKey,
  handler: async (ctx, { key, tripId }) => {
    const map = await readyMap(ctx, tripId, key);
    return map && { bytes: map.bytes, version: map.version };
  },
  returns: v.union(v.null(), v.object({ bytes: v.number(), version: v.string() })),
});

/** For the download route, with the caller's own identity. A download that may start is counted. */
export const openFile = internalMutation({
  args: tripAndKey,
  handler: async (ctx, { key, tripId }) => {
    const map = await readyMap(ctx, tripId, key);
    const person = map && (await callerId(ctx));
    if (!person) {
      return { kind: "notFound" as const };
    }
    const useId = await countDownload(ctx, person);
    return useId
      ? { bytes: map.bytes, kind: "file" as const, storageId: map.storageId, useId }
      : { kind: "tooOften" as const };
  },
  returns: v.union(
    v.object({
      bytes: v.number(),
      kind: v.literal("file"),
      storageId: v.id("_storage"),
      useId: v.id("customerTripMapUses"),
    }),
    v.object({ kind: v.literal("notFound") }),
    v.object({ kind: v.literal("tooOften") })
  ),
});

/** A use counts for a day, and is kept no longer; nor when our storage failed the download. */
export const forgetUse = internalMutation({
  args: { useId: v.id("customerTripMapUses") },
  handler: async (ctx, { useId }) => {
    if (await ctx.db.get("customerTripMapUses", useId)) {
      await ctx.db.delete("customerTripMapUses", useId);
    }
    return null;
  },
  returns: v.null(),
});

/** Each want has one of these waiting for it, from the day it was new. */
export const forgetWant = internalMutation({
  args: { wantId: v.id("customerTripMapWants") },
  handler: async (ctx, { wantId }) => {
    const want = await ctx.db.get("customerTripMapWants", wantId);
    if (!want) {
      return null;
    }
    const until = want.at + ASKED_LATELY_MS;
    if (until > Date.now()) {
      await ctx.scheduler.runAt(until, internal.customerTripMap.forgetWant, { wantId });
    } else {
      await ctx.db.delete("customerTripMapWants", wantId);
    }
    return null;
  },
  returns: v.null(),
});

export const startCut = internalMutation({
  args: {},
  handler: async (ctx) => {
    await startNextCut(ctx);
    return null;
  },
  returns: v.null(),
});

/** Sends the file to storage while it is read from the world file. */
async function store(
  ctx: ActionCtx,
  parts: AsyncGenerator<Uint8Array<ArrayBuffer>>,
  signal: AbortSignal
) {
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>(
    {
      async pull(stream) {
        try {
          const { done, value } = await parts.next();
          if (done) {
            stream.close();
          } else {
            stream.enqueue(value);
          }
        } catch (error) {
          stream.error(error);
        }
      },
    },
    { highWaterMark: 0 }
  );
  const upload: RequestInit & { duplex: "half" } = {
    body,
    duplex: "half",
    headers: { "Content-Type": TRIP_MAP_CONTENT_TYPE },
    method: "POST",
    signal,
  };
  const answer = await fetch(await ctx.storage.generateUploadUrl(), upload);
  if (!answer.ok) {
    await answer.body?.cancel();
    throw new Error(`Storage answered ${answer.status}`);
  }
  // SAFETY: this is the documented answer of a Convex upload URL.
  const { storageId } = (await answer.json()) as { storageId: Id<"_storage"> };
  return storageId;
}

/** Ends the wait after `ms` even when the upload does not listen to its signal. */
async function withinTime<T>(ms: number, start: (signal: AbortSignal) => Promise<T>) {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      stop.abort();
      reject(new Error("The upload took too long"));
    }, ms);
  });
  try {
    return await Promise.race([start(stop.signal), tooLong]);
  } finally {
    clearTimeout(timer);
  }
}

/** One cut. It always reports how it ended, unless it is stopped; then `clearAfterCut` does. */
export const cut = internalAction({
  args: {
    cutId: v.id("customerTripMapCuts"),
    heights: v.array(v.string()),
    squares: v.array(v.string()),
  },
  handler: async (ctx, { cutId, heights, squares }) => {
    const began = Date.now();
    const world = openTripMapCut({ endsAt: began + CUT_MS, maxBytes: MAX_MAP_BYTES });
    try {
      const { bytes, parts, version } = await world.plan(squares, heights);
      const storageId = await withinTime(began + CUT_AND_UPLOAD_MS - Date.now(), (signal) =>
        store(ctx, parts(), signal)
      );
      world.close();
      await ctx.runMutation(internal.customerTripMap.finishCut, {
        cutId,
        result: { bytes, kind: "stored", storageId, version },
      });
    } catch (error) {
      world.close();
      const tooLarge = error instanceof TripMapTooLarge;
      if (!tooLarge) {
        console.error("A trip map could not be cut:", error);
      }
      await ctx.runMutation(internal.customerTripMap.finishCut, {
        cutId,
        result: { kind: tooLarge ? "tooLarge" : "failed" },
      });
    }
    return null;
  },
  returns: v.null(),
});

export const finishCut = internalMutation({
  args: { cutId: v.id("customerTripMapCuts"), result: tripMapCutResultValidator },
  handler: async (ctx, { cutId, result }) => {
    await endCut(ctx, cutId, result);
    return null;
  },
  returns: v.null(),
});

/** Runs some minutes after each cut began: ends one that was stopped, then deletes lost files. */
export const clearAfterCut = internalMutation({
  args: { cutId: v.id("customerTripMapCuts"), startedAt: v.number() },
  handler: async (ctx, { cutId, startedAt }) => {
    await endCut(ctx, cutId, { kind: "failed" });
    await deleteLostFiles(ctx, startedAt);
    await ctx.scheduler.runAfter(LAST_LOOK_MS, internal.customerTripMap.lookForLostFiles, {
      startedAt,
    });
    return null;
  },
  returns: v.null(),
});

/** For a file that arrived after `clearAfterCut`. */
export const lookForLostFiles = internalMutation({
  args: { startedAt: v.number() },
  handler: async (ctx, { startedAt }) => {
    await deleteLostFiles(ctx, startedAt);
    return null;
  },
  returns: v.null(),
});

/** Each piece has one of these waiting for it, from the day it was first asked for. */
export const removeUnasked = internalMutation({
  args: { mapId: v.id("customerTripMaps") },
  handler: async (ctx, { mapId }) => {
    const map = await ctx.db.get("customerTripMaps", mapId);
    if (!map) {
      return null;
    }
    const keepUntil = map.askedAt + KEEP_UNASKED_MS;
    if (keepUntil > Date.now()) {
      await ctx.scheduler.runAt(keepUntil, internal.customerTripMap.removeUnasked, { mapId });
    } else {
      await removeTripMap(ctx, map);
    }
    return null;
  },
  returns: v.null(),
});
