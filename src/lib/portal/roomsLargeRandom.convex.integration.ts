import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { roomPart } from "../../../convex/crm/lib/roomPart";
import { ROOM_BEDS } from "../../../convex/crm/lib/roomPlan";
import {
  addPerson,
  NOW,
  peopleIn,
  settle,
  staff,
  switchAutomaticRooms,
  testDb,
  trip,
} from "../../../convex/crm/operations.fixture";
import { forRandomCases, type RandomCase } from "../../../test-helpers/randomCases";

/**
 * Changes too large for one step, with a member of staff at work between two parts. "Large" is four
 * people here, where it is 300 in use. Only men and women who may share with their own, so whoever is
 * without a room in the end lost it, or has nobody left to share with.
 */
const { people: usual } = roomPart;
beforeAll(() => {
  roomPart.people = 4;
});
afterAll(() => {
  roomPart.people = usual;
});
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const DAY = 24 * 60 * 60 * 1000;

async function world(random: RandomCase, { isOld }: { isOld: boolean }) {
  vi.setSystemTime(NOW);
  const t = testDb();
  const head = await staff(t, "Head", ["Operations Head"]);
  const jobCardId = await trip(t, "JC-1");
  await head.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
  if (!isOld) {
    await switchAutomaticRooms(t, "enabled");
  }
  const size = random.int(10, 18);
  for (let index = 0; index < size; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: people are added one after another.
    await addPerson(head, jobCardId, `Guest ${index}`, {
      gender: random.pick(["Male", "Male", "Female"]),
    });
  }
  if (isOld) {
    vi.setSystemTime(NOW + DAY);
    await switchAutomaticRooms(t, "enabled", NOW + DAY);
    await t.mutation(internal.crm.roomFill.fillOpenTrips, {});
  }
  await settle(t);
  return { head, jobCardId, t };
}
type World = Awaited<ReturnType<typeof world>>;

async function look({ head, jobCardId }: World) {
  const found = await head.as.query(api.crm.rooms.getTripRooms, { jobCardId });
  const [group] = found?.groups ?? [];
  const rooms = group?.rooms ?? [];
  return {
    placed: new Map(
      rooms.flatMap(({ people, room }) =>
        people.map(({ id, placedBy }) => [id, { by: placedBy, room }] as const)
      )
    ),
    reasons: new Map((group?.waiting ?? []).map(({ id, reason }) => [id, reason])),
    rooms,
    runs: found?.runs ?? [],
    waiting: group?.waiting ?? [],
  };
}
type Look = Awaited<ReturnType<typeof look>>;

/** Rooms with more people than beds, or a man beside a woman where staff did not choose both. */
const wrongRooms = ({ rooms }: Look) =>
  rooms
    .filter(
      ({ kind, people }) =>
        people.length > ROOM_BEDS[kind] ||
        (new Set(people.map(({ gender }) => gender)).size > 1 &&
          people.some(({ placedBy }) => placedBy === "automatic"))
    )
    .map(({ kind, people, room }) => `${room} ${kind}: ${people.map(({ fullName }) => fullName)}`);

const PART = /(roomFill[:.]fill|rooms[:.]undoNextPart)$/;
const QUIET_MS = 5000;

/**
 * Starts one part that waits, or lets the few seconds go by after which a change asks for one. Answers
 * whether there was anything.
 */
async function nextPart({ t }: World) {
  const waiting = await t.run(async (ctx) => {
    const all = await ctx.db.system.query("_scheduled_functions").collect();
    return all.filter(({ state }) => state.kind === "pending").map(({ name }) => name);
  });
  const isPart = waiting.some((name) => PART.test(name));
  if (!(isPart || waiting.some((name) => name.includes("fillWhenQuiet")))) {
    return false;
  }
  vi.advanceTimersByTime(isPart ? 1 : QUIET_MS);
  await t.finishInProgressScheduledFunctions();
  return true;
}

const REFUSED = /is full|belongs to another group/;
/** The room is full, or somebody who is not travelling has its name still. */
const refused = (error: Error) => {
  expect(error.message).toMatch(REFUSED);
};

/** Somebody at work on the trip while it changes. Answers whom they put where. */
async function staffAct(at: World, random: RandomCase, staffRooms: Map<Id<"travellers">, string>) {
  const { head, jobCardId } = at;
  const now = await look(at);
  const everybody = [...now.placed.keys(), ...now.reasons.keys()];
  const someone = random.pick(everybody);
  const kind = random.pick(["join", "late", "name", "new", "new", "not travelling"] as const);
  random.note(`staff: ${kind}`);
  const move = async (to: Parameters<typeof send>[0]) => {
    const { room } = await send(to);
    staffRooms.set(someone, room ?? "");
  };
  const send = (
    to: { kind: "newRoom" } | { kind: "room"; room: string; seenPeople: Id<"travellers">[] }
  ) => head.as.mutation(api.crm.rooms.moveToRoom, { to, travellerId: someone });
  if (kind === "late") {
    await addPerson(head, jobCardId, `Late ${everybody.length}`, { gender: "Male" });
  } else if (kind === "new") {
    await move({ kind: "newRoom" });
  } else if (kind === "name") {
    // A room that is empty at this moment, by the name an earlier one had.
    const taken = new Set([...now.placed.values()].map((place) => place.room));
    const free = [1, 2, 3, 4, 5, 6, 7, 8, 9]
      .map((number) => `Room ${number}`)
      .find((name) => !taken.has(name));
    if (free) {
      await move({ kind: "room", room: free, seenPeople: [] }).catch(refused);
    }
  } else if (kind === "join" && now.rooms.length > 0) {
    const { room } = random.pick(now.rooms);
    const seenPeople = (await peopleIn(head, jobCardId, room)).filter((id) => id !== someone);
    await move({ kind: "room", room, seenPeople }).catch(refused);
  } else {
    await head.as.mutation(api.crm.rooms.setTravelling, {
      travellerId: someone,
      travelling: false,
    });
    staffRooms.delete(someone);
  }
}

/** Lets the parts run one by one, with staff between some of them, and then everything else. */
async function runParts(at: World, random: RandomCase, staffRooms: Map<Id<"travellers">, string>) {
  // Each of these asks for a run of its own, so without an end to them the trip would never be quiet.
  let acts = random.int(1, 4);
  // biome-ignore lint/performance/noAwaitInLoops: one part after another, as in use.
  while (await nextPart(at)) {
    expect(wrongRooms(await look(at))).toEqual([]);
    if (acts > 0 && random.chance(2)) {
      acts -= 1;
      await staffAct(at, random, staffRooms);
      expect(wrongRooms(await look(at))).toEqual([]);
    }
  }
  await settle(at.t);
}

/** Everybody in the kind of room they now ask for, which plans nearly all rooms anew. */
async function askFor({ head, t }: World, roomType: "Double" | "Triple" | "Twin") {
  const people = await t.run((ctx) => ctx.db.query("travellers").collect());
  for (const { _id: travellerId } of people) {
    // biome-ignore lint/performance/noAwaitInLoops: people are changed one after another.
    await head.as.mutation(api.crm.travellers.update, { roomType, travellerId });
  }
}

/** Nobody is without a room who could have one, and staff's own choices stand. */
function checkNobodyLost(
  before: Look,
  after: Look,
  staffRooms: ReadonlyMap<Id<"travellers">, string>
) {
  expect(wrongRooms(after)).toEqual([]);
  for (const [id, room] of staffRooms) {
    expect({ id, room: after.placed.get(id)?.room }).toEqual({ id, room });
  }
  const lost = [...before.placed.keys()].filter((id) => {
    const reason = after.reasons.get(id);
    return reason !== undefined && reason !== "nobody_to_share_with";
  });
  expect(lost).toEqual([]);
  // Who has nobody to share with is right: enough of one sex and one kind of room would fill another.
  const alone = new Map<string, number>();
  for (const { gender, reason, roomType } of after.waiting) {
    if (reason === "nobody_to_share_with") {
      const key = `${gender} ${roomType}`;
      alone.set(key, (alone.get(key) ?? 0) + 1);
      expect(alone.get(key)).toBeLessThan(ROOM_BEDS[roomType]);
    }
  }
}

describe("Changes of rooms in parts, with staff at work in between", () => {
  test("a large change: nobody loses a room, no room is overfull, and what staff chose stays", async () => {
    await forRandomCases(40, async (random) => {
      const at = await world(random, { isOld: false });
      const staffRooms = new Map<Id<"travellers">, string>();
      const before = await look(at);
      expect(before.placed.size).toBeGreaterThan(6);
      await askFor(at, "Triple");
      const { fillNow } = api.crm.rooms;
      const { jobCardId } = at;
      const asked = await at.head.as.mutation(fillNow, { jobCardId });
      if (asked.movesWithoutUndo !== null) {
        expect(asked).toMatchObject({ changed: 0, more: false });
        expect((await look(at)).placed).toEqual(before.placed);
        await at.head.as.mutation(fillNow, { agreedTo: asked.movesWithoutUndo, jobCardId });
      }
      await runParts(at, random, staffRooms);
      const after = await look(at);
      checkNobodyLost(before, after, staffRooms);
      // Nothing is left to do: the parts came to the same end as one step would.
      expect(await at.head.as.mutation(fillNow, { jobCardId })).toEqual({
        changed: 0,
        more: false,
        movesWithoutUndo: null,
      });
      const [large] = after.runs.filter(({ canUndo, people }) => !canUndo && people > 4);
      if (large) {
        await expect(
          at.head.as.mutation(api.crm.rooms.undoRun, { runId: large.id })
        ).rejects.toThrow("cannot be undone in one press");
      }
    });
  }, 240_000);

  test("the first filling and its undo: only rooms it gave are taken, and none anybody chose", async () => {
    await forRandomCases(40, async (random) => {
      const at = await world(random, { isOld: true });
      const { jobCardId } = at;
      const staffRooms = new Map<Id<"travellers">, string>();
      expect((await look(at)).placed.size).toBe(0);
      await at.head.as.mutation(api.crm.rooms.fillNow, { jobCardId });
      if (random.chance(2)) {
        await runParts(at, random, staffRooms);
      }
      const filled = await look(at);
      const run = filled.runs.at(-1);
      expect(run?.canUndo).toBe(true);
      await at.head.as.mutation(api.crm.rooms.undoRun, { runId: String(run?.id) });
      await runParts(at, random, staffRooms);
      const after = await look(at);
      expect(wrongRooms(after)).toEqual([]);
      for (const [id, room] of staffRooms) {
        const place = after.placed.get(id);
        expect({ id, place }).toMatchObject({ id, place: { by: "staff", room } });
      }
      // Whoever was in a room before the undo is in the very same one, or in none, or staff moved them.
      for (const [id, { room }] of after.placed) {
        expect(staffRooms.has(id) || filled.placed.get(id)?.room === room).toBe(true);
      }
    });
  }, 240_000);

  test("an undo of one step: a room takes back all it had or nobody, and nobody loses a room", async () => {
    roomPart.people = usual;
    try {
      await forRandomCases(60, async (random) => {
        const at = await world(random, { isOld: false });
        const staffRooms = new Map<Id<"travellers">, string>();
        const first = await look(at);
        await askFor(at, random.pick(["Double", "Triple"]));
        await settle(at.t);
        const changed = await look(at);
        for (let step = random.int(0, 3); step > 0; step -= 1) {
          // biome-ignore lint/performance/noAwaitInLoops: one move after another.
          await staffAct(at, random, staffRooms);
        }
        const before = await look(at);
        const [run] = changed.runs;
        const undo = at.head.as.mutation(api.crm.rooms.undoRun, { runId: String(run?.id) });
        const answer = await undo.catch((error: Error) => {
          expect(error.message).toContain("Nobody can go back");
          return null;
        });
        const after = await look(at);
        expect(wrongRooms(after)).toEqual([]);
        if (!answer) {
          expect(after.placed).toEqual(before.placed);
          return;
        }
        expect(answer.undone + answer.kept).toBe(run?.people);
        for (const [id, place] of before.placed) {
          const now = after.placed.get(id);
          // Moved back, left as it was, or without a room only because there was none before the change.
          expect({
            id,
            isRight:
              now?.room === place.room ||
              (now ? now.room === first.placed.get(id)?.room : !first.placed.has(id)),
          }).toEqual({ id, isRight: true });
        }
        for (const [id, room] of staffRooms) {
          expect(after.placed.get(id)?.room).toBe(room);
        }
      });
    } finally {
      roomPart.people = 4;
    }
  }, 240_000);
});
