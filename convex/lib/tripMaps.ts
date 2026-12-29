import type { Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { insertWithE2eOwnership } from "../crm/lib/e2eOwnership";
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
/** Heights are asked for one zoom deeper than the squares, but the app has no use for deeper ones. */
const MAX_HEIGHT_ZOOM = 12;
/** A tour of 21 days needs about 115. */
export const MAX_MAP_HEIGHTS = 400;
/** A tour of 21 days needs about 150 before the reference screens are joined. */
export const MAX_MAP_TILES = 400;
/** A tour of 21 days needs about 9 MB. */
export const MAX_MAP_BYTES = 20 * 1000 * 1000;
/** Large trips have many groups, each with a plan of its own. */
export const MAX_MAPS_PER_TRIP = 20;
/**
 * Each person counts for the last pieces they asked for on a trip: the newest, and one before it
 * for a second phone or a plan that changes back. Asking for a newer one lets go of the oldest.
 */
export const MAX_MAPS_OF_ONE_PERSON = 2;
export const MAX_NEW_MAPS_PER_PERSON_A_DAY = 2;
export const MAX_NEW_MAPS_PER_TRIP_A_DAY = 20;
/** Over all their trips. Room for a phone that fails half-way, many times. */
export const MAX_DOWNLOADS_PER_PERSON_A_DAY = 20;
/** For this long after they asked, a person counts for a piece; then who asked is forgotten. */
export const ASKED_LATELY_MS = 7 * DAY;
/** A piece nobody on the trip asked for in this time goes; asking again cuts it again. */
export const KEEP_UNASKED_MS = 30 * DAY;
/** `askedAt` is this exact, so opening a trip seldom writes. */
const ASKED_AT_GRAIN_MS = HOUR;

/** An upload to storage may last two minutes, and the file is read during its upload. */
export const CUT_MS = 100 * 1000;
/** For a whole cut with its upload; storage itself allows an upload two minutes. */
export const CUT_AND_UPLOAD_MS = 2 * MINUTE;
/** After this a cut that has not reported is dead: its action was stopped. */
export const CUT_LEASE_MS = 5 * MINUTE;
/** When lost files are looked for once more, long after any upload can still arrive. */
export const LAST_LOOK_MS = HOUR;
/** The pause after each failed cut. After the last one the piece is given up for a day. */
export const CUT_PAUSES_MS = [MINUTE, 10 * MINUTE, HOUR, 6 * HOUR];

/** Marks our files, so that one nobody points to can be found. */
export const TRIP_MAP_CONTENT_TYPE = "application/vnd.citius.trip-map";

const SQUARE = /^(\d|1[0-4])\/(0|[1-9]\d{0,4})\/(0|[1-9]\d{0,4})$/;

/** The deepest squares a list may name, and how many. */
interface ListLimits {
  most: number;
  zoom: number;
}

function isSquare(square: string, { zoom }: ListLimits) {
  const [, z, x, y] = SQUARE.exec(square) ?? [];
  const across = 2 ** Number(z);
  return z !== undefined && Number(z) <= zoom && Number(x) < across && Number(y) < across;
}

function accepted(list: string[], limits: ListLimits) {
  return list.length <= limits.most && list.every((square) => isSquare(square, limits))
    ? [...new Set(list)].sort()
    : null;
}

export interface TripMapLists {
  heights: string[];
  squares: string[];
}

/** Each square once, sorted, so the same lists always make the same key; null when refused. */
export function acceptedLists(tiles: string[], heights: string[]): TripMapLists | null {
  const squares = accepted(tiles, { most: MAX_MAP_TILES, zoom: MAX_ZOOM });
  const hills = accepted(heights, { most: MAX_MAP_HEIGHTS, zoom: MAX_HEIGHT_ZOOM });
  return squares?.length && hills ? { heights: hills, squares } : null;
}

export async function tripMapKey({ heights, squares }: TripMapLists) {
  const hills = heights.length > 0 ? ["heights", ...heights] : [];
  const text = new TextEncoder().encode([TRIP_MAP_FORMAT, ...squares, ...hills].join("\n"));
  const digest = await crypto.subtle.digest("SHA-256", text);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

type TripMap = Doc<"customerTripMaps">;
function mapsOfTrip(ctx: MutationCtx, jobCardId: Id<"jobCards">) {
  return ctx.db
    .query("customerTripMaps")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .collect();
}

/** Counts one use for a day; null when the person has had `most` of the kind. */
async function countUse(
  ctx: MutationCtx,
  person: string,
  most: number,
  jobCardId?: Id<"jobCards">
) {
  const now = Date.now();
  const used = await ctx.db
    .query("customerTripMapUses")
    .withIndex("by_authUserId_and_jobCardId_and_at", (q) =>
      q
        .eq("authUserId", person)
        .eq("jobCardId", jobCardId)
        .gt("at", now - DAY)
    )
    .take(most);
  if (used.length >= most) {
    return null;
  }
  const use = { at: now, authUserId: person, jobCardId };
  const useId = await insertWithE2eOwnership(ctx, "customerTripMapUses", use);
  await ctx.scheduler.runAfter(DAY, internal.customerTripMap.forgetUse, { useId });
  return useId;
}

export function countDownload(ctx: MutationCtx, person: string) {
  return countUse(ctx, person, MAX_DOWNLOADS_PER_PERSON_A_DAY);
}

/** Notes that the person now wants this piece, and lets go of all but the one they wanted before. */
async function noteWant(
  ctx: MutationCtx,
  person: string,
  { jobCardId, mapId }: { jobCardId: Id<"jobCards">; mapId: Id<"customerTripMaps"> }
) {
  const now = Date.now();
  const wants = await ctx.db
    .query("customerTripMapWants")
    .withIndex("by_authUserId_and_jobCardId", (q) =>
      q.eq("authUserId", person).eq("jobCardId", jobCardId)
    )
    .collect();
  const known = wants.find((row) => row.mapId === mapId);
  if (known?.newest && known.at + ASKED_AT_GRAIN_MS > now) {
    return;
  }
  const before = wants.filter((row) => row !== known).sort((a, b) => b.at - a.at);
  await Promise.all(
    before.map(({ _id }, index) =>
      index < MAX_MAPS_OF_ONE_PERSON - 1
        ? ctx.db.patch("customerTripMapWants", _id, { newest: false })
        : ctx.db.delete("customerTripMapWants", _id)
    )
  );
  if (known) {
    await ctx.db.patch("customerTripMapWants", known._id, { at: now, newest: true });
    return;
  }
  const want = { at: now, authUserId: person, jobCardId, mapId, newest: true };
  const wantId = await insertWithE2eOwnership(ctx, "customerTripMapWants", want);
  await ctx.scheduler.runAfter(ASKED_LATELY_MS, internal.customerTripMap.forgetWant, { wantId });
}

/** How much a piece is wanted, seen from one person: the least wanted is the first to go. */
const WANTED = { byNobody: 0, byOthersBefore: 2, byOthersNow: 3, onlyByThem: 1 } as const;

async function howWanted(ctx: MutationCtx, map: TripMap, person: string | undefined) {
  // One row a person, so among two there is someone else if anyone else wants it.
  const [now, before] = await Promise.all(
    [true, false].map((newest) =>
      ctx.db
        .query("customerTripMapWants")
        .withIndex("by_mapId_and_newest", (q) => q.eq("mapId", map._id).eq("newest", newest))
        .take(2)
    )
  );
  const byAnother = (wants: Doc<"customerTripMapWants">[] = []) =>
    wants.some(({ authUserId }) => authUserId !== person);
  if (byAnother(now)) {
    return WANTED.byOthersNow;
  }
  if (byAnother(before)) {
    return WANTED.byOthersBefore;
  }
  return now?.length || before?.length ? WANTED.onlyByThem : WANTED.byNobody;
}

function withWanted(ctx: MutationCtx, maps: TripMap[], person: string | undefined) {
  return Promise.all(maps.map(async (map) => ({ map, wanted: await howWanted(ctx, map, person) })));
}

/** Whether this person may have one more piece cut for the trip today; if so it is counted. */
async function countNewMap(ctx: MutationCtx, jobCardId: Id<"jobCards">, person: string) {
  const now = Date.now();
  const [today, maps] = await Promise.all([
    ctx.db
      .query("customerTripMapUses")
      .withIndex("by_jobCardId_and_at", (q) => q.eq("jobCardId", jobCardId).gt("at", now - DAY))
      .take(MAX_NEW_MAPS_PER_TRIP_A_DAY),
    mapsOfTrip(ctx, jobCardId),
  ]);
  const places = await withWanted(
    ctx,
    maps.filter(({ state }) => state === "ready" || state === "waiting"),
    person
  );
  // With every place taken by what others want now, a new piece would be cut only to be removed.
  const taken = places.filter(({ wanted }) => wanted === WANTED.byOthersNow);
  return (
    today.length < MAX_NEW_MAPS_PER_TRIP_A_DAY &&
    taken.length < MAX_MAPS_PER_TRIP &&
    (await countUse(ctx, person, MAX_NEW_MAPS_PER_PERSON_A_DAY, jobCardId)) !== null
  );
}

/** The key of the trip's piece with these squares, which is cut if need be; null when refused. */
export async function askForTripMap(
  ctx: MutationCtx,
  { jobCardId, lists, person }: { jobCardId: Id<"jobCards">; lists: TripMapLists; person: string }
) {
  const key = await tripMapKey(lists);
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
    await noteWant(ctx, person, { jobCardId, mapId: known._id });
    return key;
  }
  if (!(await countNewMap(ctx, jobCardId, person))) {
    return null;
  }
  const fresh = {
    askedAt: now,
    failedCuts: 0,
    nextCutAt: now,
    state: "waiting" as const,
  };
  let mapId = known?._id;
  if (mapId) {
    await ctx.db.patch("customerTripMaps", mapId, fresh);
  } else {
    mapId = await insertWithE2eOwnership(ctx, "customerTripMaps", {
      ...fresh,
      heights: lists.heights,
      jobCardId,
      key,
      tiles: lists.squares,
    });
    await ctx.scheduler.runAfter(KEEP_UNASKED_MS, internal.customerTripMap.removeUnasked, {
      mapId,
    });
  }
  await noteWant(ctx, person, { jobCardId, mapId });
  await ctx.scheduler.runAfter(0, internal.customerTripMap.startCut, {});
  return key;
}

/** Row, file and who wanted it go together, in the caller's transaction. */
export async function removeTripMap(ctx: MutationCtx, map: Doc<"customerTripMaps">) {
  const wants = await ctx.db
    .query("customerTripMapWants")
    .withIndex("by_mapId_and_newest", (q) => q.eq("mapId", map._id))
    .collect();
  await Promise.all(wants.map(({ _id }) => ctx.db.delete("customerTripMapWants", _id)));
  await ctx.db.delete("customerTripMaps", map._id);
  if (map.storageId) {
    await ctx.storage.delete(map.storageId);
  }
}

/** Someone taken off a trip no longer counts for its pieces. With no trip named: for any. */
export async function forgetTripMapWants(
  ctx: MutationCtx,
  authUserId: string,
  jobCardId?: Id<"jobCards">
) {
  const wants = await ctx.db
    .query("customerTripMapWants")
    .withIndex("by_authUserId_and_jobCardId", (q) => {
      const theirs = q.eq("authUserId", authUserId);
      return jobCardId ? theirs.eq("jobCardId", jobCardId) : theirs;
    })
    .collect();
  await Promise.all(wants.map(({ _id }) => ctx.db.delete("customerTripMapWants", _id)));
}

/** With the account gone, nothing says what they asked for or how often. */
export async function forgetTripMapPerson(ctx: MutationCtx, authUserId: string) {
  const uses = await ctx.db
    .query("customerTripMapUses")
    .withIndex("by_authUserId_and_jobCardId_and_at", (q) => q.eq("authUserId", authUserId))
    .collect();
  await Promise.all([
    ...uses.map(({ _id }) => ctx.db.delete("customerTripMapUses", _id)),
    forgetTripMapWants(ctx, authUserId),
  ]);
}

/** Makes room after a cut of `made`: the least wanted goes, and of those the longest unasked. */
async function removeSurplus(ctx: MutationCtx, made: TripMap) {
  const maps = (await mapsOfTrip(ctx, made.jobCardId)).sort((a, b) => a.askedAt - b.askedAt);
  const ready = maps.filter(({ state }) => state === "ready");
  const failed = maps.filter(({ state }) => state === "tooLarge" || state === "gaveUp");
  const surplus = failed.slice(0, Math.max(0, failed.length - MAX_MAPS_PER_TRIP));
  const over = ready.length - MAX_MAPS_PER_TRIP;
  if (over > 0) {
    const asker = await ctx.db
      .query("customerTripMapWants")
      .withIndex("by_mapId_and_newest", (q) => q.eq("mapId", made._id))
      .first();
    const places = await withWanted(ctx, ready, asker?.authUserId);
    // The new one goes only when all others are what someone else wants now.
    const rank = ({ map, wanted }: (typeof places)[number]) =>
      map._id === made._id && wanted !== WANTED.byNobody ? WANTED.byOthersBefore + 0.5 : wanted;
    const leastFirst = places.sort((a, b) => rank(a) - rank(b));
    surplus.push(...leastFirst.slice(0, over).map(({ map }) => map));
  }
  await Promise.all(surplus.map((map) => removeTripMap(ctx, map)));
}

async function cutUnderWay(ctx: MutationCtx) {
  return await ctx.db.query("customerTripMapCuts").first();
}

/** Starts the cut that has waited longest, unless one is under way: that one's end starts it. */
export async function startNextCut(ctx: MutationCtx) {
  const now = Date.now();
  const underWay = await cutUnderWay(ctx);
  if (underWay) {
    const deadAt = underWay.startedAt + CUT_LEASE_MS;
    if (deadAt <= now) {
      // Left behind: ending it starts the next.
      await endCut(ctx, underWay._id, { kind: "failed" });
    } else {
      // Its end starts the next. This is for the case that it never ends.
      await ctx.scheduler.runAt(deadAt, internal.customerTripMap.startCut, {});
    }
    return;
  }
  const map = await ctx.db
    .query("customerTripMaps")
    .withIndex("by_state_and_nextCutAt", (q) => q.eq("state", "waiting").lte("nextCutAt", now))
    .first();
  if (!map) {
    return;
  }
  const cutId = await ctx.db.insert("customerTripMapCuts", { mapId: map._id, startedAt: now });
  await ctx.scheduler.runAfter(0, internal.customerTripMap.cut, {
    cutId,
    heights: map.heights ?? [],
    squares: map.tiles,
  });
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
  const named = cut && (await ctx.db.get("customerTripMaps", cut.mapId));
  // A piece that is ready keeps its file, whatever a cut left behind says.
  const map = named?.state === "waiting" ? named : null;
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
    await removeSurplus(ctx, map);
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
