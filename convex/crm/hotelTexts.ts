import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalQuery } from "../_generated/server";
import { hotelCandidate, hotelKey, hotelTextsAmong, MOST_IN_A_ROOM } from "./lib/hotelText";
import { writtenRoom } from "./lib/roomText";
import { isTravelling } from "./lib/travellerCounting";

/**
 * How many people of a group share a text that could be a hotel's name (`lib/hotelText`), one row per
 * text. With it a list knows the hotels among the rooms without reading the people of the trip.
 */
export interface TextOf {
  jobCardId: Id<"jobCards">;
  roomText?: string;
  travelBatchId?: Id<"travelBatches">;
}

/** Moves one person from the text they had to the text they have. */
export async function moveRoomText(ctx: MutationCtx, from: TextOf | null, to: TextOf | null) {
  const isSame =
    from?.roomText === to?.roomText &&
    from?.jobCardId === to?.jobCardId &&
    from?.travelBatchId === to?.travelBatchId;
  if (!isSame) {
    await addPeople(ctx, from, -1);
    await addPeople(ctx, to, 1);
  }
}

async function addPeople(ctx: MutationCtx, text: TextOf | null, by: number) {
  if (!text?.roomText) {
    return;
  }
  const { jobCardId, roomText: key, travelBatchId } = text;
  const row = await ctx.db
    .query("tripRoomTexts")
    .withIndex("by_jobCardId_and_key_and_travelBatchId", (q) =>
      q.eq("jobCardId", jobCardId).eq("key", key).eq("travelBatchId", travelBatchId)
    )
    .unique();
  const people = (row?.people ?? 0) + by;
  if (row && people <= 0) {
    await ctx.db.delete("tripRoomTexts", row._id);
  } else if (row) {
    await ctx.db.patch("tripRoomTexts", row._id, { people });
  } else if (people > 0) {
    await ctx.db.insert("tripRoomTexts", { jobCardId, key, people, travelBatchId });
  }
}

const rowsOf = (ctx: QueryCtx, jobCardId: Id<"jobCards">) =>
  ctx.db
    .query("tripRoomTexts")
    .withIndex("by_jobCardId_and_people", (q) => q.eq("jobCardId", jobCardId));

const groupOf = ({ key, travelBatchId }: { key: string; travelBatchId?: Id<"travelBatches"> }) =>
  `${travelBatchId ?? ""}|${key}`;

/** The rows a trip should have, from what each of its people counts as. */
function rightTexts(people: readonly TextOf[]) {
  const texts = new Map<
    string,
    { key: string; people: number; travelBatchId?: Id<"travelBatches"> }
  >();
  for (const { roomText: key, travelBatchId } of people) {
    if (key) {
      const text = { key, people: 0, travelBatchId };
      const known = texts.get(groupOf(text)) ?? text;
      known.people += 1;
      texts.set(groupOf(text), known);
    }
  }
  return texts;
}

/** Whether the saved texts of a trip are right. Changes nothing. */
export async function areTextsRight(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  people: readonly TextOf[]
) {
  const right = rightTexts(people);
  const rows = await rowsOf(ctx, jobCardId).collect();
  return (
    rows.length === right.size &&
    rows.every((row) => right.get(groupOf(row))?.people === row.people)
  );
}

/** Puts the saved texts of a trip right, and answers whether any was wrong. */
export async function repairTexts(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  people: readonly TextOf[]
) {
  const missing = rightTexts(people);
  const rows = await rowsOf(ctx, jobCardId).collect();
  const wrong = rows.filter((row) => {
    const isRight = missing.get(groupOf(row))?.people === row.people;
    if (isRight) {
      missing.delete(groupOf(row));
    }
    return !isRight;
  });
  await Promise.all(wrong.map(({ _id }) => ctx.db.delete("tripRoomTexts", _id)));
  await Promise.all(
    [...missing.values()].map((text) => ctx.db.insert("tripRoomTexts", { ...text, jobCardId }))
  );
  return wrong.length > 0 || missing.size > 0;
}

/** Groups of one trip a text can be shared in; far more than any trip has. */
const MOST_TEXTS = 200;

/** The texts of a trip that name a hotel, from the saved numbers. */
export async function hotelTextsOf(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  hotels: readonly Pick<Doc<"hotels">, "name">[]
) {
  const names = [...new Set(hotels.map(({ name }) => hotelKey(name)))];
  const found = await Promise.all([
    ctx.db
      .query("tripRoomTexts")
      .withIndex("by_jobCardId_and_people", (q) =>
        q.eq("jobCardId", jobCardId).gt("people", MOST_IN_A_ROOM)
      )
      .take(MOST_TEXTS),
    ...names.map((name) =>
      ctx.db
        .query("tripRoomTexts")
        .withIndex("by_jobCardId_and_key_and_travelBatchId", (q) =>
          q.eq("jobCardId", jobCardId).eq("key", name)
        )
        .take(MOST_TEXTS)
    ),
  ]);
  const rows = new Map(found.flat().map((row) => [row._id, row]));
  const texts = new Set([...rows.values()].map(groupOf));
  return {
    isHotelText: (traveller: Doc<"travellers">) => {
      const key = hotelCandidate(traveller);
      return key !== undefined && texts.has(groupOf({ ...traveller, key }));
    },
    /** People of a group whose text for a room is the name of a hotel. */
    peopleOf: (travelBatchId?: Id<"travelBatches">) =>
      [...rows.values()]
        .filter((row) => row.travelBatchId === travelBatchId)
        .reduce((sum, { people }) => sum + people, 0),
  };
}

/** The hotels of a trip. */
export const hotelsOfTrip = (ctx: QueryCtx, jobCardId: Id<"jobCards">) =>
  ctx.db
    .query("hotels")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(100);

/** The room each of these people has, by their id: empty for none, a kind of room or a hotel's name. */
export async function roomsOfPeople(ctx: QueryCtx, people: readonly Doc<"travellers">[]) {
  // Only a text that could be a hotel needs the numbers of its trip.
  const jobCardIds = new Set(
    people.filter((one) => hotelCandidate(one) !== undefined).map(({ jobCardId }) => jobCardId)
  );
  const texts = new Map(
    await Promise.all(
      [...jobCardIds].map(
        async (id) => [id, await hotelTextsOf(ctx, id, await hotelsOfTrip(ctx, id))] as const
      )
    )
  );
  return new Map(
    people.map((one) => {
      const isRoom = writtenRoom(one) !== null && !texts.get(one.jobCardId)?.isHotelText(one);
      return [one._id, isRoom ? (one.hotelAllocation ?? "").trim() : ""] as const;
    })
  );
}

/** The numbers of a trip with the hotels taken out of its rooms. */
export async function withoutHotelTexts(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  counts: Doc<"tripCounts">[] | null,
  hotels: readonly Pick<Doc<"hotels">, "name">[]
) {
  // Most trips have no such text at all, and then nothing more is read.
  if (!counts?.some(({ namedRooms }) => namedRooms > 0)) {
    return counts;
  }
  const { peopleOf } = await hotelTextsOf(ctx, jobCardId, hotels);
  return counts.map((row) => ({
    ...row,
    withRoom: Math.max(0, row.withRoom - peopleOf(row.travelBatchId)),
  }));
}

const TRIPS_AT_ONCE = 5;

/**
 * For the release: how many people have the name of a hotel where a room stands, in numbers only.
 * Changes nothing, and reads only the tables from before. Ask again with `cursor` until `isDone`, and
 * add the numbers up.
 */
export const countHotelTexts = internalQuery({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("jobCards")
      .paginate({ cursor: args.cursor ?? null, numItems: TRIPS_AT_ONCE });
    const found = await Promise.all(
      page.page.map(async ({ _id }) => {
        const [travellers, hotels] = await Promise.all([
          ctx.db
            .query("travellers")
            .withIndex("by_jobCardId", (q) => q.eq("jobCardId", _id))
            .collect(),
          ctx.db
            .query("hotels")
            .withIndex("by_jobCardId", (q) => q.eq("jobCardId", _id))
            .collect(),
        ]);
        const going = travellers.filter(isTravelling);
        const isHotel = hotelTextsAmong(going, hotels);
        return {
          people: going.filter(isHotel).length,
          rooms: going.filter((one) => writtenRoom(one) !== null && !isHotel(one)).length,
        };
      })
    );
    return {
      cursor: page.continueCursor,
      isDone: page.isDone,
      people: found.reduce((sum, { people }) => sum + people, 0),
      peopleWithRoom: found.reduce((sum, { rooms }) => sum + rooms, 0),
      trips: found.filter(({ people }) => people > 0).length,
    };
  },
  returns: v.object({
    cursor: v.string(),
    isDone: v.boolean(),
    people: v.number(),
    peopleWithRoom: v.number(),
    trips: v.number(),
  }),
});
