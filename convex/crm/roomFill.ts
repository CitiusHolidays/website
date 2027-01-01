import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation } from "../_generated/server";
import { tripDates } from "./lib/retentionSchedule";
import type { RoomPlace } from "./lib/roomPlan";
import { roomNamer } from "./lib/roomText";
import { isTravelling } from "./lib/travellerCounting";
import { indiaCalendarDate } from "./referenceTimePolicy";
import { pauseRoomFillRequests, requestRoomFill } from "./roomFillRequests";
import { decideRoomFillStart, lastFilling } from "./roomFillStart";
import {
  AUTOMATIC_SAVER,
  firstPart,
  groupKey,
  hotelsOfGroup,
  loadTripRooms,
  markRoomsToLookAt,
  planGroup,
  type RoomChange,
  restoreRoomDecisions,
  saveRooms,
  type TripRooms,
} from "./roomPlaces";

const AUTOMATIC_NAME = "Automatic rooms";
const MAX_BATCHES = 200;
const SWEEP_PAGE = 25;

/** Rooms change by themselves only until the group leaves. After that the list is what happened. */
function isBeforeDeparture(
  job: Doc<"jobCards">,
  batch: Doc<"travelBatches"> | null,
  today: string
) {
  const status = batch?.status ?? job.status;
  const start = tripDates(job, batch).travelStartDate;
  return (
    job.status !== "Closed" &&
    status !== "Closed" &&
    status !== "On Tour" &&
    (!start || start >= today)
  );
}

/** Rooms of somebody who cancelled, or who moved to another travel batch, are given up. */
function roomsGivenUp(trip: TripRooms, openGroups: ReadonlySet<string>) {
  return trip.travellers
    .filter((traveller) => {
      const current = trip.roomOf.get(traveller._id);
      return (
        openGroups.has(groupKey(traveller)) &&
        Boolean(current?.entry) &&
        (current?.isStale || !isTravelling(traveller))
      );
    })
    .map(({ _id }) => _id);
}

/** What has to change, for every group that has a hotel and has not left. */
function wantedRooms(trip: TripRooms, openGroups: ReadonlySet<string>) {
  const wanted = new Map<string, RoomPlace | null>(
    roomsGivenUp(trip, openGroups).map((id) => [id, null])
  );
  const groups = [...openGroups].filter((group) => hotelsOfGroup(trip, group).length > 0);
  const planned = new Set(groups);
  const plans = groups.map((group) => planGroup(trip, group));
  const placedBy = (id: string) => trip.roomOf.get(id)?.place?.by;
  // Names are free again where a room is given up or planned anew under another name.
  const inUse = trip.travellers
    .filter((traveller) => !(planned.has(groupKey(traveller)) || wanted.has(traveller._id)))
    .flatMap(({ _id }) => trip.roomOf.get(_id)?.place?.room ?? []);
  const kept = plans.flatMap(({ rooms }) => rooms.flatMap(({ room }) => room ?? []));
  const nextName = roomNamer([...inUse, ...kept]);
  for (const { rooms, waiting } of plans) {
    for (const { kind, memberIds, room } of rooms) {
      const name = room ?? nextName();
      for (const id of memberIds.filter((member) => placedBy(member) !== "staff")) {
        wanted.set(id, { by: "automatic", kind, room: name });
      }
    }
    for (const id of [...waiting.keys()].filter((person) => placedBy(person) === "automatic")) {
      wanted.set(id, null);
    }
  }
  return wanted;
}

const countOf = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** The changes of the parts of one run, as one change per person: where they were, and are now. */
function joinChanges(earlier: readonly RoomChange[], later: readonly RoomChange[]) {
  const joined = new Map(earlier.map((change) => [change.travellerId, change]));
  for (const change of later) {
    const first = joined.get(change.travellerId);
    joined.set(change.travellerId, first ? { ...change, before: first.before } : change);
  }
  return [...joined.values()].filter(
    ({ after, before }) => !(after?.room === before?.room && after?.by === before?.by)
  );
}

/** How long a run may take between two parts before it counts as stopped half way. */
const FILLING_LASTS_MS = 60_000;

/**
 * The change of this trip that has more parts to come. One at a time: while it goes on nothing else
 * fills the trip, and one that stopped half way is gone on with, as the same change.
 */
export async function unfinishedRun(ctx: QueryCtx, jobCardId: Id<"jobCards">) {
  const last = await lastFilling(ctx, jobCardId);
  return last?.fillingUntil !== undefined && last.undoneAt === undefined
    ? { isGoingOn: last.fillingUntil > Date.now(), runId: last._id }
    : null;
}

/** Adds a part to the run it belongs to, or starts a run with it. */
async function recordPart(
  ctx: MutationCtx,
  job: Doc<"jobCards">,
  changes: RoomChange[],
  { isFirst, more, runId }: { isFirst?: true; more: boolean; runId?: Id<"roomFillRuns"> }
) {
  const run = runId ? await ctx.db.get("roomFillRuns", runId) : null;
  const goesOn = {
    fillingUntil: more ? Date.now() + FILLING_LASTS_MS : undefined,
    isLarge: more || run?.isLarge ? true : undefined,
  };
  if (run) {
    await ctx.db.patch("roomFillRuns", run._id, {
      changes: joinChanges(run.changes, changes),
      ...goesOn,
    });
    return run._id;
  }
  // The press on the button can be taken back also when nobody could get a room yet.
  return changes.length > 0 || isFirst
    ? await ctx.db.insert("roomFillRuns", {
        changes,
        createdAt: Date.now(),
        isFirst,
        jobCardId: job._id,
        ...goesOn,
      })
    : undefined;
}

/** One line in the activity log for a whole run, however many parts it had. */
async function logRun(ctx: MutationCtx, job: Doc<"jobCards">, runId: Id<"roomFillRuns">) {
  const run = await ctx.db.get("roomFillRuns", runId);
  const changes = run?.changes ?? [];
  if (changes.length === 0) {
    if (!run?.isFirst) {
      await ctx.db.delete("roomFillRuns", runId);
    }
    return;
  }
  const rooms = new Set(changes.flatMap(({ after, before }) => [after?.room, before?.room]));
  rooms.delete(undefined);
  rooms.delete(null);
  const given = changes.filter(({ after }) => after?.room).length;
  const taken = changes.length - given;
  await ctx.db.insert("activityLogs", {
    action: "rooms_set_automatically",
    actorId: "system",
    actorName: AUTOMATIC_NAME,
    createdAt: Date.now(),
    entityId: String(job._id),
    entityType: "jobCard",
    message: `${job.jobCode}: ${countOf(rooms.size, "room", "rooms")} changed automatically, ${countOf(given, "person", "people")} given a room${taken > 0 ? `, ${taken} without one now` : ""}`,
    metadata: { automatic: true, people: changes.length, roomFillRunId: runId },
  });
}

/** Parts of one run. A plan needs a part per 300 people; more than this is a fault, and stops. */
const MAX_PARTS = 30;
/** When a change that came while a run goes on looks again. */
const LOOK_AGAIN_MS = 2000;

export const fillResultValidator = v.object({
  changed: v.number(),
  /** A large change goes on in the background, part by part. */
  more: v.boolean(),
  /** Nothing is changed yet: it would move this many people, and no press undoes that. */
  movesWithoutUndo: v.union(v.number(), v.null()),
});
const NOTHING_CHANGED = { changed: 0, more: false, movesWithoutUndo: null };

const isMoved = ({ after, before }: RoomChange) => (after?.room ?? "") !== (before?.room ?? "");

/** The trip as it is once these people, whom staff keep out of the rooms, are left to the CRM. */
function withLetGo(trip: TripRooms, letGo: ReadonlySet<string>) {
  const people = new Set(
    trip.travellers.flatMap((traveller) => {
      const place = trip.roomOf.get(traveller._id)?.place;
      const isKeptOut = place?.by === "staff" && !place.room && isTravelling(traveller);
      return letGo.has(traveller._id) && isKeptOut ? [String(traveller._id)] : [];
    })
  );
  const roomOf: TripRooms["roomOf"] = new Map(
    [...trip.roomOf].map(([id, one]) => [id, people.has(id) ? { ...one, place: null } : one])
  );
  return { people: [...people], trip: people.size > 0 ? { ...trip, roomOf } : trip };
}

/**
 * Sets the rooms of one trip. Running it again, or twice at once, changes nothing more. A large
 * change is saved in parts, and every part plans again from what is stored. So one that stops half way
 * leaves whole rooms, and the next change or the next press goes on with it. The caller has made sure
 * that no other run goes on (`unfinishedRun`).
 */
export async function fillTrip(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  {
    agreedTo,
    isFirst,
    letGo = [],
    parts = 0,
    runId: ownRun,
  }: {
    /**
     * People somebody read that it moves, 0 before that. One that is too large to be undone, and moves
     * more than these, changes nothing at all and says how many it would move.
     */
    agreedTo?: number;
    isFirst?: true;
    /** Whom staff kept out of the rooms until now. Who has got a room meanwhile keeps it. */
    letGo?: readonly string[];
    parts?: number;
    runId?: Id<"roomFillRuns">;
  } = {}
) {
  const job = await ctx.db.get("jobCards", jobCardId);
  if (!job) {
    return NOTHING_CHANGED;
  }
  const trip = await loadTripRooms(ctx, job);
  if (trip.tooMany) {
    await lookAtRooms(ctx, trip);
    return NOTHING_CHANGED;
  }
  const batches = await ctx.db
    .query("travelBatches")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(MAX_BATCHES);
  const today = indiaCalendarDate(Date.now());
  const openGroups = new Set(
    [null, ...batches]
      .filter((batch) => isBeforeDeparture(job, batch, today))
      .map((batch) => batch?._id ?? "")
  );
  pauseRoomFillRequests(ctx);
  const free = withLetGo(trip, new Set(letGo));
  const { isAll, part: planned, people } = firstPart(free.trip, wantedRooms(free.trip, openGroups));
  const runId = ownRun ?? (await unfinishedRun(ctx, jobCardId))?.runId;
  if (agreedTo !== undefined && people > agreedTo && !(isAll || runId)) {
    return { ...NOTHING_CHANGED, movesWithoutUndo: people };
  }
  const part = new Map([...free.people.map((id) => [id, null] as const), ...planned]);
  const changes = await saveRooms(ctx, trip, part, AUTOMATIC_SAVER);
  const letGoNow = new Set(free.people);
  await restoreRoomDecisions(
    ctx,
    trip.travellers
      .filter(({ _id }) => letGoNow.has(_id))
      .map(({ _id }) => ({ id: _id, roomTypeNotRecorded: false }))
  );
  const more = !isAll && parts < MAX_PARTS;
  const run = await recordPart(ctx, job, changes, { isFirst, more, runId });
  if (more) {
    await ctx.scheduler.runAfter(0, internal.crm.roomFill.fill, {
      jobCardId,
      parts: parts + 1,
      runId: run,
    });
  } else if (run) {
    await logRun(ctx, job, run);
  }
  return { changed: changes.filter(isMoved).length, more, movesWithoutUndo: null };
}

/** Only asks about rooms somebody has to look at, and moves nobody. */
async function lookAtRooms(ctx: MutationCtx, trip: TripRooms) {
  if (!trip.tooManyToShow) {
    await markRoomsToLookAt(ctx, trip);
  }
}

/** One run for one trip, as asked for by `fillWhenQuiet`, or the next part of one. */
export const fill = internalMutation({
  args: {
    jobCardId: v.id("jobCards"),
    parts: v.optional(v.number()),
    runId: v.optional(v.id("roomFillRuns")),
  },
  handler: async (ctx, { jobCardId, parts, runId }) => {
    const run = runId ? await ctx.db.get("roomFillRuns", runId) : null;
    if (runId && run?.undoneAt !== undefined) {
      return NOTHING_CHANGED;
    }
    if (!runId && (await unfinishedRun(ctx, jobCardId))?.isGoingOn) {
      await ctx.scheduler.runAfter(LOOK_AGAIN_MS, internal.crm.roomFill.fill, { jobCardId });
      return NOTHING_CHANGED;
    }
    if ((await decideRoomFillStart(ctx, jobCardId)) === "by_itself") {
      return await fillTrip(ctx, jobCardId, { parts, runId });
    }
    const job = await ctx.db.get("jobCards", jobCardId);
    if (job && job.status !== "Closed") {
      await lookAtRooms(ctx, await loadTripRooms(ctx, job));
    }
    if (job && run) {
      // Switched off between two parts: what is saved so far is the run.
      await ctx.db.patch("roomFillRuns", run._id, { fillingUntil: undefined });
      await logRun(ctx, job, run._id);
    }
    return NOTHING_CHANGED;
  },
  returns: fillResultValidator,
});

/**
 * Waits until the trip is quiet, and then starts the run a change asked for. The run is a job of its
 * own: on a trip that keeps changing it loses to the other writes, and Convex tries it again after
 * ever longer pauses. The next quiet moment starts a new one, so the rooms do not wait for that.
 */
export const fillWhenQuiet = internalMutation({
  args: { jobCardId: v.id("jobCards") },
  handler: async (ctx, args) => {
    const request = await ctx.db
      .query("roomFillRequests")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", args.jobCardId))
      .unique();
    if (request && request.dueAt > Date.now()) {
      await ctx.scheduler.runAt(request.dueAt, internal.crm.roomFill.fillWhenQuiet, args);
      return null;
    }
    if (request) {
      await ctx.db.delete("roomFillRequests", request._id);
    }
    await ctx.scheduler.runAfter(0, internal.crm.roomFill.fill, args);
    return null;
  },
  returns: v.null(),
});

/**
 * Looks at every trip once, when automatic rooms are switched on: a trip with people on it from before
 * is marked to wait for its button, and the others that are not closed are asked for.
 */
export const fillOpenTrips = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("jobCards")
      .withIndex("by_createdAt")
      .paginate({ cursor: args.cursor ?? null, numItems: SWEEP_PAGE });
    await Promise.all(
      page.page.map(({ _id, status }) =>
        status === "Closed" ? decideRoomFillStart(ctx, _id) : requestRoomFill(ctx, _id)
      )
    );
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.crm.roomFill.fillOpenTrips, {
        cursor: page.continueCursor,
      });
    }
    return { isDone: page.isDone };
  },
  returns: v.object({ isDone: v.boolean() }),
});
