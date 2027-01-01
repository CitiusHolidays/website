import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { roomKey, writtenRoom } from "../../../convex/crm/lib/roomText";
import {
  addPerson,
  NOW,
  peopleIn,
  type Staff,
  settle,
  staff,
  switchAutomaticRooms,
  type TestDb,
  testDb,
  trip,
} from "../../../convex/crm/operations.fixture";
import { importSheet } from "../../../test-helpers/passengerImportSheets";
import { forRandomCases, type RandomCase } from "../../../test-helpers/randomCases";

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.stubEnv("ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const CASES = 60;
const STEPS = 14;
/** What somebody with an old screen reads. */
const OLD_SCREEN = /Look again|is not travelling|nobody in it/;

type Traveller = Doc<"travellers">;
interface World {
  head: Staff;
  jobCardId: Id<"jobCards">;
  t: TestDb;
}

/** Who is in which room and who put them there, read from the stored rows alone. */
async function stored({ jobCardId, t }: World) {
  const [travellers, entries] = await t.run((ctx) =>
    Promise.all([
      ctx.db
        .query("travellers")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
        .collect(),
      ctx.db
        .query("roomingListEntries")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
        .collect(),
    ])
  );
  const entryOf = new Map(entries.map((entry) => [entry.travellerId, entry]));
  const rooms = new Map<string, { byStaff: boolean; traveller: Traveller }[]>();
  for (const traveller of travellers) {
    const room = writtenRoom(traveller);
    if (room && !traveller.cancellation) {
      const entry = entryOf.get(traveller._id);
      const isAutomatic =
        entry?.placedBy === "automatic" && roomKey(entry.roomNumber ?? "") === roomKey(room);
      const people = rooms.get(roomKey(room)) ?? [];
      people.push({ byStaff: !isAutomatic, traveller });
      rooms.set(roomKey(room), people);
    }
  }
  return { rooms, travellers };
}

/**
 * Whether two people of a room may be there together, from the records and not with the code's own
 * rules. Beside a child: another child, a guardian, or whom a guardian in the room belongs to.
 */
function mayShare(left: Traveller, right: Traveller, room: Traveller[], all: Traveller[]): boolean {
  const guardiansOf = (one: Traveller) =>
    new Set([one.firstGuardianTravellerId, one.secondGuardianTravellerId]);
  if (left.isMinor || right.isMinor) {
    const [child, other] = left.isMinor ? [left, right] : [right, left];
    return (
      other.isMinor === true ||
      guardiansOf(child).has(other._id) ||
      room.some(
        (one) => guardiansOf(child).has(one._id) && one !== other && isCouple(one, other, all)
      )
    );
  }
  const isAdult = (one: Traveller) =>
    one.isMinor === false || all.some((child) => guardiansOf(child).has(one._id));
  const isSameGender = Boolean(left.gender) && left.gender === right.gender;
  return (
    isCouple(left, right, all) ||
    (isSameGender && (travelTogether(left, right) || (isAdult(left) && isAdult(right))))
  );
}

const travelTogether = (left: Traveller, right: Traveller) =>
  left.guestCompanions === right.fullName || right.guestCompanions === left.fullName;

const isCouple = (left: Traveller, right: Traveller, all: Traveller[]) =>
  all.some((child) =>
    [left, right].every(({ _id }) =>
      [child.firstGuardianTravellerId, child.secondGuardianTravellerId].includes(_id)
    )
  ) ||
  (travelTogether(left, right) &&
    left.gender !== right.gender &&
    left.roomType === "Double" &&
    right.roomType === "Double");

/** Every pair with somebody in it whom no person put there. */
async function wrongPairs(world: World) {
  const { rooms, travellers } = await stored(world);
  return [...rooms].flatMap(([room, people]) =>
    people.flatMap((left, index) =>
      people
        .slice(index + 1)
        .filter(
          (right) =>
            !(
              (left.byStaff && right.byStaff) ||
              mayShare(
                left.traveller,
                right.traveller,
                people.map(({ traveller }) => traveller),
                travellers
              )
            )
        )
        .map((right) => `${room}: ${left.traveller.fullName} + ${right.traveller.fullName}`)
    )
  );
}

/** The rooms staff chose, as `name: room`. */
async function staffRooms(world: World) {
  const { rooms } = await stored(world);
  return [...rooms]
    .flatMap(([room, people]) =>
      people.filter(({ byStaff }) => byStaff).map(({ traveller }) => `${traveller._id}: ${room}`)
    )
    .sort();
}

type Before = Awaited<ReturnType<typeof move>>["before"];
interface RoomTarget {
  kind: "room";
  room: string;
  seenPeople: string[];
}
const move = (
  { head }: World,
  travellerId: Id<"travellers">,
  to: { kind: "newRoom" } | { kind: "noRoom" } | RoomTarget
) => head.as.mutation(api.crm.rooms.moveToRoom, { to, travellerId });

/**
 * Whom a screen shows in a room. One time in four it is an old screen, which misses somebody or
 * still has somebody who left; then whatever is sent from it has to be refused.
 */
async function screenOf(world: World, room: string, random: RandomCase, mover?: string) {
  const [now, { travellers }] = await Promise.all([
    peopleIn(world.head, world.jobCardId, room),
    stored(world),
  ]);
  const others = now.filter((id) => id !== mover);
  if (!random.chance(4)) {
    return { isOld: false, seenPeople: others };
  }
  const inside = new Set(others);
  const gone = travellers.find(({ _id }) => _id !== mover && !inside.has(_id));
  const seenPeople =
    others.length > 0 && random.chance(2) ? others.slice(1) : [...others, gone?._id ?? "nobody"];
  return { isOld: true, seenPeople };
}

/** Everybody's room, by whomever. */
async function allRooms(world: World) {
  const { rooms } = await stored(world);
  return [...rooms]
    .flatMap(([room, people]) => people.map(({ traveller }) => `${traveller._id}: ${room}`))
    .sort();
}

const membersKey = (people: readonly Id<"travellers">[]) => [...people].sort().join(" ");

/**
 * People To do has to ask about, from the records alone: a room with a man and a woman, or a child
 * and a grown-up, whom nothing joins, and which nobody confirmed with exactly these people.
 */
async function toAskAbout(world: World, confirmed: ReadonlySet<string>) {
  const { rooms, travellers } = await stored(world);
  const expected = [...rooms.values()].flatMap((people) => {
    const room = people.map(({ traveller }) => traveller);
    const isClash = room.some((left, index) =>
      room.slice(index + 1).some((right) => {
        if (left.isMinor || right.isMinor) {
          const [child, other] = left.isMinor ? [left, right] : [right, left];
          return (
            other.isMinor === false &&
            !travelTogether(child, other) &&
            !mayShare(child, other, room, travellers)
          );
        }
        return (
          Boolean(left.gender && right.gender) &&
          left.gender !== right.gender &&
          !travelTogether(left, right) &&
          !isCouple(left, right, travellers)
        );
      })
    );
    return isClash && !confirmed.has(membersKey(room.map(({ _id }) => _id)))
      ? room.map(({ _id }) => _id)
      : [];
  });
  const asked = travellers.filter(({ roomToLookAt }) => roomToLookAt).map(({ _id }) => _id);
  return { asked: asked.sort(), expected: expected.sort() };
}

interface Moved {
  before: Before;
  press: string;
  room: string | null;
  travellerId: Id<"travellers">;
}

/** One thing somebody does. A refusal is an answer too, and must change nothing for the worse. */
async function act(
  world: World,
  random: RandomCase,
  { confirmed, moves }: { confirmed: Set<string>; moves: Moved[] },
  step: number
) {
  const { head, jobCardId } = world;
  const { travellers } = await stored(world);
  const someone = random.pick(travellers);
  const roomName = `Room ${random.int(1, 5)}`;
  const kind = random.pick([
    "add",
    "child",
    "facts",
    "letAutomatic",
    "move",
    "move",
    "sheet",
    "travelling",
    "typed",
    "typed",
    "undoMove",
    "undoMove",
    "undoRun",
    "confirm",
  ] as const);
  const { as } = head;
  switch (kind) {
    case "add":
      await addPerson(head, jobCardId, `Late ${step}`, {
        gender: random.pick(["Male", "Female", ""]),
        guestCompanions: random.pick(["", someone.fullName]),
        roomType: random.pick(["Twin", "Double", "Triple", "Single"]),
      });
      break;
    case "child":
      await addPerson(head, jobCardId, `Child ${step}`, {
        guardianTravellerIds: someone.isMinor ? [] : [someone._id],
        isMinor: true,
      });
      break;
    case "facts":
      await as.mutation(api.crm.travellers.update, {
        gender: random.pick(["Male", "Female", ""]),
        travellerId: someone._id,
      });
      break;
    case "move": {
      const to = random.pick([
        { kind: "newRoom" as const },
        { kind: "noRoom" as const },
        { kind: "room" as const, room: roomName },
        { kind: "room" as const, room: roomName },
      ]);
      if (to.kind !== "room") {
        moves.push({ ...(await move(world, someone._id, to)), travellerId: someone._id });
        break;
      }
      const { isOld, seenPeople } = await screenOf(world, roomName, random, someone._id);
      const sent = move(world, someone._id, { ...to, seenPeople });
      if (isOld) {
        await expect(sent).rejects.toThrow(OLD_SCREEN);
        return "old screen";
      }
      moves.push({ ...(await sent), travellerId: someone._id });
      break;
    }
    case "undoMove": {
      const last = random.int(0, 1) ? moves.pop() : moves.shift();
      if (last) {
        const { before, press, room, travellerId } = last;
        await as.mutation(api.crm.rooms.undoMove, {
          before,
          press,
          seenRoom: room ?? "",
          travellerId,
        });
        // Staff's own room given back: only beside people it was shared with before.
        const now = await stored(world);
        const mates = [...now.rooms.values()]
          .map((people) => people.map(({ traveller }) => traveller))
          .find((people) => people.some(({ _id }) => _id === travellerId));
        const self = mates?.find(({ _id }) => _id === travellerId);
        const beforeMates = new Set(before?.togetherWith);
        const strangers = (mates ?? []).filter(
          (mate) =>
            self &&
            mate !== self &&
            !beforeMates.has(mate._id) &&
            !mayShare(self, mate, mates ?? [], now.travellers)
        );
        expect(strangers.map(({ fullName }) => fullName)).toEqual([]);
      }
      break;
    }
    case "undoRun": {
      const found = await as.query(api.crm.rooms.getTripRooms, { jobCardId });
      const run = found?.runs.find(({ undoneByName }) => undoneByName === null);
      if (run) {
        await as.mutation(api.crm.rooms.undoRun, { runId: run.id });
      }
      break;
    }
    case "sheet":
      await importSheet(
        { jobCardId, ops: as },
        "rooming",
        ["SURNAME", "GIVEN NAME", "Passport Number", "Gender", "ROOMING Category", "REMARKS"],
        ["Hotel", `Guest ${step}`, "", random.pick(["Male", "Female"]), "TWIN", roomName]
      );
      break;
    case "travelling":
      await as.mutation(api.crm.rooms.setTravelling, {
        travellerId: someone._id,
        travelling: Boolean(someone.cancellation),
      });
      break;
    case "confirm": {
      const { isOld, seenPeople } = await screenOf(world, roomName, random);
      const sent = as.mutation(api.crm.rooms.confirmRoom, {
        jobCardId,
        room: roomName,
        seenPeople,
      });
      if (isOld) {
        await expect(sent).rejects.toThrow(OLD_SCREEN);
        return "old screen";
      }
      await sent;
      confirmed.add(membersKey(await peopleIn(head, jobCardId, roomName)));
      break;
    }
    case "letAutomatic": {
      const found = await as.query(api.crm.rooms.getTripRooms, { jobCardId });
      const seen = found?.groups
        .flatMap(({ rooms }) => rooms)
        .find(({ people }) => people.some(({ id }) => id === someone._id))?.room;
      await as.mutation(api.crm.rooms.letAutomatic, {
        seenRoom: seen ?? "",
        travellerId: someone._id,
      });
      break;
    }
    default:
      await as.mutation(api.crm.travellers.update, {
        hotelAllocation: random.pick([roomName, roomName, "204", ""]),
        travellerId: someone._id,
      });
  }
  return kind;
}

/** What a run may do: with the switch on, move nobody staff placed; switched off, move nobody. */
async function checkRun(
  world: World,
  {
    before,
    byStaff,
    done,
    isOn,
  }: { before: string[]; byStaff: string[]; done: string[]; isOn: boolean }
) {
  if (!isOn) {
    const rooms = await allRooms(world);
    if (done.at(-1) === "undoRun") {
      // Staff asked for this one, and a large undo goes on in the background: nobody gets a room by it.
      const had = new Set(before);
      expect({ done, new: rooms.filter((room) => !had.has(room)) }).toEqual({ done, new: [] });
      return;
    }
    expect({ done, rooms }).toEqual({ done, rooms: before });
    return;
  }
  expect({ done, rooms: await staffRooms(world) }).toEqual({ done, rooms: byStaff });
  expect({ done, pairs: await wrongPairs(world) }).toEqual({ done, pairs: [] });
}

/** Switches automatic rooms the other way; on again, the rooms are looked at once. */
async function flipSwitch(world: World, isOn: boolean) {
  await switchAutomaticRooms(world.t, isOn ? "enabled" : "disabled");
  if (isOn) {
    await world.head.as.mutation(api.crm.rooms.fillNow, { jobCardId: world.jobCardId });
    await settle(world.t);
  }
}

/** Undo and staff writes that place somebody by themselves; the others leave rooms to the next run. */
const CHECKED_AT_ONCE = new Set(["confirm", "letAutomatic", "undoRun"]);

test("Any trip, any edits, sheets, moves and undos: nobody is put with somebody they may not share with", async () => {
  await forRandomCases(CASES, async (random) => {
    const t = testDb(true);
    const head = await staff(t, "Head", ["Operations Head"]);
    await switchAutomaticRooms(t, "enabled");
    const jobCardId = await trip(t, "JC-1");
    const world = { head, jobCardId, t };
    await head.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
    for (let index = 0; index < random.int(3, 8); index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: people are added one after another.
      await addPerson(head, jobCardId, `Guest ${index}`, {
        gender: random.pick(["Male", "Male", "Female", "Female", ""]),
      });
    }
    await settle(t);
    const moves: Moved[] = [];
    const confirmed = new Set<string>();
    let isOn = true;
    const done: string[] = [];
    for (let step = 0; step < STEPS; step += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: each step starts from what the last one left.
      const wrongBefore = new Set(await wrongPairs(world));
      const kind = await act(world, random, { confirmed, moves }, step).catch((error: Error) => {
        const isRefusal = error.name === "ConvexError" || error.message.includes("ConvexError");
        if (!isRefusal) {
          throw error;
        }
        return "refused";
      });
      done.push(kind);
      if (CHECKED_AT_ONCE.has(kind)) {
        const fresh = (await wrongPairs(world)).filter((pair) => !wrongBefore.has(pair));
        expect({ done, fresh }).toEqual({ done, fresh: [] });
      }
      const [byStaff, before] = await Promise.all([staffRooms(world), allRooms(world)]);
      await settle(t);
      await checkRun(world, { before, byStaff, done, isOn });
      // On or off, To do asks about exactly the rooms nothing on file explains.
      const { asked, expected } = await toAskAbout(world, confirmed);
      expect({ asked, done }).toEqual({ asked: expected, done });
      if (random.chance(5)) {
        isOn = !isOn;
        done.push(isOn ? "switch on" : "switch off");
        await flipSwitch(world, isOn);
      }
    }
  });
}, 240_000);
