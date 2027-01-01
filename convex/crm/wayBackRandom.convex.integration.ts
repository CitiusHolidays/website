import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { firstOrder, orderCount } from "../../test-helpers/randomOrders";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  addPerson,
  batch,
  guessedKinds,
  NOW,
  type Staff,
  settle,
  staff,
  switchAutomaticRooms,
  testDb,
  trip,
} from "./operations.fixture";

/**
 * Two staff in any order. Alpha presses something, Beta chooses and takes back up to three things, and
 * Alpha takes the press back, sometimes twice. Three rules hold: what Beta chose stands; what nobody else
 * chose since is as before the press; and with nobody in between everything is as it was.
 *
 * The suite runs a fixed few orders; `test-helpers/randomOrders` says how to run many.
 */
const { rooms, travellers, visa } = api.crm;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const MOST = 2_147_483_647;
/** The same order for the same number. */
function chance(seed: number) {
  let state = ((seed * 48_271) % (MOST - 1)) + 1;
  const next = () => {
    state = (state * 48_271) % MOST;
    return state / MOST;
  };
  return {
    below: (most: number) => Math.floor(next() * most),
    likely: (share: number) => next() < share,
    // SAFETY: the callers hand over a list with something in it, and the index is within it.
    pick: <Item>(list: readonly Item[]) => list[Math.floor(next() * list.length)] as Item,
  };
}
type Chance = ReturnType<typeof chance>;

const FIELDS = {
  callingStatus: ["Pending", "Done", "No response"],
  foodPreference: ["Veg", "Jain", "Non-Veg"],
  guestType: ["Client", "Dealer", "Employee"],
  roomType: ["Single", "Twin", "Double"],
  travelBatchId: [],
  travelHub: ["", "Delhi", "Pune"],
} as const;
type Field = keyof typeof FIELDS;
const GUESSES = ["foodPreference", "guestType", "roomType", "visaRequired"] as const;
type Look = Record<string, Record<string, string>>;

interface Done {
  /** Who had the value already: it is chosen again with the press, and its way back leaves that. */
  again?: readonly string[];
  name: string;
  touched: readonly (readonly [id: string, aspect: string])[];
  undo: () => Promise<object | null>;
}

async function world(random: Chance, { isOld = false } = {}) {
  const t = testDb();
  const [alpha, beta] = [
    await staff(t, "Alpha", ["Operations Head", "Operations"]),
    await staff(t, "Beta", ["Operations Head", "Operations"]),
  ];
  const jobCardId = await trip(t, "JC-1", { confirmedPax: 4 });
  await alpha.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Hotel Example" });
  const groups = ["", ...[await batch(t, jobCardId, "A"), await batch(t, jobCardId, "B")]];
  const ids: Id<"travellers">[] = [];
  for (let index = 0; index < 4; index += 1) {
    const travelBatchId = isOld ? undefined : random.pick(groups) || undefined;
    ids.push(await addPerson(alpha, jobCardId, `Guest ${index}`, { travelBatchId }));
  }
  await t.run(async (ctx) => {
    for (const id of ids) {
      const notRecordedFields = GUESSES.filter(() => random.likely(0.3));
      await ctx.db.patch("travellers", id, { notRecordedFields });
    }
  });
  if (isOld) {
    vi.setSystemTime(Date.now() + 1000);
    await switchAutomaticRooms(t, "enabled", Date.now());
    await t.mutation(internal.crm.roomFill.fillOpenTrips, {});
  }
  await settle(t);
  const look = async () => {
    const found = await alpha.as.query(rooms.getTripRooms, { jobCardId });
    const places = (found?.groups ?? []).flatMap((group) => group.rooms);
    const seen: Look = {};
    await t.run(async (ctx) => {
      for (const id of ids) {
        const row = await ctx.db.get("travellers", id);
        const record = await ctx.db
          .query("visaRecords")
          .withIndex("by_travellerId", (q) => q.eq("travellerId", id))
          .unique();
        const place = places.find(({ people }) => people.some((one) => one.id === id));
        const guessed = new Set<string>(row?.notRecordedFields);
        seen[id] = {
          callingStatus: String(row?.callingStatus),
          foodPreference: `${row?.foodPreference} ${guessed.has("foodPreference")}`,
          going: String(!row?.cancellation),
          guestType: `${row?.guestType} ${guessed.has("guestType")}`,
          room: place?.room ?? "",
          roomKind: place?.kind ?? "",
          roomType: `${row?.roomType} ${guessed.has("roomType")}`,
          travelBatchId: `${row?.travelBatchId ?? ""} ${row?.travelBatchCode}`,
          travelHub: row?.travelHub ?? "",
          visaStatus: [
            row?.visaStatus,
            row?.visaRequired,
            guessed.has("visaRequired"),
            record?.status,
            record?.submittedAt,
            record?.approvedAt,
          ].join(" "),
        };
      }
    });
    return seen;
  };
  return { alpha, beta, groups, ids, jobCardId, look, t };
}
type World = Awaited<ReturnType<typeof world>>;

const without = (some: readonly string[], changed: readonly string[]) => {
  const reached = new Set(changed);
  return some.filter((id) => !reached.has(id));
};

const PRESSES = [
  "move",
  "move",
  "kind",
  "many",
  "many",
  "many",
  "visa",
  "going",
  "confirm",
  "each",
];

/** One press by one of them, if it is possible now, with its way back as the screen would send it. */
async function act(at: World, who: Staff, random: Chance, what: string): Promise<Done | null> {
  const { groups, ids, jobCardId, look } = at;
  const now = await look();
  const id = random.pick(ids);
  const groupOf = (one: string) => now[one].travelBatchId.split(" ")[0];
  const inRoom = (room: string, group: string) =>
    ids.filter((one) => now[one].room === room && groupOf(one) === group);
  const press = `${what} ${random.below(1e9)}`;
  const putBack = (field: Field | "visaStatus", travellerIds: readonly string[]) => () =>
    who.as.mutation(api.crm.putBack.putBack, { field, press, travellerIds: [...travellerIds] });
  switch (what) {
    case "confirm": {
      const people = await guessedKinds(who, jobCardId);
      const answer = await who.as.mutation(rooms.confirmRoomTypes, { jobCardId, people, press });
      return {
        name: `confirm ${answer.people}`,
        touched: answer.travellerIds.map((one) => [one, "roomType"] as const),
        undo: putBack("roomType", answer.travellerIds),
      };
    }
    case "each": {
      const group = groupOf(id);
      const waiting = ids.filter(
        (one) => groupOf(one) === group && !now[one].room && now[one].going === "true"
      );
      const { runId } = await who.as.mutation(rooms.giveRoomEach, {
        jobCardId,
        travelBatchId: group || null,
        travellerIds: waiting,
      });
      return runId
        ? {
            name: `a room each ${waiting.length}`,
            touched: waiting.flatMap((one) =>
              (["room", "roomKind", "roomType"] as const).map((aspect) => [one, aspect] as const)
            ),
            undo: () => who.as.mutation(rooms.takeBackRoomEach, { runId }),
          }
        : null;
    }
    case "going": {
      const travelling = now[id].going !== "true";
      await who.as.mutation(rooms.setTravelling, { press, travellerId: id, travelling });
      return {
        name: `travelling ${travelling}`,
        touched: [[id, "going"]],
        undo: () =>
          who.as.mutation(rooms.setTravelling, {
            travellerId: id,
            travelling: !travelling,
            undoes: press,
          }),
      };
    }
    case "kind": {
      const { room } = now[id];
      if (!room) {
        return null;
      }
      const seenPeople = inRoom(room, groupOf(id));
      const kind = random.pick(
        seenPeople.length > 1 ? (["Twin", "Double"] as const) : (["Single", "Twin"] as const)
      );
      const place = { jobCardId, room, travelBatchId: groupOf(id) || null };
      const given = await who.as.mutation(rooms.setRoomKind, { ...place, kind, seenPeople });
      return {
        name: `${room} is a ${kind}`,
        touched: seenPeople.flatMap((one) => [
          [one, "roomType"] as const,
          [one, "roomKind"] as const,
        ]),
        undo: () => who.as.mutation(rooms.undoRoomKind, { ...place, ...given, seenKind: kind }),
      };
    }
    case "move": {
      const others = ids.filter(
        (one) => one !== id && groupOf(one) === groupOf(id) && now[one].room !== now[id].room
      );
      const host = now[random.pick(others)]?.room;
      const to = random.pick([
        { kind: "newRoom" as const },
        { kind: "noRoom" as const },
        ...(host
          ? [{ kind: "room" as const, room: host, seenPeople: inRoom(host, groupOf(id)) }]
          : []),
      ]);
      const given = await who.as.mutation(rooms.moveToRoom, {
        seenRoom: now[id].room,
        to,
        travellerId: id,
      });
      return {
        name: `move to ${given.room}`,
        touched: [
          [id, "room"],
          [id, "roomKind"],
          // Who gives a room decides about the kind of it too.
          ...(given.room ? [[id, "roomType"] as const] : []),
        ],
        undo: () =>
          who.as.mutation(rooms.undoMove, {
            before: given.before,
            press: given.press,
            seenRoom: given.room ?? "",
            travellerId: id,
          }),
      };
    }
    case "visa": {
      const status = random.pick(["Submitted", "Approved", "Not Started"] as const);
      const some = ids.filter(() => random.likely(0.6));
      const { changedIds } = await who.as.mutation(visa.setMany, {
        press,
        status,
        travellerIds: some,
      });
      return {
        again: without(some, changedIds).map((one) => `${one} visaStatus`),
        name: `visa ${status} for ${some.length}`,
        touched: some.map((one) => [one, "visaStatus"] as const),
        undo: putBack("visaStatus", changedIds),
      };
    }
    default: {
      // SAFETY: these are the keys of that very object.
      const field = random.pick(Object.keys(FIELDS) as Field[]);
      const value = random.pick(field === "travelBatchId" ? groups : FIELDS[field]);
      const some = ids.filter(() => random.likely(0.6));
      const { changedIds } = await who.as.mutation(travellers.updateMany, {
        [field]: value,
        press,
        travellerIds: some,
      });
      return {
        again: without(some, changedIds).map((one) => `${one} ${field}`),
        name: `${field} ${value} for ${some.length}`,
        touched: some.map((one) => [one, field] as const),
        undo: putBack(field, changedIds),
      };
    }
  }
}

/** A refusal is an answer, and a press that is not possible now is none. */
const quietly = <Answer>(work: () => Promise<Answer>) => work().catch(() => null);

/** What became Beta's with one press, or null when Beta took it back and all is as before it. */
async function oneChoice(at: World, random: Chance) {
  const [before, done] = [
    await at.look(),
    await quietly(() => act(at, at.beta, random, random.pick(PRESSES))),
  ];
  await settle(at.t);
  if (!done) {
    return null;
  }
  const { again = [], name, touched, undo } = done;
  const after = await at.look();
  if (random.likely(0.25)) {
    await quietly(undo);
    await settle(at.t);
    if (JSON.stringify(await at.look()) === JSON.stringify(before)) {
      return again.length > 0 ? { keys: again, name: `${name}, taken back` } : null;
    }
  }
  const changed = at.ids.flatMap((id) =>
    Object.keys(after[id]).flatMap((aspect) =>
      before[id][aspect] === after[id][aspect] ? [] : [`${id} ${aspect}`]
    )
  );
  return { keys: [...touched.map(([id, aspect]) => `${id} ${aspect}`), ...changed], name };
}

/** What Beta does between the press and its way back, and every value that is Beta's by then. */
async function between(at: World, random: Chance) {
  const chosen = new Set<string>();
  const names: string[] = [];
  for (let left = random.below(4); left > 0; left -= 1) {
    vi.setSystemTime(Date.now() + 1000);
    const choice = await oneChoice(at, random);
    for (const key of choice?.keys ?? []) {
      chosen.add(key);
    }
    names.push(...(choice ? [choice.name] : []));
  }
  return { chosen, names };
}

/** Presses for many people and who travels go back one person at a time, whatever else was changed. */
const BY_PERSON = new Set([...Object.keys(FIELDS), "going", "visaStatus"]);

async function oneOrder(seed: number) {
  vi.setSystemTime(NOW);
  const random = chance(seed);
  const at = await world(random);
  for (const what of ["move", "each", "kind", "many", "visa"]) {
    if (random.likely(0.6)) {
      await quietly(() => act(at, at.alpha, random, what));
    }
  }
  await settle(at.t);
  const first = await at.look();
  const what = random.pick(PRESSES);
  const mine = await quietly(() => act(at, at.alpha, random, what));
  if (!mine) {
    return [];
  }
  await settle(at.t);
  const [pressed, { chosen, names }] = [await at.look(), await between(at, random)];
  const before = await at.look();
  await quietly(mine.undo);
  if (random.likely(0.3)) {
    await quietly(mine.undo);
  }
  await settle(at.t);
  const after = await at.look();
  const touched = new Set(mine.touched.map(([id, aspect]) => `${id} ${aspect}`));
  return at.ids.flatMap((id) =>
    Object.keys(after[id]).flatMap((aspect) => {
      const key = `${id} ${aspect}`;
      const story = `${seed}: ${mine.name}; ${names.join("; ") || "nobody"}; undo. ${aspect} of ${id}: ${first[id][aspect]} > ${pressed[id][aspect]} > ${before[id][aspect]} > ${after[id][aspect]}`;
      if (chosen.has(key) && before[id][aspect] !== after[id][aspect]) {
        return [`Beta's choice is gone. ${story}`];
      }
      const isSomebodyElses =
        chosen.has(key) ||
        (aspect === "travelBatchId" && chosen.has(`${id} room`)) ||
        // A move, a room each and the kind of a room go back as a whole, or not at all.
        (["each", "kind", "move"].includes(what) && names.length > 0);
      const isMine = touched.has(key) && BY_PERSON.has(aspect) && !isSomebodyElses;
      // Whoever changes group gives up the room, which the question says: it does not come back.
      const isGivenUp = mine.name.startsWith("travelBatchId") && aspect.startsWith("room");
      const isBack =
        first[id][aspect] === after[id][aspect] || (isGivenUp && aspect !== "roomType");
      return (names.length === 0 || isMine) && !isBack ? [`Not taken back. ${story}`] : [];
    })
  );
}

test(`what others chose since stands, and the rest goes back: ${orderCount} orders of two staff`, async () => {
  const wrong: string[] = [];
  for (let seed = firstOrder; seed < firstOrder + orderCount; seed += 1) {
    wrong.push(...(await oneOrder(seed)));
  }
  expect(wrong).toEqual([]);
}, 1_200_000);

test("the first filling taken back leaves every room somebody chose since", async () => {
  const wrong: string[] = [];
  for (let seed = firstOrder; seed < firstOrder + orderCount / 4; seed += 1) {
    vi.setSystemTime(NOW);
    const random = chance(seed);
    const at = await world(random, { isOld: true });
    await at.alpha.as.mutation(rooms.fillNow, { jobCardId: at.jobCardId });
    await settle(at.t);
    const names: string[] = [];
    const count = random.below(4);
    for (let index = 0; index < count; index += 1) {
      vi.setSystemTime(Date.now() + 1000);
      const done = await quietly(() => act(at, at.beta, random, random.pick(PRESSES)));
      names.push(done?.name ?? "");
      await settle(at.t);
    }
    const read = () => at.alpha.as.query(rooms.getTripRooms, { jobCardId: at.jobCardId });
    const placed = async () =>
      (await read())?.groups.flatMap((group) =>
        group.rooms.flatMap(({ kind, people, room }) =>
          people.map(({ id, placedBy }) => ({ id, kind, placedBy, room }))
        )
      ) ?? [];
    const before = await placed();
    const runId = (await read())?.firstFilling?.id;
    await at.alpha.as.mutation(rooms.undoRun, { runId: String(runId) });
    await settle(at.t);
    const after = await placed();
    const byStaff = before.filter(({ placedBy }) => placedBy === "staff");
    if (JSON.stringify(after) !== JSON.stringify(byStaff)) {
      wrong.push(`${seed}: ${names.join("; ")}. ${JSON.stringify({ after, byStaff })}`);
    }
  }
  expect(wrong).toEqual([]);
}, 1_200_000);

const PLACE = new Set(["room", "roomKind"]);

/** What Beta does after an automatic change, and only what Beta named with it. */
async function namedByBeta(at: World, random: Chance) {
  const keys = new Set<string>();
  const names: string[] = [];
  for (let left = random.below(3); left > 0; left -= 1) {
    vi.setSystemTime(Date.now() + 1000);
    const done = await quietly(() => act(at, at.beta, random, random.pick(PRESSES)));
    await settle(at.t);
    names.push(...(done ? [done.name] : []));
    for (const [id, aspect] of done?.touched ?? []) {
      keys.add(`${id} ${aspect}`);
    }
  }
  return { keys, names };
}

test("an automatic change taken back changes rooms only, and no room somebody chose since", async () => {
  const wrong: string[] = [];
  let taken = 0;
  for (let seed = firstOrder; seed < firstOrder + orderCount / 2; seed += 1) {
    vi.setSystemTime(NOW);
    const random = chance(seed);
    const at = await world(random, { isOld: true });
    const { alpha, beta, ids, jobCardId, look, t } = at;
    await alpha.as.mutation(rooms.fillNow, { jobCardId });
    await settle(t);
    const read = () => alpha.as.query(rooms.getTripRooms, { jobCardId });
    const first = await look();
    const filled = (await read())?.runs[0]?.id;
    vi.setSystemTime(Date.now() + 1000);
    await beta.as.mutation(travellers.update, { gender: "Female", travellerId: random.pick(ids) });
    await settle(t);
    const run = (await read())?.runs[0];
    if (!run || run.id === filled) {
      continue;
    }
    const { keys, names } = await namedByBeta(at, random);
    const before = await look();
    const answer = await quietly(() => alpha.as.mutation(rooms.undoRun, { runId: run.id }));
    await settle(t);
    const after = await look();
    taken += answer?.undone ? 1 : 0;
    const isWhole = names.length === 0 && answer?.kept === 0;
    const all = ids.flatMap((id) => Object.keys(after[id]).map((aspect) => ({ aspect, id })));
    wrong.push(
      ...all.flatMap(({ aspect, id }) => {
        const stays = !PLACE.has(aspect) || keys.has(`${id} ${aspect}`);
        const [was, now, then] = [first, before, after].map((seen) => seen[id][aspect]);
        const isRight = stays ? then === now : !isWhole || aspect !== "room" || then === was;
        return isRight
          ? []
          : [
              `${seed}: ${names.join("; ") || "nobody"}. ${aspect} of ${id}: ${was} > ${now} > ${then}`,
            ];
      })
    );
  }
  expect(wrong).toEqual([]);
  expect(taken).toBeGreaterThan(orderCount / 40);
}, 1_200_000);
