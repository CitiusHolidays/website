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
/** A tour of 21 days needs about 150 before the reference screens are joined. */
export const MAX_MAP_TILES = 400;
/** A tour of 21 days needs about 9 MB. */
export const MAX_MAP_BYTES = 20 * 1000 * 1000;
/** Large trips have many groups, each with a plan of its own. */
export const MAX_MAPS_PER_TRIP = 12;
/** Of the pieces only one person asks for, their last ones stay. */
export const MAX_MAPS_OF_ONE_PERSON = 2;
export const MAX_NEW_MAPS_PER_PERSON_A_DAY = 2;
export const MAX_NEW_MAPS_PER_TRIP_A_DAY = 20;
/** Over all their trips. Room for a phone that fails half-way, many times. */
export const MAX_DOWNLOADS_PER_PERSON_A_DAY = 20;
/** For this long after someone asked for a piece, nobody else's asking can remove it. */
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

type TripMap = Doc<"customerTripMaps">;
type Asked = NonNullable<TripMap["askedBy"]>;

/**
 * Two people are enough: whoever's lists would remove the piece, at least one of the last two who
 * asked is someone else.
 */
function withAsker(askedBy: Asked, person: string, now: number): Asked {
  const others = askedBy.filter(({ at, who }) => who !== person && at + ASKED_LATELY_MS > now);
  return [{ at: now, who: person }, ...others].slice(0, 2);
}

function noteAsker(map: TripMap, person: string, now: number) {
  const askedBy = map.askedBy ?? [];
  const lately = askedBy.filter(({ at }) => at + ASKED_AT_GRAIN_MS > now);
  return lately.length >= 2 || lately.some(({ who }) => who === person)
    ? null
    : { askedAt: now, askedBy: withAsker(askedBy, person, now) };
}

/** An asker whose account is gone has no `who`, and counts as someone else for everybody. */
function askedByAnother(map: TripMap, person: string | undefined, now: number) {
  return (map.askedBy ?? []).some(
    ({ at, who }) => at + ASKED_LATELY_MS > now && (who === undefined || who !== person)
  );
}

function mapsOfTrip(ctx: MutationCtx, jobCardId: Id<"jobCards">) {
  return ctx.db
    .query("customerTripMaps")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .collect();
}

/** Counts one use for a day, unless the person has had `most` of the kind. */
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
    return false;
  }
  const use = { at: now, authUserId: person, jobCardId };
  const useId = await insertWithE2eOwnership(ctx, "customerTripMapUses", use);
  await ctx.scheduler.runAfter(DAY, internal.customerTripMap.forgetUse, { useId });
  return true;
}

export function countDownload(ctx: MutationCtx, person: string) {
  return countUse(ctx, person, MAX_DOWNLOADS_PER_PERSON_A_DAY);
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
  const inUse = maps.filter(
    (map) => (map.state === "ready" || map.state === "waiting") && askedByAnother(map, person, now)
  );
  // With every place in use by others, a new piece would be cut only to be removed.
  return (
    today.length < MAX_NEW_MAPS_PER_TRIP_A_DAY &&
    inUse.length < MAX_MAPS_PER_TRIP &&
    (await countUse(ctx, person, MAX_NEW_MAPS_PER_PERSON_A_DAY, jobCardId))
  );
}

/** The key of the trip's piece with these squares, which is cut if need be; null when refused. */
export async function askForTripMap(
  ctx: MutationCtx,
  { jobCardId, person, squares }: { jobCardId: Id<"jobCards">; person: string; squares: string[] }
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
    const noted = noteAsker(known, person, now);
    if (noted) {
      await ctx.db.patch("customerTripMaps", known._id, noted);
    }
    return key;
  }
  if (!(await countNewMap(ctx, jobCardId, person))) {
    return null;
  }
  const fresh = {
    askedAt: now,
    askedBy: withAsker(known?.askedBy ?? [], person, now),
    failedCuts: 0,
    nextCutAt: now,
    state: "waiting" as const,
  };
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

/**
 * With the account gone, its counts go, and its pieces forget who asked. That someone did is kept,
 * so the piece stays for the others.
 */
export async function forgetTripMapPerson(
  ctx: MutationCtx,
  identityIds: string[],
  jobCardIds: Id<"jobCards">[]
) {
  const uses = await Promise.all(
    identityIds.map((authUserId) =>
      ctx.db
        .query("customerTripMapUses")
        .withIndex("by_authUserId_and_jobCardId_and_at", (q) => q.eq("authUserId", authUserId))
        .collect()
    )
  );
  await Promise.all(uses.flat().map((use) => ctx.db.delete("customerTripMapUses", use._id)));
  const maps = await Promise.all(
    [...new Set(jobCardIds)].map((jobCardId) => mapsOfTrip(ctx, jobCardId))
  );
  const theirs = ({ who }: Asked[number]) => who !== undefined && identityIds.includes(who);
  await Promise.all(
    maps
      .flat()
      .filter((map) => map.askedBy?.some(theirs))
      .map((map) =>
        ctx.db.patch("customerTripMaps", map._id, {
          askedBy: map.askedBy?.map((asked) => (theirs(asked) ? { at: asked.at } : asked)),
        })
      )
  );
}

/**
 * Makes room after a cut of `made`: first the older pieces only its asker wants, then the trip's
 * oldest that nobody else asked for lately. When others use every place, the new piece goes.
 */
async function removeSurplus(ctx: MutationCtx, made: TripMap) {
  const now = Date.now();
  const person = made.askedBy?.[made.askedBy.length - 1]?.who;
  const latestFirst = (await mapsOfTrip(ctx, made.jobCardId)).sort((a, b) => b.askedAt - a.askedAt);
  const ready = latestFirst.filter(({ state }) => state === "ready");
  const spare = ready.filter((map) => !askedByAnother(map, person, now));
  const own = spare.filter(({ askedBy }) => person && askedBy?.some(({ who }) => who === person));
  const surplus = new Set(own.slice(MAX_MAPS_OF_ONE_PERSON));
  const oldestFirst = [
    ...spare.filter(({ _id }) => _id !== made._id).reverse(),
    ...ready.filter(({ _id }) => _id === made._id),
  ].filter((map) => !surplus.has(map));
  const over = Math.max(0, ready.length - surplus.size - MAX_MAPS_PER_TRIP);
  const failed = latestFirst.filter(({ state }) => state === "tooLarge" || state === "gaveUp");
  await Promise.all(
    [...surplus, ...oldestFirst.slice(0, over), ...failed.slice(MAX_MAPS_PER_TRIP)].map((map) =>
      removeTripMap(ctx, map)
    )
  );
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
