import { ConvexError, type Infer, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internalMutation, mutation, query } from "../_generated/server";
import { literalUnion } from "../lib/literalValidators";
import { resolveRoomCategory } from "../lib/roomTypes";
import { roomTypeValidator } from "../lib/roomTypeValidators";
import { propertiesWhen } from "../lib/runtimeValues";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import { loadDecidingQuery } from "./jobCardVisibility";
import { createActivity, PERMISSIONS, type PortalAccess, requireStaff } from "./lib";
import { patchWithE2eOwnership } from "./lib/e2eOwnership";
import { isRoomTypeConfirmed, stillNotRecorded } from "./lib/notRecordedFields";
import { roomPart } from "./lib/roomPart";
import {
  fitsRoom,
  ROOM_BEDS,
  ROOM_WAITING_REASONS,
  type RoomPlace,
  type RoomWaitingReason,
} from "./lib/roomPlan";
import { roomKey, roomNamer } from "./lib/roomText";
import { isTravelling } from "./lib/travellerCounting";
import { buildTravellerListSearchText, markListSearchDirty } from "./listSearch";
import { fillResultValidator, fillTrip, unfinishedRun } from "./roomFill";
import { pauseRoomFillRequests, requestRoomFill } from "./roomFillRequests";
import {
  areRoomsAutomatic,
  isRunCurrent,
  isWaitingForPress,
  type RoomFillStart,
  resolveRoomsSwitch,
  roomFillStart,
  startRoomFill,
  waitForRoomFill,
} from "./roomFillStart";
import {
  asRoomMember,
  extraBedIn,
  firstPart,
  groupKey,
  hotelsOfGroup,
  isRoomDecisionNews,
  loadTripRooms,
  membersByRoom,
  planGroup,
  ROOM_LOAD_LIMIT,
  ROOM_TRIP_LIMIT,
  restoreRoomDecisions,
  roomDecisionOf,
  roomDecisionValidator,
  roomLookMark,
  roomSetByStaff,
  rulesOfGroup,
  saveRooms,
  type TripRooms,
} from "./roomPlaces";
import { roomPlacedByValidator } from "./roomPlaceValidators";
import { staffValuesAfter } from "./staffValues";
import {
  assertInGroup,
  requireWritableJob,
  resolveTravellerGroupScope,
  travellerInGroupScope,
} from "./tourManagerGroupScope";

const TOO_MANY_TO_FILL = `This trip has more than ${ROOM_TRIP_LIMIT} people, so the CRM does not fill its rooms by itself. People can still be moved by hand.`;
const TOO_MANY_TO_SHOW = `This trip has more than ${ROOM_LOAD_LIMIT} people, so its rooms are not shown here. Keep them in the rooming sheet.`;

const MAX_BATCHES = 200;
const RUNS_SHOWN = 10;
const MAX_ROOM_NAME = 40;

/** Beside the reasons of the room rules: why the rooms have not been set at all. */
const NOT_SET_REASONS = [
  "automatic_rooms_off",
  "being_placed",
  "no_hotel",
  "too_many_people",
  "waits_for_button",
] as const;
type NotPlacedReason = RoomWaitingReason | (typeof NOT_SET_REASONS)[number];

const personFields = {
  fullName: v.string(),
  gender: v.string(),
  id: v.id("travellers"),
  isMinor: v.union(v.boolean(), v.null()),
  roomType: roomTypeValidator,
  /** False: nobody told the CRM which kind, so "Twin" is a guess. */
  roomTypeConfirmed: v.boolean(),
};
const tripRoomsValidator = v.object({
  automatic: v.boolean(),
  /**
   * Offer the button "fill the rooms" (`fillNow`): this trip had people before automatic rooms were
   * switched on, so nobody is put in a room until somebody presses it. False for who may not.
   */
  fillOffered: v.boolean(),
  groups: v.array(
    v.object({
      batchCode: v.string(),
      extraBeds: v.number(),
      hasHotel: v.boolean(),
      /** Whom somebody gave a room each with `giveRoomEach`, and who still has it. `takeBackRoomEach`. */
      roomEach: v.union(
        v.object({ byName: v.string(), id: v.id("roomFillRuns"), people: v.number() }),
        v.null()
      ),
      rooms: v.array(
        v.object({
          beds: v.number(),
          kind: roomTypeValidator,
          /** False when the kind of anybody in it is a guess: "Twin, not confirmed". */
          kindConfirmed: v.boolean(),
          people: v.array(
            v.object({ ...personFields, extraBed: v.boolean(), placedBy: roomPlacedByValidator })
          ),
          room: v.string(),
          setByStaff: v.boolean(),
          /** Staff made it of people nothing recorded joins. `confirmRoom` settles it. */
          toLookAt: v.boolean(),
        })
      ),
      travelBatchId: v.union(v.id("travelBatches"), v.null()),
      waiting: v.array(
        v.object({
          ...personFields,
          reason: literalUnion([...ROOM_WAITING_REASONS, ...NOT_SET_REASONS]),
        })
      ),
    })
  ),
  /** What to say in place of the rooms, when they are not shown. */
  notice: v.union(v.string(), v.null()),
  runs: v.array(
    v.object({
      at: v.string(),
      /** False for a change of more than 300 people that is not the first filling. */
      canUndo: v.boolean(),
      id: v.id("roomFillRuns"),
      people: v.number(),
      undoneByName: v.union(v.string(), v.null()),
    })
  ),
  tooManyPeople: v.boolean(),
});

/**
 * What fits in one step is undone in one step, and the first filling at any size: its undo only takes
 * people out of rooms.
 */
const hasUndo = ({ changes, isFirst, isLarge }: Doc<"roomFillRuns">) =>
  isFirst === true || !(isLarge || changes.length > roomPart.people);

function noticeOf({ tooMany, tooManyToShow }: TripRooms) {
  if (tooManyToShow) {
    return TOO_MANY_TO_SHOW;
  }
  return tooMany ? TOO_MANY_TO_FILL : null;
}

const publicPerson = (traveller: Doc<"travellers">) => ({
  fullName: traveller.fullName,
  gender: traveller.gender ?? "",
  id: traveller._id,
  isMinor: traveller.isMinor ?? null,
  roomType: resolveRoomCategory(traveller.roomType) ?? "Twin",
  roomTypeConfirmed: isRoomTypeConfirmed(traveller),
});

const byRoomName = new Intl.Collator("en", { numeric: true });

function groupRooms(trip: TripRooms, group: string, start: RoomFillStart) {
  const placeOf = (id: Id<"travellers">) => trip.roomOf.get(id)?.place ?? null;
  const rooms = [...membersByRoom(trip, placeOf)]
    .filter(([key]) => key.startsWith(`${group}|`))
    .map(([, { kind, members }]) => {
      const onExtraBed = extraBedIn(members, kind);
      const people = members.map((member) => ({
        ...publicPerson(member),
        extraBed: member._id === onExtraBed,
        placedBy: placeOf(member._id)?.by ?? ("staff" as const),
      }));
      return {
        beds: ROOM_BEDS[kind],
        kind,
        kindConfirmed: members.every(isRoomTypeConfirmed),
        people,
        room: members.flatMap(({ _id }) => placeOf(_id)?.room ?? [])[0] ?? "",
        setByStaff: people.some(({ placedBy }) => placedBy === "staff"),
        toLookAt: members.some(({ roomToLookAt }) => roomToLookAt === true),
      };
    })
    .sort((left, right) => byRoomName.compare(left.room, right.room));
  const hasHotel = hotelsOfGroup(trip, group).length > 0;
  const waiting: ReadonlyMap<string, RoomWaitingReason> = trip.tooMany
    ? new Map()
    : planGroup(trip, group).waiting;
  const notSet = (): NotPlacedReason => {
    if (start === "off") {
      return "automatic_rooms_off";
    }
    if (trip.tooMany) {
      return "too_many_people";
    }
    if (!hasHotel) {
      return "no_hotel";
    }
    return start === "waits" ? "waits_for_button" : "being_placed";
  };
  return {
    extraBeds: rooms.flatMap(({ people }) => people).filter(({ extraBed }) => extraBed).length,
    hasHotel,
    rooms,
    waiting: trip.travellers
      .filter(
        (traveller) =>
          groupKey(traveller) === group &&
          isTravelling(traveller) &&
          !trip.roomOf.get(traveller._id)?.place?.room
      )
      .map((traveller) => ({
        ...publicPerson(traveller),
        reason: waiting.get(traveller._id) ?? notSet(),
      })),
  };
}

/** Of the people somebody gave a room each: who is still alone in that room, the way it was made. */
function stillAlone(trip: TripRooms, run: Doc<"roomFillRuns">) {
  const rooms = membersByRoom(trip, placesNow(trip));
  const groups = new Map(trip.travellers.map((row) => [String(row._id), groupKey(row)]));
  return run.changes.filter(({ after, travellerId }) => {
    const now = placesNow(trip)(travellerId);
    const room = rooms.get(`${groups.get(travellerId)}|${roomKey(after?.room ?? "")}`);
    return (
      Boolean(after?.room) &&
      now?.room === after?.room &&
      now?.by === "staff" &&
      now.kind === after?.kind &&
      room?.members.length === 1
    );
  });
}

/** The last press of `giveRoomEach` in a group that can be taken back. */
function lastRoomEach(
  trip: TripRooms,
  runs: readonly Doc<"roomFillRuns">[],
  travelBatchId: Id<"travelBatches"> | undefined
) {
  for (const run of runs) {
    const { byStaff, undoneAt } = run;
    if (byStaff && undoneAt === undefined && byStaff.travelBatchId === travelBatchId) {
      const people = stillAlone(trip, run).length;
      if (people > 0) {
        return { byName: byStaff.name, id: run._id, people };
      }
    }
  }
  return null;
}

/** The rooms of a trip, who waits and why, and the last automatic changes. Null: not to be seen. */
export const getTripRooms = query({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_TRAVELLERS);
    const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
    const job = jobCardId ? await ctx.db.get("jobCards", jobCardId) : null;
    const scope =
      job &&
      (await resolveTravellerGroupScope(
        ctx,
        access,
        job,
        await loadDecidingQuery(ctx, access, job)
      ));
    if (!(job && scope)) {
      return null;
    }
    const control = await resolveRoomsSwitch(ctx, 0);
    const [trip, batches, runs, start] = await Promise.all([
      loadTripRooms(ctx, job),
      ctx.db
        .query("travelBatches")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
        .take(MAX_BATCHES),
      ctx.db
        .query("roomFillRuns")
        .withIndex("by_jobCardId_and_createdAt", (q) => q.eq("jobCardId", job._id))
        .order("desc")
        .take(RUNS_SHOWN),
      roomFillStart(ctx, job._id, control),
    ]);
    const inUse = new Set(trip.travellers.filter(isTravelling).map(groupKey));
    const groups = [...batches, null].filter(
      (batch) =>
        travellerInGroupScope(scope, { travelBatchId: batch?._id }) &&
        (batch !== null || batches.length === 0 || inUse.has(""))
    );
    const shown = trip.tooManyToShow
      ? []
      : groups.map((batch) => ({
          ...groupRooms(trip, batch?._id ?? "", start),
          batchCode: batch?.batchCode ?? "",
          roomEach: lastRoomEach(trip, runs, batch?._id),
          travelBatchId: batch?._id ?? null,
        }));
    return {
      automatic: control.enabled,
      fillOffered:
        start === "waits" &&
        !trip.tooMany &&
        scope.kind === "jobCard" &&
        access.permissions.includes(PERMISSIONS.MANAGE_TRAVELLERS) &&
        shown.some(({ hasHotel, waiting }) => hasHotel && waiting.length > 0),
      groups: shown,
      notice: noticeOf(trip),
      // A run covers every group, so it is for those who see the whole trip.
      runs:
        scope.kind === "jobCard"
          ? await Promise.all(
              runs
                .filter(({ byStaff }) => !byStaff)
                .map(async (run) => ({
                  at: new Date(run.createdAt).toISOString(),
                  canUndo:
                    run.undoneAt === undefined && hasUndo(run) && (await isRunCurrent(ctx, run)),
                  id: run._id,
                  people: run.changes.length,
                  undoneByName: run.undoneByName ?? null,
                }))
            )
          : [],
      tooManyPeople: trip.tooMany,
    };
  },
  returns: v.union(tripRoomsValidator, v.null()),
});

async function loadWritableTrip(ctx: MutationCtx, access: PortalAccess, jobCardId: Id<"jobCards">) {
  const { job, scope } = await requireWritableJob(ctx, access, jobCardId);
  const trip = await loadTripRooms(ctx, job);
  if (trip.tooManyToShow) {
    throw new ConvexError(TOO_MANY_TO_SHOW);
  }
  return { job, scope, trip };
}

async function loadOwnTraveller(ctx: MutationCtx, access: PortalAccess, rawId: string) {
  const travellerId = ctx.db.normalizeId("travellers", rawId);
  const traveller = travellerId ? await ctx.db.get("travellers", travellerId) : null;
  if (!traveller) {
    throw new ConvexError("Traveller not found");
  }
  const loaded = await loadWritableTrip(ctx, access, traveller.jobCardId);
  assertInGroup(loaded.scope, traveller);
  return { ...loaded, traveller };
}

/** The same for a change of the room: only somebody who travels can have one. */
async function loadWritableTraveller(ctx: MutationCtx, access: PortalAccess, rawId: string) {
  const loaded = await loadOwnTraveller(ctx, access, rawId);
  if (!isTravelling(loaded.traveller)) {
    throw new ConvexError(`${loaded.traveller.fullName} is not travelling`);
  }
  return loaded;
}

const savedBy = (access: PortalAccess) => access.authUserId ?? "unknown";

const namesInUse = (trip: TripRooms) =>
  [...trip.roomOf.values()].flatMap(({ place }) => place?.room ?? []);

/** The place in a room that exists, or in a new one with that name or the next free number. */
function placeInRoom(
  trip: TripRooms,
  traveller: Doc<"travellers">,
  room: string | null
): RoomPlace {
  const placeOf = (id: Id<"travellers">) =>
    id === traveller._id ? null : (trip.roomOf.get(id)?.place ?? null);
  const name = room?.trim() ?? "";
  const existing = membersByRoom(trip, placeOf).get(`${groupKey(traveller)}|${roomKey(name)}`);
  if (existing) {
    if (!fitsRoom(existing.kind, [...existing.members, traveller].map(asRoomMember))) {
      throw new ConvexError(`${name} is full`);
    }
    const [member] = existing.members;
    const saved = member && placeOf(member._id)?.room;
    return { by: "staff", kind: existing.kind, room: saved ?? name };
  }
  if (name.length > MAX_ROOM_NAME || resolveRoomCategory(name)) {
    throw new ConvexError("Give the room a short name or a number");
  }
  const others = trip.travellers.flatMap(({ _id }) => placeOf(_id)?.room ?? []);
  if (name && others.some((other) => roomKey(other) === roomKey(name))) {
    throw new ConvexError(`${name} belongs to another group of this trip`);
  }
  const kind = traveller.roomType === "Child with Bed" ? "Twin" : traveller.roomType;
  return { by: "staff", kind, room: name || roomNamer(namesInUse(trip))() };
}

function assertRoomAsSeen(trip: TripRooms, traveller: Doc<"travellers">, seenRoom?: string) {
  const current = trip.roomOf.get(traveller._id)?.place ?? null;
  if (seenRoom !== undefined && roomKey(seenRoom) !== roomKey(current?.room ?? "")) {
    throw new ConvexError(
      `${traveller.fullName} was moved to ${current?.room ?? "no room"} meanwhile. Look again and repeat your change.`
    );
  }
  return current;
}

/** Where somebody was before a move, for `undoMove`. Null: without a room, and nobody decided that. */
const placeBeforeValidator = v.union(
  v.object({
    /** Who had decided about the rooms of these people before the move. */
    decisions: v.optional(v.array(roomDecisionValidator)),
    /** People of the new room whom this move made staff's own choice; an undo gives them back. */
    madeByStaff: v.optional(v.array(v.id("travellers"))),
    placedBy: roomPlacedByValidator,
    room: v.union(v.string(), v.null()),
    /** People of the old room staff had put together with this person, against what is recorded. */
    togetherWith: v.optional(v.array(v.id("travellers"))),
  }),
  v.null()
);

type PlaceBefore = Infer<typeof placeBeforeValidator>;

const placesNow = (trip: TripRooms) => (id: Id<"travellers">) => trip.roomOf.get(id)?.place ?? null;

/** The other people of a room in the group of this person. */
function othersIn(trip: TripRooms, traveller: Doc<"travellers">, room: string | null) {
  const found = room
    ? membersByRoom(trip, placesNow(trip)).get(`${groupKey(traveller)}|${roomKey(room)}`)
    : undefined;
  return (found?.members ?? []).filter(({ _id }) => _id !== traveller._id);
}

/** Refuses a change of a room that was made looking at other people than are in it now. */
function assertPeopleAsSeen(
  room: string,
  now: readonly Doc<"travellers">[],
  seenPeople: readonly string[]
) {
  const seen = new Set(seenPeople);
  if (seen.size !== now.length || !now.every(({ _id }) => seen.has(_id))) {
    const who = now.map(({ fullName }) => fullName).join(", ") || "nobody";
    throw new ConvexError(
      `${room} changed meanwhile. In it now: ${who}. Look again and repeat your change.`
    );
  }
}

/** Which of these people the rules would not put in one room with this person. */
function notMeantFor(
  trip: TripRooms,
  traveller: Doc<"travellers">,
  others: readonly Doc<"travellers">[]
) {
  const rules = rulesOfGroup(trip, groupKey(traveller));
  const all = [traveller, ...others].map(({ _id }) => _id);
  return others
    .map(({ _id }) => _id)
    .filter(
      (id) => !(rules.mayBeWith(id, all) && rules.mayBeWith(traveller._id, [id, traveller._id]))
    );
}

/**
 * Staff put somebody in a room, in a new room, or out of the rooms. From then on no automatic
 * change moves this person or that room. `seenRoom` is the room the screen showed, "" for none.
 */
export const moveToRoom = mutation({
  args: {
    seenRoom: v.optional(v.string()),
    to: v.union(
      v.object({
        kind: v.literal("room"),
        room: v.string(),
        /** Ids of everybody the screen showed in that room, none for an empty one. */
        seenPeople: v.array(v.string()),
      }),
      v.object({ kind: v.literal("newRoom") }),
      v.object({ kind: v.literal("noRoom") })
    ),
    travellerId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    const { job, traveller, trip } = await loadWritableTraveller(ctx, access, args.travellerId);
    const current = assertRoomAsSeen(trip, traveller, args.seenRoom);
    if (args.to.kind === "room" && !args.to.room.trim()) {
      throw new ConvexError("Choose a room");
    }
    if (args.to.kind === "room") {
      assertPeopleAsSeen(
        args.to.room.trim(),
        othersIn(trip, traveller, args.to.room),
        args.to.seenPeople.filter((id) => id !== traveller._id)
      );
    }
    const place: RoomPlace =
      args.to.kind === "noRoom"
        ? { by: "staff", kind: traveller.roomType, room: null }
        : placeInRoom(trip, traveller, args.to.kind === "room" ? args.to.room : null);
    // Staff see who is in the room they choose. Whom the rules would take out again stays, by them.
    const joined = othersIn(trip, traveller, place.room);
    const automatic = joined.filter(({ _id }) => placesNow(trip)(_id)?.by === "automatic");
    const isAutomatic = new Set(automatic);
    const { whoStays } = rulesOfGroup(trip, groupKey(traveller));
    const stay = new Set(
      whoStays({
        byStaff: new Set(
          [traveller, ...joined].filter((one) => !isAutomatic.has(one)).map(({ _id }) => _id)
        ),
        kind: place.kind,
        memberIds: [traveller, ...joined].map(({ _id }) => _id),
      })
    );
    const madeByStaff = automatic.filter(({ _id }) => !stay.has(_id)).map(({ _id }) => _id);
    const wanted = new Map<string, RoomPlace | null>([[traveller._id, place]]);
    for (const id of madeByStaff) {
      const theirs = placesNow(trip)(id);
      wanted.set(id, theirs && { ...theirs, by: "staff" });
    }
    const togetherWith =
      current?.by === "staff"
        ? notMeantFor(trip, traveller, othersIn(trip, traveller, current.room))
        : [];
    const moved = new Set<string>([traveller._id, ...madeByStaff]);
    const decisions = [traveller, ...joined]
      .filter(({ _id }) => moved.has(_id))
      .map(roomDecisionOf);
    const isNews = [traveller, ...joined].some(
      (one) => moved.has(one._id) && isRoomDecisionNews(one)
    );
    const before: PlaceBefore =
      current || madeByStaff.length > 0 || isNews
        ? {
            placedBy: current?.by ?? "automatic",
            room: current?.room ?? null,
            ...propertiesWhen(isNews, () => ({ decisions })),
            ...propertiesWhen(madeByStaff.length > 0, () => ({ madeByStaff })),
            ...propertiesWhen(togetherWith.length > 0, () => ({ togetherWith })),
          }
        : null;
    await saveRooms(ctx, trip, wanted, savedBy(access));
    await requestRoomFill(ctx, job._id);
    await createActivity(ctx, access, {
      action: "room_set",
      entityId: traveller._id,
      entityType: "traveller",
      message: `${traveller.fullName}: ${place.room ? `put in ${place.room}` : "taken out of the rooms"}`,
    });
    return { before, room: place.room };
  },
  returns: v.object({ before: placeBeforeValidator, room: v.union(v.string(), v.null()) }),
});

/**
 * Takes back one move, right after it: `before` is what `moveToRoom` answered, `seenRoom` the room it
 * moved the person to. Refused when the person moved on, or when the old room is full by now or has
 * people in it who may not share with this one.
 */
export const undoMove = mutation({
  args: { before: placeBeforeValidator, seenRoom: v.string(), travellerId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    const { job, traveller, trip } = await loadWritableTraveller(ctx, access, args.travellerId);
    assertRoomAsSeen(trip, traveller, args.seenRoom);
    const { before } = args;
    let place: RoomPlace | null = null;
    if (before?.room) {
      place = { ...placeInRoom(trip, traveller, before.room), by: before.placedBy };
    } else if (before?.placedBy === "staff") {
      place = { by: "staff", kind: traveller.roomType, room: null };
    }
    const wanted = new Map<string, RoomPlace | null>([[traveller._id, place]]);
    const knownTogether = new Set(before?.togetherWith);
    const others = othersIn(trip, traveller, place?.room ?? null);
    if (notMeantFor(trip, traveller, others).some((id) => !knownTogether.has(id))) {
      throw new ConvexError(
        `${place?.room} has other people in it by now, who may not share with ${traveller.fullName}. Choose another room.`
      );
    }
    const alongside = new Set(before?.madeByStaff);
    const mates = othersIn(trip, traveller, args.seenRoom);
    const confirmed = roomLookMark([...mates, traveller]);
    const stayed: string[] = [];
    for (const mate of mates.filter(({ _id }) => alongside.has(_id))) {
      const theirs = placesNow(trip)(mate._id);
      if (mate.roomLookedAt === confirmed) {
        stayed.push(mate.fullName);
      } else if (theirs?.by === "staff") {
        wanted.set(mate._id, { ...theirs, by: "automatic" });
      }
    }
    await saveRooms(ctx, trip, wanted, savedBy(access));
    await restoreRoomDecisions(
      ctx,
      (before?.decisions ?? []).filter(({ id }) => wanted.has(id))
    );
    await requestRoomFill(ctx, job._id);
    await createActivity(ctx, access, {
      action: "room_move_undone",
      entityId: traveller._id,
      entityType: "traveller",
      message: `${traveller.fullName}: put back ${place?.room ? `in ${place.room}` : "without a room"}`,
    });
    return {
      note:
        stayed.length > 0
          ? `${args.seenRoom} was confirmed meanwhile, so ${stayed.join(", ")} ${stayed.length === 1 ? "stays" : "stay"} there.`
          : null,
      room: place?.room ?? null,
    };
  },
  returns: v.object({
    /** A sentence to show: somebody confirmed the room since, so the others in it stay. */
    note: v.union(v.string(), v.null()),
    room: v.union(v.string(), v.null()),
  }),
});

/**
 * Staff say somebody is not travelling, or travelling after all. Who does not travel is left out of
 * every count, step and room; the record, tickets and visa stay as they are. Coming back, somebody
 * whose room was filled meanwhile waits for another one.
 */
export const setTravelling = mutation({
  args: { travellerId: v.string(), travelling: v.boolean() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    const { job, traveller, trip } = await loadOwnTraveller(ctx, access, args.travellerId);
    if (isTravelling(traveller) === args.travelling) {
      return { changed: false, travelling: args.travelling };
    }
    const place = trip.roomOf.get(traveller._id)?.place;
    if (args.travelling && place?.room) {
      // As if they travelled already: the room is checked with them in it before it is theirs again.
      const back = { ...traveller, cancellation: false, lastMinuteDrop: false };
      const withThem = {
        ...trip,
        travellers: trip.travellers.map((one) => (one._id === traveller._id ? back : one)),
      };
      const others = othersIn(trip, traveller, place.room);
      const kind = placesNow(trip)(others[0]?._id ?? traveller._id)?.kind ?? place.kind;
      const isRight =
        fitsRoom(kind, [...others, back].map(asRoomMember)) &&
        (notMeantFor(withThem, back, others).length === 0 ||
          traveller.roomLookedAt === roomLookMark([...others, traveller]));
      if (!isRight) {
        await saveRooms(ctx, trip, new Map([[traveller._id, null]]), savedBy(access));
      }
    }
    await patchWithE2eOwnership(ctx, "travellers", traveller._id, {
      cancellation: !args.travelling,
      ...propertiesWhen(args.travelling, () => ({ lastMinuteDrop: false })),
      updatedAt: Date.now(),
    });
    await scheduleCrmMetricSync(ctx, "travellers", String(traveller._id));
    await createActivity(ctx, access, {
      action: args.travelling ? "travelling_again" : "not_travelling",
      entityId: traveller._id,
      entityType: "traveller",
      message: `${traveller.fullName} is ${args.travelling ? "travelling again" : "not travelling"} on ${job.jobCode}`,
    });
    return { changed: true, travelling: args.travelling };
  },
  returns: v.object({
    /** False when it was so already: somebody else did it, and it is not this press's to take back. */
    changed: v.boolean(),
    travelling: v.boolean(),
  }),
});

/** Staff say a room is right: no automatic change touches it, and To do asks no more about it. */
export const confirmRoom = mutation({
  args: {
    jobCardId: v.string(),
    room: v.string(),
    /** Ids of everybody the screen showed in the room: only they are confirmed. */
    seenPeople: v.array(v.string()),
    travelBatchId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    const { job, members, trip } = await loadRoomAsSeen(ctx, access, args);
    const wanted = new Map<string, RoomPlace | null>();
    for (const { _id } of members) {
      const place = trip.roomOf.get(_id)?.place;
      if (place?.by === "automatic") {
        wanted.set(_id, { ...place, by: "staff" });
      }
    }
    await saveRooms(ctx, trip, wanted, savedBy(access));
    const roomLookedAt = roomLookMark(members);
    const isNews = members.some((member) => member.roomLookedAt !== roomLookedAt);
    if (isNews) {
      await Promise.all(
        members.map((member) =>
          patchWithE2eOwnership(ctx, "travellers", member._id, {
            ...roomSetByStaff(member),
            roomLookedAt,
            roomToLookAt: undefined,
          })
        )
      );
    }
    if (wanted.size > 0 || isNews) {
      await createActivity(ctx, access, {
        action: "room_confirmed",
        entityId: job._id,
        entityType: "jobCard",
        message: `${job.jobCode}: ${args.room.trim()} confirmed`,
      });
    }
    return { people: members.length };
  },
  returns: v.object({ people: v.number() }),
});

/** People one call confirms. Each is read and written, and one call may only touch so many rows. */
const KINDS_AT_ONCE = 500;

/**
 * Staff say the kind of room nobody had recorded is right, for everybody on the trip in one press.
 * A large trip goes in parts: while the answer says `more`, call it again. Stopped half way, the
 * next press goes on with the others.
 */
export const confirmRoomTypes = mutation({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
    if (!jobCardId) {
      throw new ConvexError("Invalid Job Card id");
    }
    const { job, scope } = await requireWritableJob(ctx, access, jobCardId);
    const travellers = await ctx.db
      .query("travellers")
      .withIndex("by_jobCardId_createdAt", (q) => q.eq("jobCardId", job._id))
      .take(ROOM_LOAD_LIMIT + 1);
    if (travellers.length > ROOM_LOAD_LIMIT) {
      throw new ConvexError(TOO_MANY_TO_SHOW);
    }
    const waiting = travellers.filter(
      (traveller) => travellerInGroupScope(scope, traveller) && !isRoomTypeConfirmed(traveller)
    );
    const open = waiting.slice(0, KINDS_AT_ONCE);
    const now = Date.now();
    await Promise.all(
      open.map((traveller) =>
        patchWithE2eOwnership(ctx, "travellers", traveller._id, {
          importedValues: staffValuesAfter(traveller, {}, ["roomType"]),
          notRecordedFields: stillNotRecorded(traveller, { roomType: traveller.roomType }),
          updatedAt: now,
        })
      )
    );
    if (open.length > 0) {
      await createActivity(ctx, access, {
        action: "room_types_confirmed",
        entityId: job._id,
        entityType: "jobCard",
        message: `${job.jobCode}: kind of room confirmed for ${open.length} ${open.length === 1 ? "person" : "people"}`,
      });
    }
    return {
      more: waiting.length > open.length,
      people: open.length,
      travellerIds: open.map(({ _id }) => _id),
    };
  },
  returns: v.object({
    more: v.boolean(),
    people: v.number(),
    /** Whose kind of room this call confirmed. */
    travellerIds: v.array(v.id("travellers")),
  }),
});

/** Kinds a room can have. "Child with Bed" is how one child sleeps, in a room of another kind. */
const wholeRoomKindValidator = v.union(
  v.literal("Single"),
  v.literal("Double"),
  v.literal("Twin"),
  v.literal("Triple"),
  v.literal("Family Room")
);

const kindBeforeValidator = v.object({
  kind: roomTypeValidator,
  people: v.array(
    v.object({
      id: v.id("travellers"),
      placedBy: roomPlacedByValidator,
      roomType: roomTypeValidator,
      roomTypeConfirmed: v.boolean(),
    })
  ),
});

const roomKindArgs = {
  jobCardId: v.string(),
  room: v.string(),
  travelBatchId: v.optional(v.union(v.string(), v.null())),
};

/** A room somebody may change, with the people the screen showed in it. Refused when others are there. */
async function loadRoomAsSeen(
  ctx: MutationCtx,
  access: PortalAccess,
  args: {
    jobCardId: string;
    room: string;
    seenPeople: readonly string[];
    travelBatchId?: string | null;
  }
) {
  const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
  if (!jobCardId) {
    throw new ConvexError("Invalid Job Card id");
  }
  const { job, scope, trip } = await loadWritableTrip(ctx, access, jobCardId);
  assertInGroup(scope, { travelBatchId: args.travelBatchId });
  const found = membersByRoom(trip, placesNow(trip)).get(
    `${args.travelBatchId ?? ""}|${roomKey(args.room)}`
  );
  if (!found) {
    throw new ConvexError(`${args.room.trim()} has nobody in it any more`);
  }
  assertPeopleAsSeen(args.room.trim(), found.members, args.seenPeople);
  return { job, trip, ...found };
}

/** Writes the kind of a room: on the room, and on everybody in it, so every list says the same. */
async function saveRoomKind(
  ctx: MutationCtx,
  trip: TripRooms,
  members: readonly Doc<"travellers">[],
  next: {
    kind: RoomPlace["kind"];
    placedBy: (person: Doc<"travellers">) => RoomPlace["by"];
    roomTypeOf: (person: Doc<"travellers">) => { confirmed: boolean; roomType: RoomPlace["kind"] };
    savedBy: string;
  }
) {
  if (!fitsRoom(next.kind, members.map(asRoomMember))) {
    throw new ConvexError(
      `${members.length} ${members.length === 1 ? "person does" : "people do"} not fit in a ${next.kind} room`
    );
  }
  const wanted = new Map(
    members.map((person) => [
      String(person._id),
      {
        by: next.placedBy(person),
        kind: next.kind,
        room: placesNow(trip)(person._id)?.room ?? null,
      },
    ])
  );
  await saveRooms(ctx, trip, wanted, next.savedBy);
  await Promise.all(
    members.map(async (person) => {
      const { confirmed, roomType } = next.roomTypeOf(person);
      // `saveRooms` may have written the room on them just now, and their search text with it.
      const now = (await ctx.db.get("travellers", person._id)) ?? person;
      const { importedValues } = roomSetByStaff(now);
      if (person.roomType === roomType && isRoomTypeConfirmed(person) === confirmed) {
        await patchWithE2eOwnership(ctx, "travellers", person._id, { importedValues });
        return;
      }
      const others = stillNotRecorded(person, { roomType }) ?? [];
      const notRecordedFields = confirmed ? others : [...others, "roomType" as const];
      await patchWithE2eOwnership(ctx, "travellers", person._id, {
        importedValues,
        listSearchText: buildTravellerListSearchText(
          { ...now, roomType },
          { jobCode: trip.job.jobCode, travelBatchReference: now.travelBatchReference }
        ),
        notRecordedFields: notRecordedFields.length > 0 ? notRecordedFields : undefined,
        roomType,
        updatedAt: Date.now(),
      });
      await markListSearchDirty(ctx, "travellers", String(person._id));
      await scheduleCrmMetricSync(ctx, "travellers", String(person._id));
    })
  );
}

/**
 * Staff say which kind a whole room is. The room and everybody in it say so afterwards, and the room is
 * staff's own choice, as after a move. A child who sleeps in a "Child with Bed" keeps that.
 */
export const setRoomKind = mutation({
  args: {
    ...roomKindArgs,
    kind: wholeRoomKindValidator,
    /** Ids of everybody the screen showed in the room. */
    seenPeople: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    const { job, kind, members, trip } = await loadRoomAsSeen(ctx, access, args);
    const before: Infer<typeof kindBeforeValidator> = {
      kind,
      people: members.map((person) => ({
        id: person._id,
        placedBy: placesNow(trip)(person._id)?.by ?? "staff",
        roomType: person.roomType,
        roomTypeConfirmed: isRoomTypeConfirmed(person),
      })),
    };
    await saveRoomKind(ctx, trip, members, {
      kind: args.kind,
      placedBy: () => "staff",
      roomTypeOf: ({ roomType }) => ({
        confirmed: true,
        roomType: roomType === "Child with Bed" ? roomType : args.kind,
      }),
      savedBy: savedBy(access),
    });
    await requestRoomFill(ctx, job._id);
    await createActivity(ctx, access, {
      action: "room_kind_set",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode}: ${args.room.trim()} is a ${args.kind} room`,
    });
    return { before };
  },
  returns: v.object({ before: kindBeforeValidator }),
});

/** Takes back one `setRoomKind`, right after it. Refused when the kind or the people changed since. */
export const undoRoomKind = mutation({
  args: { ...roomKindArgs, before: kindBeforeValidator, seenKind: wholeRoomKindValidator },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    const earlier = new Map<string, (typeof args.before.people)[number]>(
      args.before.people.map((person) => [person.id, person])
    );
    const { job, kind, members, trip } = await loadRoomAsSeen(ctx, access, {
      ...args,
      seenPeople: [...earlier.keys()],
    });
    if (kind !== args.seenKind) {
      throw new ConvexError(`${args.room.trim()} is a ${kind} room by now. Look again.`);
    }
    await saveRoomKind(ctx, trip, members, {
      kind: args.before.kind,
      placedBy: ({ _id }) => earlier.get(_id)?.placedBy ?? "staff",
      roomTypeOf: (person) => ({
        confirmed: earlier.get(person._id)?.roomTypeConfirmed ?? true,
        roomType: earlier.get(person._id)?.roomType ?? person.roomType,
      }),
      savedBy: savedBy(access),
    });
    await requestRoomFill(ctx, job._id);
    await createActivity(ctx, access, {
      action: "room_kind_undone",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode}: ${args.room.trim()} is a ${args.before.kind} room again`,
    });
    return null;
  },
  returns: v.null(),
});

/** Staff give a person back to the automatic rooms. */
export const letAutomatic = mutation({
  args: { travellerId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    const { job, traveller, trip } = await loadWritableTraveller(ctx, access, args.travellerId);
    const start = await roomFillStart(ctx, job._id, await resolveRoomsSwitch(ctx, Date.now()));
    if (start !== "by_itself") {
      throw new ConvexError(
        start === "off"
          ? "Automatic rooms are switched off"
          : "Fill the rooms of this trip first. Until then the CRM puts nobody in a room."
      );
    }
    if (trip.roomOf.get(traveller._id)?.place?.by === "staff") {
      await saveRooms(ctx, trip, new Map([[traveller._id, null]]), savedBy(access));
      await restoreRoomDecisions(ctx, [{ id: traveller._id, roomTypeNotRecorded: false }]);
      await requestRoomFill(ctx, job._id);
      await createActivity(ctx, access, {
        action: "room_released",
        entityId: traveller._id,
        entityType: "traveller",
        message: `${traveller.fullName}: room left to automatic rooms`,
      });
    }
    return { id: traveller._id };
  },
  returns: v.object({ id: v.id("travellers") }),
});

/**
 * Sets the rooms now, without waiting for the next change. On a trip that waits for it, this is the
 * button: from then on its rooms follow every change, as on any other trip. Any other change of more
 * than 300 people cannot be undone in one press, so the first call only answers `movesWithoutUndo`.
 */
export const fillNow = mutation({
  args: {
    jobCardId: v.string(),
    /** Somebody read that the change is too large to be undone in one press, and wants it. */
    withoutUndo: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
    if (!jobCardId) {
      throw new ConvexError("Invalid Job Card id");
    }
    const { scope } = await requireWritableJob(ctx, access, jobCardId);
    if (scope.kind !== "jobCard") {
      throw new ConvexError("FORBIDDEN");
    }
    if (!(await areRoomsAutomatic(ctx, Date.now()))) {
      throw new ConvexError("Automatic rooms are switched off");
    }
    if (await isBeingUndone(ctx, jobCardId)) {
      throw new ConvexError("The last filling is still being undone. Try again in a moment.");
    }
    if ((await unfinishedRun(ctx, jobCardId))?.isGoingOn) {
      throw new ConvexError("The rooms are being filled now.");
    }
    const isFirst = await startRoomFill(ctx, jobCardId);
    return await fillTrip(
      ctx,
      jobCardId,
      isFirst ? { isFirst } : { asksBeforeLarge: !args.withoutUndo }
    );
  },
  returns: fillResultValidator,
});

type Places = Map<string, RoomPlace | null>;

/** Which people of a run are still where it put them, with the place they had before. */
function placesBefore(trip: TripRooms, run: Doc<"roomFillRuns">) {
  const travelling = new Set<string>(trip.travellers.filter(isTravelling).map(({ _id }) => _id));
  const places: Places = new Map();
  for (const { after, before, travellerId } of run.changes) {
    const now = trip.roomOf.get(travellerId)?.place ?? null;
    const isThere = now?.room === after?.room && now?.by === after?.by;
    if (travelling.has(travellerId) && isThere && before?.by !== "staff") {
      const kind = before?.kind ?? after?.kind ?? "Twin";
      places.set(travellerId, { by: "staff", kind, room: before?.room ?? null });
    }
  }
  return places;
}

/**
 * Who can go back, looking at who is in each room now: its kind, its beds and who may share. A room
 * takes back everybody it had of these people, or nobody, and who cannot go back stays. Somebody who
 * stays can keep another room from being free, so it looks again until nothing changes.
 */
function whoGoesBack(trip: TripRooms, places: Places) {
  const back: Places = new Map(places);
  const rules = new Map<string, ReturnType<typeof rulesOfGroup>>();
  const placeOf = (id: string) =>
    (back.has(id) ? back.get(id) : trip.roomOf.get(id)?.place) ?? null;
  const isRight = ({
    kind,
    members,
  }: {
    kind: RoomPlace["kind"];
    members: Doc<"travellers">[];
  }) => {
    const group = groupKey(members[0]);
    const own = rules.get(group) ?? rulesOfGroup(trip, group);
    rules.set(group, own);
    const ids = members.map(({ _id }) => _id);
    return (
      ids.every((id) => placeOf(id)?.kind === kind) &&
      fitsRoom(kind, members.map(asRoomMember)) &&
      ids.every(
        (id) => own.mayBeWith(id, ids) || !(back.has(id) || placeOf(id)?.by === "automatic")
      )
    );
  };
  for (let isSettled = false; !isSettled; ) {
    isSettled = true;
    for (const room of membersByRoom(trip, placeOf).values()) {
      const returning = room.members.filter(({ _id }) => back.has(_id));
      if (returning.length > 0 && !isRight(room)) {
        isSettled = false;
        for (const { _id } of returning) {
          back.delete(_id);
        }
      }
    }
  }
  return back;
}

/** How long the undo of a first filling may take before the button no longer waits for it. */
const UNDO_LASTS_MS = 60_000;

/** Whether a first filling of this trip, or a room for each, is being undone right now, part by part. */
async function isBeingUndone(ctx: MutationCtx, jobCardId: Id<"jobCards">) {
  const runs = await ctx.db
    .query("roomFillRuns")
    .withIndex("by_jobCardId_and_createdAt", (q) => q.eq("jobCardId", jobCardId))
    .order("desc")
    .take(RUNS_SHOWN);
  return runs.some(({ undoingUntil }) => (undoingUntil ?? 0) > Date.now());
}

/**
 * Undoes a first filling: takes everybody the CRM put in a room out of it, a guest who came later too,
 * one part at a time. It puts nobody anywhere, and whom staff placed stays.
 */
async function emptyPart(
  ctx: MutationCtx,
  trip: TripRooms,
  run: Doc<"roomFillRuns">,
  savedByWhom: string
) {
  const out = new Map(
    trip.travellers
      .filter(({ _id }) => {
        const place = trip.roomOf.get(_id)?.place;
        return place?.by === "automatic" && place.room;
      })
      .map(({ _id }) => [String(_id), null] as const)
  );
  pauseRoomFillRequests(ctx);
  const { isAll, part } = firstPart(trip, out);
  await saveRooms(ctx, trip, part, savedByWhom);
  await ctx.db.patch("roomFillRuns", run._id, {
    undoingUntil: isAll ? undefined : Date.now() + UNDO_LASTS_MS,
  });
  if (!isAll) {
    await ctx.scheduler.runAfter(0, internal.crm.rooms.undoNextPart, {
      runId: run._id,
      savedBy: savedByWhom,
    });
  }
  return out.size;
}

/**
 * The next part of the undo of a first filling. It looks again at who is still in a room by the CRM.
 * One that comes so late that somebody filled the trip again meanwhile leaves the new filling alone.
 */
export const undoNextPart = internalMutation({
  args: { runId: v.id("roomFillRuns"), savedBy: v.string() },
  handler: async (ctx, args) => {
    const run = await ctx.db.get("roomFillRuns", args.runId);
    const job = run && (await ctx.db.get("jobCards", run.jobCardId));
    if (!(run && job)) {
      return null;
    }
    if (await isWaitingForPress(ctx, job._id)) {
      await emptyPart(ctx, await loadTripRooms(ctx, job), run, args.savedBy);
    } else {
      await ctx.db.patch("roomFillRuns", run._id, { undoingUntil: undefined });
    }
    return null;
  },
  returns: v.null(),
});

/**
 * Puts the people of one automatic change back where they were, in one step. They count as set by
 * staff after it, or the next automatic change would do the same again. Who was moved since stays, and
 * so does who cannot go back; `stayed` names those. The first filling of a trip that waited for its
 * button is undone at any size, with everybody the CRM placed since: the trip waits again.
 */
export const undoRun = mutation({
  args: { runId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    const runId = ctx.db.normalizeId("roomFillRuns", args.runId);
    const run = runId ? await ctx.db.get("roomFillRuns", runId) : null;
    if (!run || run.byStaff) {
      throw new ConvexError("Room change not found");
    }
    const { job, scope, trip } = await loadWritableTrip(ctx, access, run.jobCardId);
    if (scope.kind !== "jobCard") {
      throw new ConvexError("FORBIDDEN");
    }
    if (run.undoneAt !== undefined) {
      throw new ConvexError("This room change is undone already");
    }
    if (!(await isRunCurrent(ctx, run))) {
      throw new ConvexError("The filling this change came after is undone already");
    }
    if (!hasUndo(run)) {
      throw new ConvexError(
        `This moved ${run.changes.length} people and cannot be undone in one press. Move people one by one instead.`
      );
    }
    let undone = 0;
    let stayed: string[] = [];
    if (run.isFirst) {
      await waitForRoomFill(ctx, job._id);
      undone = await emptyPart(ctx, trip, run, savedBy(access));
    } else {
      const places = placesBefore(trip, run);
      const back = whoGoesBack(trip, places);
      stayed = trip.travellers
        .filter(({ _id }) => places.has(_id) && !back.has(_id))
        .map(({ fullName }) => fullName);
      if (back.size === 0 && stayed.length > 0) {
        throw new ConvexError(
          "Nobody can go back: others are in these rooms by now. Move people one by one instead."
        );
      }
      pauseRoomFillRequests(ctx);
      await saveRooms(ctx, trip, back, savedBy(access));
      undone = back.size;
    }
    await ctx.db.patch("roomFillRuns", run._id, {
      fillingUntil: undefined,
      undoneAt: Date.now(),
      undoneByName: access.name || access.email || "",
    });
    await createActivity(ctx, access, {
      action: "rooms_undone",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode}: automatic room change undone for ${undone} ${undone === 1 ? "person" : "people"}`,
    });
    return { kept: Math.max(0, run.changes.length - undone), stayed, undone };
  },
  returns: v.object({
    /** People of the change who are not put back: `stayed`, and who was moved since. */
    kept: v.number(),
    /** Names of those who could not go back, because of who is in their old room now. */
    stayed: v.array(v.string()),
    undone: v.number(),
  }),
});

/** A press of `giveRoomEach` that has more people to come. The next call goes on with it. */
const ROOM_EACH_LASTS_MS = 60_000;

async function openRoomEach(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  travelBatchId: Id<"travelBatches"> | undefined
) {
  const runs = await ctx.db
    .query("roomFillRuns")
    .withIndex("by_jobCardId_and_createdAt", (q) => q.eq("jobCardId", jobCardId))
    .order("desc")
    .take(RUNS_SHOWN);
  return (
    runs.find(
      ({ byStaff, fillingUntil, undoneAt }) =>
        byStaff?.travelBatchId === travelBatchId &&
        byStaff !== undefined &&
        fillingUntil !== undefined &&
        undoneAt === undefined
    ) ?? null
  );
}

/**
 * The press this call goes on with, or null for a new one. The id comes from the browser, so it has to be
 * of this trip and this group. While the rooms of an earlier press are still being taken back, nothing new
 * is given: the way back would take it along.
 */
async function pressOf(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  travelBatchId: Id<"travelBatches"> | undefined,
  rawId: string | undefined
) {
  if (await isBeingUndone(ctx, jobCardId)) {
    throw new ConvexError(
      "The rooms of the last press are still being taken back. Try again in a moment."
    );
  }
  if (rawId === undefined) {
    return await openRoomEach(ctx, jobCardId, travelBatchId);
  }
  const id = ctx.db.normalizeId("roomFillRuns", rawId);
  const run = id ? await ctx.db.get("roomFillRuns", id) : null;
  if (!run?.byStaff || run.jobCardId !== jobCardId || run.byStaff.travelBatchId !== travelBatchId) {
    throw new ConvexError("Room change not found");
  }
  if (run.undoneAt !== undefined) {
    throw new ConvexError("Somebody took these rooms back meanwhile. Look again.");
  }
  return run;
}

/**
 * Staff give everybody of a group who waits a room of their own. One change, whatever its size, so that
 * one press takes it back (`takeBackRoomEach`). A large group goes in parts: call it again with the same
 * people and the `runId` of the first answer while `more` is true. One that stopped half way is gone on
 * with by the next press. Only for a group that has a hotel, once its rooms were filled.
 */
export const giveRoomEach = mutation({
  args: {
    jobCardId: v.string(),
    /** Of the first answer, for the parts after it. */
    runId: v.optional(v.string()),
    travelBatchId: v.union(v.string(), v.null()),
    /** Everybody the screen showed without a room. Who has one by now is left alone. */
    travellerIds: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
    if (!jobCardId) {
      throw new ConvexError("Invalid Job Card id");
    }
    const { job, scope, trip } = await loadWritableTrip(ctx, access, jobCardId);
    const travelBatchId =
      (args.travelBatchId && ctx.db.normalizeId("travelBatches", args.travelBatchId)) || undefined;
    assertInGroup(scope, { travelBatchId });
    const group = groupKey({ travelBatchId });
    if (hotelsOfGroup(trip, group).length === 0) {
      throw new ConvexError("Add the hotel first. Then the rooms can be given.");
    }
    if (
      (await roomFillStart(ctx, job._id, await resolveRoomsSwitch(ctx, Date.now()))) === "waits"
    ) {
      throw new ConvexError("Fill the rooms of this trip first. Then give the others a room each.");
    }
    const run = await pressOf(ctx, job._id, travelBatchId, args.runId);
    const seen = new Set(args.travellerIds);
    const waiting = trip.travellers.filter(
      (traveller) =>
        seen.has(traveller._id) &&
        groupKey(traveller) === group &&
        isTravelling(traveller) &&
        !placesNow(trip)(traveller._id)?.room
    );
    const part = waiting.slice(0, roomPart.people);
    const nextName = roomNamer(namesInUse(trip));
    const wanted = new Map<string, RoomPlace | null>(
      part.map(({ _id, roomType }) => [
        _id,
        {
          by: "staff",
          kind: roomType === "Child with Bed" ? "Twin" : roomType,
          room: nextName(),
        },
      ])
    );
    const changes = await saveRooms(ctx, trip, wanted, savedBy(access));
    const more = waiting.length > part.length;
    const fillingUntil = more ? Date.now() + ROOM_EACH_LASTS_MS : undefined;
    const all = [...(run?.changes ?? []), ...changes];
    if (run) {
      await ctx.db.patch("roomFillRuns", run._id, { changes: all, fillingUntil });
    }
    const runId =
      run?._id ??
      (changes.length > 0
        ? await ctx.db.insert("roomFillRuns", {
            byStaff: { name: access.name || access.email || "", travelBatchId },
            changes,
            createdAt: Date.now(),
            fillingUntil,
            jobCardId: job._id,
          })
        : null);
    if (changes.length > 0) {
      await requestRoomFill(ctx, job._id);
      await createActivity(ctx, access, {
        action: "rooms_given_each",
        entityId: job._id,
        entityType: "jobCard",
        message: `${job.jobCode}: a room each for ${changes.length} ${changes.length === 1 ? "person" : "people"}`,
      });
    }
    return { more, people: changes.length, runId };
  },
  returns: v.object({
    more: v.boolean(),
    /** Given a room by this call. */
    people: v.number(),
    /** Null when everybody had a room already. */
    runId: v.union(v.id("roomFillRuns"), v.null()),
  }),
});

/**
 * One part of taking a press back: who is still alone in the room it gave goes back to waiting. `left`
 * are those no part has come to yet: whoever went back and was given a room again since keeps it.
 */
async function takeBackPart(
  ctx: MutationCtx,
  trip: TripRooms,
  run: Doc<"roomFillRuns">,
  { left, savedByWhom }: { left?: ReadonlySet<string>; savedByWhom: string }
) {
  const still = stillAlone(trip, run).filter(({ travellerId }) => left?.has(travellerId) ?? true);
  const part = still.slice(0, roomPart.people);
  const isAll = part.length === still.length;
  await saveRooms(
    ctx,
    trip,
    new Map(part.map(({ before, travellerId }) => [String(travellerId), before])),
    savedByWhom
  );
  await ctx.db.patch("roomFillRuns", run._id, {
    undoingUntil: isAll ? undefined : Date.now() + UNDO_LASTS_MS,
  });
  if (isAll) {
    await requestRoomFill(ctx, run.jobCardId);
  } else {
    await ctx.scheduler.runAfter(0, internal.crm.rooms.takeBackNextPart, {
      left: still.slice(part.length).map(({ travellerId }) => travellerId),
      runId: run._id,
      savedBy: savedByWhom,
    });
  }
  return still.length;
}

/** The next part of a large one. It looks again at who is still alone in their room. */
export const takeBackNextPart = internalMutation({
  args: {
    left: v.array(v.id("travellers")),
    runId: v.id("roomFillRuns"),
    savedBy: v.string(),
  },
  handler: async (ctx, args) => {
    const run = await ctx.db.get("roomFillRuns", args.runId);
    const job = run && (await ctx.db.get("jobCards", run.jobCardId));
    if (run && job) {
      await takeBackPart(ctx, await loadTripRooms(ctx, job), run, {
        left: new Set(args.left),
        savedByWhom: args.savedBy,
      });
    }
    return null;
  },
  returns: v.null(),
});

/**
 * Takes back one press of `giveRoomEach`, at any size: everybody waits again as before it. Who was moved
 * since, whose room got another kind, or who shares it by now, stays.
 */
export const takeBackRoomEach = mutation({
  args: { runId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    const runId = ctx.db.normalizeId("roomFillRuns", args.runId);
    const run = runId ? await ctx.db.get("roomFillRuns", runId) : null;
    if (!run?.byStaff) {
      throw new ConvexError("Room change not found");
    }
    const { job, scope, trip } = await loadWritableTrip(ctx, access, run.jobCardId);
    assertInGroup(scope, { travelBatchId: run.byStaff.travelBatchId });
    if (run.undoneAt !== undefined) {
      throw new ConvexError("These rooms are taken back already");
    }
    const people = await takeBackPart(ctx, trip, run, { savedByWhom: savedBy(access) });
    await ctx.db.patch("roomFillRuns", run._id, {
      fillingUntil: undefined,
      undoneAt: Date.now(),
      undoneByName: access.name || access.email || "",
    });
    await createActivity(ctx, access, {
      action: "rooms_each_undone",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode}: a room each taken back for ${people} ${people === 1 ? "person" : "people"}`,
    });
    return { kept: run.changes.length - people, people };
  },
  returns: v.object({
    /** People of the press who stay where they are now. */
    kept: v.number(),
    people: v.number(),
  }),
});
