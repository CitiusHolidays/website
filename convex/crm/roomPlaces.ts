import { type Infer, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { SET_BY_STAFF } from "../lib/keyedHashFormat";
import { propertiesWhen } from "../lib/runtimeValues";
import { scheduleCrmMetricSyncBatch } from "./financeMetricSync";
import { roomsOfPeople } from "./hotelTexts";
import { choose, hasChoice, withChangeMarks } from "./lib/changeMarks";
import { patchWithE2eOwnership } from "./lib/e2eOwnership";
import { hotelTextsAmong } from "./lib/hotelText";
import { stillNotRecorded } from "./lib/notRecordedFields";
import { recordedSex } from "./lib/recordedSex";
import { roomPart } from "./lib/roomPart";
import {
  fitsRoom,
  planRooms,
  ROOM_BEDS,
  type RoomPerson,
  type RoomPlace,
  type RoomPlan,
  roomRulesOf,
} from "./lib/roomPlan";
import { roomKey, roomText, writtenRoom } from "./lib/roomText";
import { textMark } from "./lib/textMark";
import { isTravelling } from "./lib/travellerCounting";
import { buildTravellerListSearchText, markListSearchDirty } from "./listSearch";
import { areRoomsAutomatic } from "./roomFillStart";
import { staffValuesAfter } from "./staffValues";
import { nameVariants, normalizePersonName } from "./travellerGuardianPolicy";
import { guardianIdsOf, toGuardianCandidate } from "./travellerGuardians";
import { syncTravellerCounts } from "./tripCounts";

/**
 * The rooms of a trip as they are stored: one `roomingListEntries` row per person with the room and
 * who chose it, and the same room written on the traveller, where every list and sheet reads it. A
 * room typed on the traveller by hand counts as staff's, and wins over the row.
 */

/** People of one trip whose rooms the CRM fills by itself (`tripStepsScale` measures it). */
export const ROOM_TRIP_LIMIT = 2000;
/** Above that, rooms are still shown and people moved by hand, up to as many as one read holds. */
export const ROOM_LOAD_LIMIT = 5000;
/** `createdBy` of a room nobody on the staff chose. */
export const AUTOMATIC_SAVER = "system";
/** The figures take at most this many changed people in one message. */
const METRIC_BATCH = 50;

export interface TravellerRoom {
  entry: Doc<"roomingListEntries"> | null;
  /** The room is from before a move to another travel batch, so it is none. */
  isStale: boolean;
  /** Typed on the traveller, not given here. Left exactly as it was typed. */
  isTyped: boolean;
  place: RoomPlace | null;
}

export interface TripRooms {
  hotels: Doc<"hotels">[];
  /** Whether the text somebody has for a room is the name of a hotel (`lib/hotelText`). */
  isHotelText: (traveller: Doc<"travellers">) => boolean;
  job: Doc<"jobCards">;
  roomOf: Map<string, TravellerRoom>;
  /** More than the CRM fills by itself. */
  tooMany: boolean;
  /** More than one read holds, so `travellers` is not everybody. */
  tooManyToShow: boolean;
  /** Everybody, also those who cancelled, in the order they were added. */
  travellers: Doc<"travellers">[];
}

export type RoomChange = Doc<"roomFillRuns">["changes"][number];

export const groupKey = (row: { travelBatchId?: Id<"travelBatches"> | null }) =>
  row.travelBatchId ?? "";

function roomOfTraveller(
  traveller: Doc<"travellers">,
  entry: Doc<"roomingListEntries"> | null,
  {
    isHotelText,
    sameRoom,
  }: {
    isHotelText: boolean;
    sameRoom: (room: string) => Pick<RoomPlace, "kind" | "room"> | undefined;
  }
): TravellerRoom {
  const written = isHotelText ? null : writtenRoom(traveller);
  const own = entry?.roomNumber;
  const typed = (room: string): TravellerRoom => {
    const same = sameRoom(room);
    const place = { by: "staff" as const, kind: same?.kind ?? traveller.roomType };
    return { entry, isStale: false, isTyped: true, place: { ...place, room: same?.room ?? room } };
  };
  if (entry && own && groupKey(entry) !== groupKey(traveller)) {
    const isTyped = written !== null && roomKey(written) !== roomKey(own);
    return isTyped ? typed(written) : { entry, isStale: true, isTyped: false, place: null };
  }
  if (entry && own) {
    if (written !== null && roomKey(written) !== roomKey(own)) {
      return typed(written);
    }
    const by = entry.placedBy ?? "staff";
    // Emptied by hand: staff took this person out. An import writes the kind of room instead.
    const emptied = written === null && !traveller.hotelAllocation?.trim();
    return {
      entry,
      isStale: false,
      isTyped: false,
      place: emptied
        ? { by: "staff", kind: entry.roomType, room: null }
        : { by, kind: entry.roomType, room: own },
    };
  }
  if (written !== null) {
    return typed(written);
  }
  return {
    entry,
    isStale: false,
    isTyped: false,
    place: entry?.placedBy === "staff" ? { by: "staff", kind: entry.roomType, room: null } : null,
  };
}

/** How many of these people travel and have a room, given in the CRM or only typed on the person. */
export function countWithRoom({
  entries,
  hotels,
  people,
  travellers,
}: {
  entries: readonly Doc<"roomingListEntries">[];
  hotels: readonly Doc<"hotels">[];
  /** Those to count, out of `travellers`: everybody of the trip. */
  people: readonly Doc<"travellers">[];
  travellers: readonly Doc<"travellers">[];
}) {
  const entryOf = new Map(entries.map((entry) => [entry.travellerId, entry]));
  const isHotelText = hotelTextsAmong(travellers.filter(isTravelling), hotels);
  return people.filter((person) => {
    const { place } = roomOfTraveller(person, entryOf.get(person._id) ?? null, {
      isHotelText: isHotelText(person),
      sameRoom: () => undefined,
    });
    return isTravelling(person) && Boolean(place?.room);
  }).length;
}

export async function loadTripRooms(ctx: QueryCtx, job: Doc<"jobCards">): Promise<TripRooms> {
  const [travellers, entries, hotels] = await Promise.all([
    ctx.db
      .query("travellers")
      .withIndex("by_jobCardId_createdAt", (q) => q.eq("jobCardId", job._id))
      .take(ROOM_LOAD_LIMIT + 1),
    ctx.db
      .query("roomingListEntries")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
      .take(ROOM_LOAD_LIMIT + ROOM_TRIP_LIMIT),
    ctx.db
      .query("hotels")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
      .take(100),
  ]);
  const entryOf = new Map<string, Doc<"roomingListEntries">>();
  const given = new Map<string, Pick<RoomPlace, "kind" | "room">>();
  for (const entry of entries) {
    if (entry.travellerId && !entryOf.has(entry.travellerId)) {
      entryOf.set(entry.travellerId, entry);
      if (entry.roomNumber) {
        given.set(`${groupKey(entry)}|${roomKey(entry.roomNumber)}`, {
          kind: entry.roomType,
          room: entry.roomNumber,
        });
      }
    }
  }
  const isHotelText = hotelTextsAmong(travellers.filter(isTravelling), hotels);
  return {
    hotels,
    isHotelText,
    job,
    roomOf: new Map(
      travellers.map((traveller) => [
        traveller._id,
        roomOfTraveller(traveller, entryOf.get(traveller._id) ?? null, {
          isHotelText: isHotelText(traveller),
          sameRoom: (room) => given.get(`${groupKey(traveller)}|${roomKey(room)}`),
        }),
      ])
    ),
    tooMany: travellers.length > ROOM_TRIP_LIMIT,
    tooManyToShow: travellers.length > ROOM_LOAD_LIMIT,
    travellers,
  };
}

export const hotelsOfGroup = (trip: TripRooms, group: string) =>
  trip.hotels.filter((hotel) => !hotel.travelBatchId || groupKey(hotel) === group);

const NAME_SEPARATORS = /[,;&/\n+]|\band\b/i;
const SEXES = { F: "women", M: "men" } as const;

function genderOf(traveller: Doc<"travellers">): RoomPerson["gender"] {
  const sex = recordedSex(traveller.gender);
  return sex && SEXES[sex];
}

/** The people of one group as the room plan sees them. A name counts when it is exactly one of them. */
function peopleOfGroup(trip: TripRooms, group: string): RoomPerson[] {
  const travellers = trip.travellers.filter(
    (traveller) => isTravelling(traveller) && groupKey(traveller) === group
  );
  const byName = new Map<string, Set<string>>();
  for (const traveller of travellers) {
    for (const name of nameVariants(toGuardianCandidate(traveller))) {
      byName.set(name, (byName.get(name) ?? new Set()).add(traveller._id));
    }
  }
  const named = (text: string | undefined, self: string) =>
    (text ?? "").split(NAME_SEPARATORS).flatMap((part) => {
      const ids = [...(byName.get(normalizePersonName(part)) ?? [])];
      return ids.length === 1 && ids[0] !== self ? ids : [];
    });
  return travellers.map((traveller) => ({
    companionIds: named(traveller.guestCompanions, traveller._id),
    gender: genderOf(traveller),
    guardianIds: traveller.isMinor === true ? guardianIdsOf(traveller) : [],
    id: traveller._id,
    isMinor: traveller.isMinor,
    roomType: traveller.roomType,
    sharesWithIds: named(trip.roomOf.get(traveller._id)?.entry?.sharingWith, traveller._id),
  }));
}

/** What the room rules say for one group, from the rooms as they are. */
export function planGroup(trip: TripRooms, group: string): RoomPlan {
  const people = peopleOfGroup(trip, group);
  const places = new Map(
    people.flatMap(({ id }) => {
      const place = trip.roomOf.get(id)?.place;
      return place ? [[id, place] as const] : [];
    })
  );
  return planRooms(people, places);
}

/** The one person of a room who sleeps on the extra bed, if any. */
export function extraBedIn(members: readonly Doc<"travellers">[], room: RoomPlace["kind"]) {
  if (members.length <= ROOM_BEDS[room] || !fitsRoom(room, members.map(asRoomMember))) {
    return null;
  }
  const ids = new Set(members.map(({ _id }) => _id));
  const children = members.filter(
    (member) => member.isMinor === true && guardianIdsOf(member).some((id) => ids.has(id))
  );
  return children.pop()?._id ?? null;
}

export const asRoomMember = (traveller: Doc<"travellers">): RoomPerson => ({
  companionIds: [],
  gender: genderOf(traveller),
  guardianIds: guardianIdsOf(traveller),
  id: traveller._id,
  isMinor: traveller.isMinor,
  roomType: traveller.roomType,
  sharesWithIds: [],
});

/** A place as a mark holds it (`lib/changeMarks`): who chose it, the kind and the room. */
export const placeKey = (place: RoomPlace | null) =>
  place ? [place.by, place.kind, roomKey(place.room ?? "")].join("|") : "";
/** The kind of room in such a text. */
export const kindInPlaceKey = (key: string) => key.split("|")[1];

const isSamePlace = (left: RoomPlace | null, right: RoomPlace | null) =>
  left?.room === right?.room && left?.by === right?.by && left?.kind === right?.kind;

/** Who is in which room of a group, once the wanted changes are made. */
export function membersByRoom(
  trip: TripRooms,
  placeOf: (travellerId: Id<"travellers">) => RoomPlace | null
) {
  const rooms = new Map<string, { kind: RoomPlace["kind"]; members: Doc<"travellers">[] }>();
  for (const traveller of trip.travellers) {
    const place = placeOf(traveller._id);
    if (place?.room && isTravelling(traveller)) {
      const key = `${groupKey(traveller)}|${roomKey(place.room)}`;
      const room = rooms.get(key) ?? { kind: place.kind, members: [] };
      room.members.push(traveller);
      rooms.set(key, room);
    }
  }
  return rooms;
}

interface PlaceFields {
  extraBed: boolean;
  hotelId: Id<"hotels"> | undefined;
  savedBy: string;
}
const NO_ROOM: PlaceFields = { extraBed: false, hotelId: undefined, savedBy: "" };

async function saveEntry(
  ctx: MutationCtx,
  {
    entry,
    place,
    traveller,
  }: {
    entry: Doc<"roomingListEntries"> | null;
    place: RoomPlace | null;
    traveller: Doc<"travellers">;
  },
  fields: PlaceFields
) {
  const now = Date.now();
  if (!place) {
    if (entry?.sharingWith || entry?.notes) {
      await ctx.db.patch("roomingListEntries", entry._id, {
        extraBed: undefined,
        hotelId: undefined,
        placedBy: undefined,
        roomNumber: undefined,
        updatedAt: now,
      });
    } else if (entry) {
      await ctx.db.delete("roomingListEntries", entry._id);
    }
    return;
  }
  const row = {
    extraBed: fields.extraBed || undefined,
    hotelId: fields.hotelId,
    placedBy: place.by,
    roomNumber: place.room ?? undefined,
    roomType: place.kind,
    travelBatchId: traveller.travelBatchId,
    updatedAt: now,
  };
  if (entry) {
    await ctx.db.patch("roomingListEntries", entry._id, row);
  } else {
    await ctx.db.insert("roomingListEntries", {
      ...row,
      createdAt: now,
      createdBy: fields.savedBy,
      jobCardId: traveller.jobCardId,
      travellerId: traveller._id,
    });
  }
}

/**
 * Staff who put somebody in a room, or keep them there, decide about the room and its kind. A sheet that
 * says another kind would leave, say, two Singles in one Twin.
 */
export const roomSetByStaff = (traveller: Doc<"travellers">) => ({
  importedValues: staffValuesAfter(traveller, {}, ["hotelAllocation", "roomType"]),
  // A stand-in counts as empty for a sheet, so a kind staff decided about is none any more (ADR 0023).
  notRecordedFields: stillNotRecorded(traveller, { roomType: traveller.roomType }),
});

/** What a traveller row says of who decided about the room and its kind, to put it back with an undo. */
export const roomDecisionValidator = v.object({
  hotelAllocation: v.optional(v.string()),
  id: v.id("travellers"),
  roomType: v.optional(v.string()),
  roomTypeNotRecorded: v.boolean(),
});
type RoomDecision = Infer<typeof roomDecisionValidator>;

export const roomDecisionOf = ({
  _id: id,
  importedValues,
  notRecordedFields,
}: Doc<"travellers">): RoomDecision => ({
  hotelAllocation: importedValues?.hotelAllocation,
  id,
  roomType: importedValues?.roomType,
  roomTypeNotRecorded: notRecordedFields?.includes("roomType") ?? false,
});

/** Whether something of this person's room is a sheet's or a stand-in, which a move makes staff's. */
export function isRoomDecisionNews(traveller: Doc<"travellers">) {
  const { hotelAllocation, roomType, roomTypeNotRecorded } = roomDecisionOf(traveller);
  return (
    roomTypeNotRecorded ||
    [hotelAllocation, roomType].some((mark) => mark !== undefined && mark !== SET_BY_STAFF)
  );
}

/**
 * Takes back that staff decided about the room of these people: what a sheet wrote is the sheet's
 * again, and a stand-in is one again. A plain write, because the shared one keeps staff's marks.
 */
export async function restoreRoomDecisions(ctx: MutationCtx, decisions: readonly RoomDecision[]) {
  await Promise.all(
    decisions.map(async ({ hotelAllocation, id, roomType, roomTypeNotRecorded }) => {
      const traveller = await ctx.db.get("travellers", id);
      if (!traveller) {
        return;
      }
      const { hotelAllocation: _room, roomType: _kind, ...others } = traveller.importedValues ?? {};
      const recorded = stillNotRecorded(traveller, { roomType: traveller.roomType }) ?? [];
      const notRecorded = roomTypeNotRecorded ? [...recorded, "roomType" as const] : recorded;
      const patch = {
        importedValues: {
          ...others,
          ...propertiesWhen(hotelAllocation, () => ({ hotelAllocation })),
          ...propertiesWhen(roomType, () => ({ roomType })),
        },
        notRecordedFields: notRecorded.length > 0 ? notRecorded : undefined,
      };
      choose(ctx, id, "roomType");
      await ctx.db.patch("travellers", id, withChangeMarks(ctx, traveller, patch));
      await syncTravellerCounts(ctx, id);
    })
  );
}

/**
 * Writes the room on the traveller the way a traveller edit does: search text and figures follow.
 * An automatic room is no edit, so it leaves `updatedAt`: taking back the passport that made
 * somebody asks whether staff changed them since.
 */
async function writeRoomText(
  ctx: MutationCtx,
  job: Doc<"jobCards">,
  traveller: Doc<"travellers">,
  {
    byStaff,
    hotelAllocation,
    isTheirRoom,
  }: { byStaff: boolean; hotelAllocation: string; isTheirRoom: boolean }
) {
  await patchWithE2eOwnership(ctx, "travellers", traveller._id, {
    hotelAllocation,
    ...propertiesWhen(isTheirRoom, () => roomSetByStaff(traveller)),
    listSearchText: buildTravellerListSearchText(
      { ...traveller, hotelAllocation },
      { jobCode: job.jobCode, travelBatchReference: traveller.travelBatchReference }
    ),
    ...propertiesWhen(byStaff, () => ({ updatedAt: Date.now() })),
  });
  await markListSearchDirty(ctx, "travellers", String(traveller._id));
}

const markOf = (ctx: QueryCtx, travellerId: Id<"travellers">) =>
  ctx.db
    .query("travellerCountMarks")
    .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
    .unique();

/** Keeps the name of the hotel a room takes the place of, so that it is there again without the room. */
async function keepTextBefore(ctx: MutationCtx, traveller: Doc<"travellers">) {
  const mark = await markOf(ctx, traveller._id);
  if (mark) {
    await ctx.db.patch("travellerCountMarks", mark._id, {
      textBeforeRoom: traveller.hotelAllocation,
    });
  }
}

/** What a traveller had for a room before the CRM gave them one: the name of a hotel, or nothing. */
const textBefore = async (ctx: MutationCtx, travellerId: Id<"travellers"> | null) =>
  (travellerId && (await markOf(ctx, travellerId))?.textBeforeRoom) || "";

/** Whether the stored row already says all of this. */
function isSaved(
  { entry }: TravellerRoom,
  place: RoomPlace | null,
  { extraBed, traveller }: { extraBed: boolean; traveller: Doc<"travellers"> }
) {
  if (!entry) {
    return place === null;
  }
  return (
    entry.placedBy === place?.by &&
    entry.roomNumber === (place?.room ?? undefined) &&
    (entry.extraBed ?? false) === extraBed &&
    (place === null || groupKey(entry) === groupKey(traveller))
  );
}

/**
 * Whoever changes group leaves the room there behind, in the same write: the place given here, and a room
 * written on the traveller, which would make it staff's room in the new group. The name of a hotel stays.
 * `patch` is the change of the traveller; the answer belongs into it.
 */
export async function leaveRoomOfGroup(
  ctx: MutationCtx,
  traveller: Doc<"travellers">,
  patch: Partial<Doc<"travellers">>
): Promise<Pick<Partial<Doc<"travellers">>, "hotelAllocation">> {
  if (!("travelBatchId" in patch) || groupKey(patch) === groupKey(traveller)) {
    return {};
  }
  const entry = await ctx.db
    .query("roomingListEntries")
    .withIndex("by_travellerId", (q) => q.eq("travellerId", traveller._id))
    .first();
  if (entry?.roomNumber) {
    await saveEntry(ctx, { entry, place: null, traveller }, NO_ROOM);
  }
  const rooms = await roomsOfPeople(ctx, [traveller]);
  return patch.hotelAllocation === undefined && rooms.get(traveller._id)
    ? { hotelAllocation: await textBefore(ctx, traveller._id) }
    : {};
}

const allOf = (members: readonly Doc<"travellers">[]) => members.map(({ _id }) => _id);

/** A mark of who is in a room, which stands for "staff looked at these people together". */
export const roomLookMark = (members: readonly Doc<"travellers">[]) =>
  textMark(
    allOf(members)
      .sort((left, right) => left.localeCompare(right))
      .join(" ")
  );

/** The rules for the people of one group, in the state the trip was loaded in. */
export const rulesOfGroup = (trip: TripRooms, group: string) =>
  roomRulesOf(peopleOfGroup(trip, group));

type WantedPlaces = ReadonlyMap<string, RoomPlace | null>;

interface RoomPart {
  /** Nothing is left for another part. */
  isAll: boolean;
  part: WantedPlaces;
  /** Everybody the whole change moves. */
  people: number;
}

/** The people somebody decided about who are not where they should be yet. */
function stillToMove(trip: TripRooms, wanted: WantedPlaces) {
  return [...wanted].filter(([id, place]) => {
    const now = trip.roomOf.get(id);
    return now?.isStale || !isSamePlace(now?.place ?? null, place);
  });
}

/** People by the key of the room `placeOf` names for them; those without one are left out. */
function peopleByRoom(
  trip: TripRooms,
  ids: Iterable<string>,
  placeOf: (id: string) => RoomPlace | null | undefined
) {
  const groups = new Map(trip.travellers.map((row) => [String(row._id), groupKey(row)]));
  const rooms = new Map<string, string[]>();
  for (const id of ids) {
    const room = placeOf(id)?.room;
    if (room) {
      const key = `${groups.get(id)}|${roomKey(room)}`;
      rooms.set(key, [...(rooms.get(key) ?? []), id]);
    }
  }
  return rooms;
}

/**
 * The first part of a large change: whole rooms, up to `roomPart` people. Whoever is automatically in
 * one of these rooms now and belongs elsewhere leaves it with this part, so that no room holds people
 * of the old and the new plan together. Until a later part such a person has no room.
 */
export function firstPart(trip: TripRooms, wanted: WantedPlaces): RoomPart {
  const moving = stillToMove(trip, wanted);
  if (moving.length <= roomPart.people) {
    return { isAll: true, part: wanted, people: moving.length };
  }
  // Who loses a room goes with the others of that room who lose it too.
  const out = moving.filter(([, place]) => !place?.room).map(([id]) => id);
  const outOfRooms = peopleByRoom(trip, out, (id) => trip.roomOf.get(id)?.place);
  const hadRoom = new Set([...outOfRooms.values()].flat());
  const leaving = [
    ...outOfRooms.values(),
    ...out.filter((id) => !hadRoom.has(id)).map((id) => [id]),
  ];
  const target = peopleByRoom(
    trip,
    moving.map(([id]) => id),
    (id) => wanted.get(id)
  );
  const inside = peopleByRoom(trip, wanted.keys(), (id) => {
    const place = trip.roomOf.get(id)?.place;
    return place?.by === "automatic" ? place : null;
  });
  const part = new Map<string, RoomPlace | null>();
  const isFull = (more: number) => part.size > 0 && part.size + more > roomPart.people;
  for (const [key, ids] of [...leaving.map((one) => ["", one] as const), ...target]) {
    if (isFull(ids.length)) {
      break;
    }
    for (const id of ids) {
      part.set(id, wanted.get(id) ?? null);
    }
    const coming = new Set(target.get(key));
    for (const id of (inside.get(key) ?? []).filter((one) => !(coming.has(one) || part.has(one)))) {
      const place = wanted.get(id) ?? null;
      const staysHere = roomKey(place?.room ?? "") === key.slice(key.indexOf("|") + 1);
      if (!staysHere) {
        part.set(id, null);
      }
    }
  }
  return { isAll: false, part, people: moving.length };
}

/**
 * The last look before rooms are written, by whoever: every room somebody comes into is checked
 * whole, with the people typed, imported, moved and placed there. Somebody who is there
 * automatically and may not be with the others comes out, and waits for a room.
 */
function keptApart(trip: TripRooms, wanted: ReadonlyMap<string, RoomPlace | null>) {
  const safe = new Map(wanted);
  const placeOf = (id: Id<"travellers">) =>
    safe.has(id) ? (safe.get(id) ?? null) : (trip.roomOf.get(id)?.place ?? null);
  const rules = new Map<string, ReturnType<typeof roomRulesOf>>();
  for (const { kind, members } of membersByRoom(trip, placeOf).values()) {
    const isTouched = members.some(({ _id }) => wanted.has(_id));
    const byStaff = new Set<string>(allOf(members).filter((id) => placeOf(id)?.by === "staff"));
    if (isTouched && byStaff.size < members.length) {
      const group = groupKey(members[0]);
      const own = rules.get(group) ?? rulesOfGroup(trip, group);
      rules.set(group, own);
      const stay = new Set(own.whoStays({ byStaff, kind, memberIds: allOf(members) }));
      for (const id of allOf(members).filter((member) => !stay.has(member))) {
        safe.set(id, null);
      }
    }
  }
  return safe;
}

/**
 * Marks the people of rooms somebody has to look at, for To do, and unmarks the others. It asks and
 * moves nobody, so it runs after every change of a room or a person, automatic rooms on or off.
 */
export async function markRoomsToLookAt(
  ctx: MutationCtx,
  trip: TripRooms,
  rooms = membersByRoom(trip, (id) => trip.roomOf.get(id)?.place ?? null)
) {
  const toLook = new Set<string>();
  const rules = new Map<string, ReturnType<typeof roomRulesOf>>();
  for (const { members } of rooms.values()) {
    const mark = roomLookMark(members);
    if (members.length > 1 && members.some(({ roomLookedAt }) => roomLookedAt !== mark)) {
      const group = groupKey(members[0]);
      const own = rules.get(group) ?? rulesOfGroup(trip, group);
      rules.set(group, own);
      if (own.needsLook(allOf(members))) {
        for (const id of allOf(members)) {
          toLook.add(id);
        }
      }
    }
  }
  const wrong = trip.travellers.filter(
    ({ _id, roomToLookAt }) => (roomToLookAt ?? false) !== toLook.has(_id)
  );
  if (wrong.length > roomPart.people) {
    // The run after this one marks the next part.
    await ctx.scheduler.runAfter(0, internal.crm.roomFill.fill, { jobCardId: trip.job._id });
  }
  await Promise.all(
    wrong.slice(0, roomPart.people).map(({ _id }) =>
      patchWithE2eOwnership(ctx, "travellers", _id, {
        roomToLookAt: toLook.has(_id) || undefined,
      })
    )
  );
}

/**
 * Brings the text of one traveller in line with their room, and answers whether it changed. Without a
 * room, only one this file wrote is wiped: the kind of room an import wrote stays, and so does the name
 * of a hotel. That name gives way to a room, and is there again once the room is gone.
 */
async function saveRoomText(
  ctx: MutationCtx,
  trip: TripRooms,
  traveller: Doc<"travellers">,
  {
    byStaff,
    current,
    extraBed,
    isChanged,
    place,
  }: {
    byStaff: boolean;
    current: TravellerRoom;
    extraBed: boolean;
    isChanged: boolean;
    place: RoomPlace | null;
  }
) {
  const room = place?.room;
  const isHotel = trip.isHotelText(traveller);
  const hadRoom = writtenRoom(traveller) !== null && !isHotel;
  const isWiped = !room && hadRoom && (isChanged || current.isStale);
  const text = room
    ? roomText(room, extraBed)
    : await textBefore(ctx, isWiped ? traveller._id : null);
  const isTheirRoom = byStaff && isChanged && place?.by === "staff" && Boolean(room);
  if ((room || isWiped) && (traveller.hotelAllocation ?? "").trim() !== text) {
    await writeRoomText(ctx, trip.job, traveller, { byStaff, hotelAllocation: text, isTheirRoom });
    if (isHotel) {
      await keepTextBefore(ctx, traveller);
    }
    return true;
  }
  if (isTheirRoom) {
    await patchWithE2eOwnership(ctx, "travellers", traveller._id, roomSetByStaff(traveller));
  }
  return false;
}

/**
 * Saves the wanted rooms and answers what really changed. `wanted` names only the people somebody
 * decided about; the others keep their room, and only the note about an extra bed can change.
 */
export async function saveRooms(
  ctx: MutationCtx,
  trip: TripRooms,
  asked: ReadonlyMap<string, RoomPlace | null>,
  savedBy: string
): Promise<RoomChange[]> {
  // Switched off, the CRM takes nobody out of a room: To do asks a person instead.
  const mayMove = savedBy === AUTOMATIC_SAVER || (await areRoomsAutomatic(ctx, Date.now()));
  const wanted = mayMove ? keptApart(trip, asked) : asked;
  const placeOf = (id: Id<"travellers">) =>
    wanted.has(id) ? (wanted.get(id) ?? null) : (trip.roomOf.get(id)?.place ?? null);
  const rooms = membersByRoom(trip, placeOf);
  const extraBeds = new Set(
    [...rooms.values()].map(({ kind, members }) => extraBedIn(members, kind))
  );
  const changes: RoomChange[] = [];
  const written: string[] = [];
  const saveOne = async (traveller: Doc<"travellers">, current: TravellerRoom) => {
    const { _id: travellerId } = traveller;
    const place = placeOf(travellerId);
    const extraBed = extraBeds.has(travellerId);
    const isChanged = !isSamePlace(current.place, place);
    if (isChanged) {
      changes.push({ after: place, before: current.place, travellerId });
    }
    // Whom nobody named and who has to leave a room all the same is moved by the CRM.
    const isAsked = asked.has(travellerId) && isSamePlace(asked.get(travellerId) ?? null, place);
    choose(ctx, travellerId, "room", {
      gave: placeKey(place),
      had: placeKey(current.place),
      isAutomatic: savedBy === AUTOMATIC_SAVER || !isAsked,
      isSame: !(isChanged || (isAsked && savedBy !== AUTOMATIC_SAVER)),
    });
    if (isChanged || !isSaved(current, place, { extraBed, traveller })) {
      const [hotel, ...otherHotels] = hotelsOfGroup(trip, groupKey(traveller));
      await saveEntry(
        ctx,
        { entry: current.entry, place, traveller },
        { extraBed, hotelId: otherHotels.length === 0 ? hotel?._id : undefined, savedBy }
      );
    }
    const isWritten = await saveRoomText(ctx, trip, traveller, {
      byStaff: savedBy !== AUTOMATIC_SAVER,
      current,
      extraBed,
      isChanged,
      place,
    });
    if (hasChoice(ctx, travellerId)) {
      await patchWithE2eOwnership(ctx, "travellers", travellerId, {});
    }
    if (isWritten) {
      written.push(String(travellerId));
    }
  };
  await Promise.all(
    trip.travellers.map(async (traveller) => {
      const current = trip.roomOf.get(traveller._id);
      // A room only typed on the traveller has no row here, and stays exactly as it was typed.
      if (current && (wanted.has(traveller._id) || current.entry || !current.isTyped)) {
        await saveOne(traveller, current);
      }
    })
  );
  await markRoomsToLookAt(ctx, trip, rooms);
  written.sort((left, right) => left.localeCompare(right));
  const messages = Array.from({ length: Math.ceil(written.length / METRIC_BATCH) }, (_, index) =>
    written.slice(index * METRIC_BATCH, (index + 1) * METRIC_BATCH)
  );
  await Promise.all(
    messages.map((travellerIds) => scheduleCrmMetricSyncBatch(ctx, "travellers", travellerIds))
  );
  return changes.sort((left, right) => left.travellerId.localeCompare(right.travellerId));
}
