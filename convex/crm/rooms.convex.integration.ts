import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { answerDatabaseCallsTogether } from "../testSupport/databaseCallsTogether.fixture";
import { roomPart } from "./lib/roomPart";
import {
  addPerson,
  batch,
  guessedKinds,
  NOW,
  peopleIn,
  type Staff,
  settle,
  staff,
  switchAutomaticRooms,
  type TestDb,
  TODAY,
  testDb,
  trip,
} from "./operations.fixture";

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

async function rooms({ as }: Staff, jobCardId: Id<"jobCards">) {
  const found = await as.query(api.crm.rooms.getTripRooms, { jobCardId });
  return {
    rooms: (found?.groups ?? []).flatMap((group) =>
      group.rooms.map(
        ({ people, room }) =>
          `${group.batchCode}${room}: ${people
            .map(({ extraBed, fullName }) => fullName + (extraBed ? "+" : ""))
            .sort()
            .join(", ")}`
      )
    ),
    waiting: Object.fromEntries(
      (found?.groups ?? []).flatMap(({ waiting }) =>
        waiting.map(({ fullName, reason }) => [fullName, reason])
      )
    ),
  };
}

async function world(people: "empty" | "family" = "empty") {
  const t = testDb();
  const head = await staff(t, "Head", ["Operations Head"]);
  await switchAutomaticRooms(t, "enabled");
  const jobCardId = await trip(t, "JC-1");
  await head.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
  const add = (name: string, fields: Parameters<typeof addPerson>[3] = {}) =>
    addPerson(head, jobCardId, name, fields);
  const ids: Record<string, Id<"travellers">> = {};
  if (people === "family") {
    ids.dad = await add("Dad");
    ids.mum = await add("Mum", { gender: "Female" });
    ids.kid = await add("Kid", { guardianTravellerIds: [ids.dad, ids.mum], isMinor: true });
    ids.tom = await add("Tom");
    ids.raj = await add("Raj");
    ids.lea = await add("Lea", { gender: "Female" });
    await settle(t);
  }
  return { add, head, ids, jobCardId, t };
}
const idOf = (ids: Record<string, Id<"travellers">>, name: string) => {
  const id = ids[name];
  if (!id) {
    throw new Error(`Nobody is called ${name}`);
  }
  return id;
};

describe("Rooms fill themselves", () => {
  test("Family together, men together, the woman waits; lists and sheets show the room", async () => {
    const { head, ids, jobCardId, t } = await world("family");
    expect(await rooms(head, jobCardId)).toEqual({
      rooms: ["Room 1: Dad, Kid+, Mum", "Room 2: Raj, Tom"],
      waiting: { Lea: "nobody_to_share_with" },
    });
    const kid = await head.as.query(api.crm.travellers.getListRow, {
      travellerId: idOf(ids, "kid"),
    });
    expect(kid?.hotelAllocation).toBe("Room 1 (extra bed)");
    // The to-do list has one item for the one person without a room, and says "1 extra bed".
    const [group] =
      (await head.as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY })) ?? [];
    expect(group?.extraBeds).toBe(1);
    expect(group?.steps.find(({ step }) => step === "rooms")?.needs).toEqual([
      { code: "people_without_room", count: 1 },
    ]);
    const count = await head.as.query(api.crm.travellers.getRoomCountSummary, {
      jobCardId,
      jobCardPageComplete: true,
      visibleJobCardIds: [jobCardId],
    });
    expect(count.jobBreakdown[0]?.extraBeds).toBe(1);
    expect((await t.query(internal.crm.tripCounts.checkTrip, { jobCardId })).matches).toBe(true);
    const log = await t.run((ctx) =>
      ctx.db
        .query("activityLogs")
        .withIndex("by_entity", (q) => q.eq("entityType", "jobCard").eq("entityId", jobCardId))
        .collect()
    );
    expect(log.map(({ actorName, message }) => `${actorName}: ${message}`)).toEqual([
      "Automatic rooms: JC-1: 2 rooms changed automatically, 5 people given a room",
    ]);
  });

  test("Staff move one person, then two late travellers come: the moved one stays", async () => {
    const { add, head, ids, jobCardId, t } = await world("family");
    await head.as.mutation(api.crm.rooms.moveToRoom, {
      seenRoom: "Room 2",
      to: { kind: "newRoom" },
      travellerId: idOf(ids, "tom"),
    });
    await add("Late One");
    await add("Late Two");
    await settle(t);
    expect(await rooms(head, jobCardId)).toEqual({
      rooms: ["Room 1: Dad, Kid+, Mum", "Room 2: Late One, Raj", "Room 3: Tom"],
      waiting: { "Late Two": "nobody_to_share_with", Lea: "nobody_to_share_with" },
    });
  });

  test("A room typed in the traveller form counts as staff's and is never rewritten", async () => {
    const { add, head, ids, jobCardId, t } = await world("family");
    await head.as.mutation(api.crm.travellers.update, {
      hotelAllocation: "Suite 12",
      travellerId: idOf(ids, "raj"),
    });
    await add("Late One");
    await settle(t);
    expect((await rooms(head, jobCardId)).rooms).toEqual([
      "Room 1: Dad, Kid+, Mum",
      "Room 2: Late One, Tom",
      "Suite 12: Raj",
    ]);
    // Emptied by hand: out of the rooms, and not put back.
    await head.as.mutation(api.crm.travellers.update, {
      hotelAllocation: "",
      travellerId: idOf(ids, "tom"),
    });
    await settle(t);
    expect(await rooms(head, jobCardId)).toEqual({
      rooms: ["Room 1: Dad, Kid+, Mum", "Suite 12: Raj"],
      waiting: {
        "Late One": "nobody_to_share_with",
        Lea: "nobody_to_share_with",
        Tom: "left_out_by_staff",
      },
    });
    await head.as.mutation(api.crm.rooms.letAutomatic, {
      seenRoom: "",
      travellerId: idOf(ids, "tom"),
    });
    await settle(t);
    expect((await rooms(head, jobCardId)).rooms).toContain("Room 2: Late One, Tom");
  });

  test("The kind of room a rooming sheet writes is not a room, and does not take one away", async () => {
    const { head, ids, jobCardId, t } = await world("family");
    const before = await rooms(head, jobCardId);
    await head.as.mutation(api.crm.travellers.update, {
      hotelAllocation: "Twin",
      travellerId: idOf(ids, "tom"),
    });
    await settle(t);
    expect(await rooms(head, jobCardId)).toEqual(before);
    const tom = await t.run((ctx) => ctx.db.get("travellers", idOf(ids, "tom")));
    expect(tom?.hotelAllocation).toBe("Room 2");
  });

  test("A confirmed room keeps its people when somebody new would fit better", async () => {
    const { add, head, ids, jobCardId, t } = await world("family");
    await head.as.mutation(api.crm.rooms.confirmRoom, {
      jobCardId,
      room: "Room 2",
      seenPeople: await peopleIn(head, jobCardId, "Room 2"),
    });
    // Tom's friend arrives late. Without the confirmation the two would share.
    await add("Friend", { guestCompanions: "Tom" });
    await settle(t);
    expect((await rooms(head, jobCardId)).rooms).toContain("Room 2: Raj, Tom");
    await head.as.mutation(api.crm.travellers.remove, { travellerId: idOf(ids, "raj") });
    await settle(t);
    expect((await rooms(head, jobCardId)).rooms).toContain("Room 2: Tom");
  });

  test("Only people of one travel batch share, and a move to another batch gives up the room", async () => {
    const { add, head, jobCardId, t } = await world();
    const [first, second] = [
      await batch(t, jobCardId, "B01", { travelStartDate: "2027-01-05" }),
      await batch(t, jobCardId, "B02", { travelStartDate: "2027-02-05" }),
    ];
    const moving = await add("Asha", { gender: "Female", travelBatchId: first });
    await add("Bela", { gender: "Female", travelBatchId: first });
    await add("Chitra", { gender: "Female", travelBatchId: second });
    await settle(t);
    expect((await rooms(head, jobCardId)).rooms).toEqual(["B01Room 1: Asha, Bela"]);
    await head.as.mutation(api.crm.travellers.update, {
      travelBatchId: second,
      travellerId: moving,
    });
    await settle(t);
    expect(await rooms(head, jobCardId)).toEqual({
      rooms: ["B02Room 1: Asha, Chitra"],
      waiting: { Bela: "nobody_to_share_with" },
    });
  });

  test("Nothing happens without a hotel, after departure, or while it is switched off", async () => {
    const { add, head, jobCardId, t } = await world();
    const noHotel = await trip(t, "JC-2");
    const left = await trip(t, "JC-3", { travelStartDate: "2026-12-30" });
    await head.as.mutation(api.crm.ops.createHotel, { jobCardId: left, name: "Synthetic Lodge" });
    for (const id of [noHotel, left]) {
      await addPerson(head, id, "Tom");
      await addPerson(head, id, "Raj");
    }
    await settle(t);
    expect(await rooms(head, noHotel)).toEqual({
      rooms: [],
      waiting: { Raj: "no_hotel", Tom: "no_hotel" },
    });
    expect((await rooms(head, left)).rooms).toEqual([]);
    await switchAutomaticRooms(t, "disabled");
    await add("Tom");
    await add("Raj");
    await settle(t);
    expect(await rooms(head, jobCardId)).toEqual({
      rooms: [],
      waiting: { Raj: "automatic_rooms_off", Tom: "automatic_rooms_off" },
    });
    await expect(head.as.mutation(api.crm.rooms.fillNow, { jobCardId })).rejects.toThrow(
      "switched off"
    );
    expect(await t.run((ctx) => ctx.db.query("roomFillRequests").collect())).toEqual([]);
    // Switched on again, the open trips are looked at without waiting for a change.
    await switchAutomaticRooms(t, "enabled");
    await t.mutation(internal.crm.roomFill.fillOpenTrips, {});
    await settle(t);
    expect((await rooms(head, jobCardId)).rooms).toEqual(["Room 1: Raj, Tom"]);
  });
});

test("An Admin switches it on in Settings: open trips offer to fill their rooms, a closed one does not", async () => {
  vi.stubEnv("OPERATIONAL_CONTROL_TARGET_ID", "local-convex");
  vi.stubEnv("VERCEL_ENV", "development");
  vi.stubEnv("OPERATIONAL_CONTROL_SOURCE_REVISION", "working-tree");
  const t = testDb();
  const admin = await staff(t, "Admin", ["Admin"]);
  const target = {
    expectedTargetDeployment: "local-convex",
    expectedTargetEnvironment: "development",
    expectedTargetRevision: "working-tree",
    reason: "Rooms go live",
  };
  await t.mutation(internal.crm.settings.activateOperationalControlPlane, {
    commandId: "11111111-1111-4111-8111-111111111111",
    expectedRevision: 0,
    ...target,
  });
  const open = await trip(t, "JC-1");
  const closed = await trip(t, "JC-2", { status: "Closed" });
  for (const jobCardId of [open, closed]) {
    await admin.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
    await addPerson(admin, jobCardId, "Tom");
    await addPerson(admin, jobCardId, "Raj");
  }
  await settle(t);
  // Off by default.
  expect((await rooms(admin, open)).rooms).toEqual([]);
  vi.setSystemTime(Date.now() + 60_000);
  await admin.as.mutation(api.crm.settings.applyOperationalChangeSet, {
    changes: [{ expectedRevision: 1, key: "operations.automatic_rooms", state: "enabled" }],
    commandId: "22222222-2222-4222-8222-222222222222",
    restorationAfterMs: null,
    ...target,
  });
  await settle(t);
  // They had people before, so nobody is put in a room until somebody presses the button.
  expect(await rooms(admin, open)).toEqual({
    rooms: [],
    waiting: { Raj: "waits_for_button", Tom: "waits_for_button" },
  });
  await admin.as.mutation(api.crm.rooms.fillNow, { jobCardId: open });
  await settle(t);
  expect((await rooms(admin, open)).rooms).toEqual(["Room 1: Raj, Tom"]);
  expect((await rooms(admin, closed)).rooms).toEqual([]);
  vi.unstubAllEnvs();
});

describe("Two at once, and undo", () => {
  test("Two runs side by side leave one result", async () => {
    const { head, jobCardId, t } = await world();
    for (const name of ["Tom", "Raj", "Sam", "Ben"]) {
      await addPerson(head, jobCardId, name);
    }
    const stop = answerDatabaseCallsTogether();
    try {
      await Promise.all([
        head.as.mutation(api.crm.rooms.fillNow, { jobCardId }),
        head.as.mutation(api.crm.rooms.fillNow, { jobCardId }),
      ]);
    } finally {
      stop();
    }
    await settle(t);
    expect((await rooms(head, jobCardId)).rooms).toEqual(["Room 1: Raj, Tom", "Room 2: Ben, Sam"]);
    const saved = await t.run(async (ctx) => ({
      entries: (await ctx.db.query("roomingListEntries").collect()).length,
      runs: (await ctx.db.query("roomFillRuns").collect()).length,
    }));
    expect(saved).toEqual({ entries: 4, runs: 1 });
  });

  test("An undone change stays undone, and leaves alone who was moved since", async () => {
    const { add, head, ids, jobCardId, t } = await world("family");
    await head.as.mutation(api.crm.rooms.moveToRoom, {
      to: { kind: "newRoom" },
      travellerId: idOf(ids, "tom"),
    });
    // The oldest change is the last one listed.
    const run = async () =>
      (await head.as.query(api.crm.rooms.getTripRooms, { jobCardId }))?.runs.pop();
    const first = await run();
    expect(first?.people).toBe(5);
    const undone = await head.as.mutation(api.crm.rooms.undoRun, { runId: String(first?.id) });
    expect(undone).toEqual({ kept: 1, more: false, stayed: [], undone: 4 });
    await add("Late One");
    await settle(t);
    expect(await rooms(head, jobCardId)).toEqual({
      rooms: ["Room 3: Tom"],
      waiting: {
        Dad: "left_out_by_staff",
        Kid: "left_out_by_staff",
        "Late One": "nobody_to_share_with",
        Lea: "nobody_to_share_with",
        Mum: "left_out_by_staff",
        Raj: "left_out_by_staff",
      },
    });
    expect((await run())?.undoneByName).toBe("Head");
    await expect(
      head.as.mutation(api.crm.rooms.undoRun, { runId: String(first?.id) })
    ).rejects.toThrow("undone already");
  });

  test("A move from an old screen is refused, and so is a full room", async () => {
    const { head, ids, jobCardId } = await world("family");
    const move = async (seenRoom: string, room: string) =>
      head.as.mutation(api.crm.rooms.moveToRoom, {
        seenRoom,
        to: { kind: "room", room, seenPeople: await peopleIn(head, jobCardId, room) },
        travellerId: idOf(ids, "lea"),
      });
    await expect(move("Room 7", "Room 2")).rejects.toThrow("Look again");
    await expect(move("", "Room 2")).rejects.toThrow("Room 2 is full");
    expect(await move("", "Room 5")).toMatchObject({ before: null, room: "Room 5" });
  });
});

describe("A room each", () => {
  /** People nobody else shares with: women and men with a wish for no one, whom the filling leaves. */
  async function waitingTrip(count: number) {
    const all = await world();
    await switchAutomaticRooms(all.t, "disabled");
    const first = await all.add("Guest 0");
    await all.t.run(async (ctx) => {
      const row = await ctx.db.get("travellers", first);
      if (!row) {
        throw new Error("expected the person");
      }
      const { _creationTime, _id, ...fields } = row;
      await Promise.all(
        Array.from({ length: count - 1 }, (_, index) =>
          ctx.db.insert("travellers", { ...fields, fullName: `Guest ${index + 1}` })
        )
      );
    });
    const { head, jobCardId } = all;
    const group = async () => {
      const found = await head.as.query(api.crm.rooms.getTripRooms, { jobCardId });
      return found?.groups[0];
    };
    const give = (travellerIds: string[], runId?: string) =>
      head.as.mutation(api.crm.rooms.giveRoomEach, {
        jobCardId,
        runId,
        travelBatchId: null,
        travellerIds,
      });
    const waitingIds = async () => (await group())?.waiting.map(({ id }) => String(id)) ?? [];
    const takeBack = async () =>
      head.as.mutation(api.crm.rooms.takeBackRoomEach, {
        runId: String((await group())?.roomEach?.id),
      });
    return { ...all, give, group, takeBack, waitingIds };
  }

  test("20 people get a room each in one change, and one press takes all of it back", async () => {
    const { give, group, head, jobCardId, t, takeBack, waitingIds } = await waitingTrip(20);
    expect(await give(await waitingIds())).toMatchObject({ more: false, people: 20 });
    const given = await group();
    expect(given?.waiting).toEqual([]);
    expect(given?.rooms.map(({ people }) => people.length)).toEqual(new Array(20).fill(1));
    expect(given?.roomEach).toMatchObject({ byName: "Head", people: 20 });
    // It is no filling: the line about automatic rooms does not name it.
    expect((await head.as.query(api.crm.rooms.getTripRooms, { jobCardId }))?.runs).toEqual([]);
    expect(await takeBack()).toEqual({ kept: 0, more: false, people: 20 });
    await settle(t);
    const after = await group();
    expect(after?.rooms).toEqual([]);
    expect(after?.waiting).toHaveLength(20);
    expect(after?.roomEach).toBeNull();
    const left = await t.run((ctx) => ctx.db.query("roomingListEntries").collect());
    expect(left).toEqual([]);
    expect((await t.query(internal.crm.tripCounts.checkTrip, { jobCardId })).matches).toBe(true);
  });

  test("Taking it back that stopped on the way is gone on with, before anybody gets a new room", async () => {
    const parts = roomPart.people;
    roomPart.people = 4;
    try {
      const { give, group, t, takeBack, waitingIds } = await waitingTrip(8);
      const ids = await waitingIds();
      const { runId } = await give(ids);
      await give(ids, String(runId));
      expect(await takeBack()).toMatchObject({ more: true, people: 4 });
      expect(await waitingIds()).toHaveLength(4);
      await expect(give(ids)).rejects.toThrow("still being taken back");
      await expect(takeBack()).rejects.toThrow("being taken back now");
      vi.setSystemTime(Date.now() + 61_000);
      await expect(give(ids)).rejects.toThrow("Take the rest back first");
      expect((await group())?.roomEach?.people).toBe(4);
      expect(await takeBack()).toEqual({ kept: 0, more: false, people: 8 });
      // The part that comes late after all finds nothing left to do.
      expect(await give(ids)).toMatchObject({ people: 4 });
      await settle(t);
      expect((await group())?.waiting).toHaveLength(4);
    } finally {
      roomPart.people = parts;
    }
  });

  test("Who was moved, joined or given another kind since stays; the others go back", async () => {
    const { give, group, head, jobCardId, t, takeBack, waitingIds } = await waitingTrip(6);
    const ids = await waitingIds();
    await give(ids);
    const before = await group();
    const roomOf = (id: string) =>
      before?.rooms.find(({ people }) => people.some((one) => one.id === id))?.room ?? "";
    const [moved = "", host = "", kind = ""] = ids;
    await head.as.mutation(api.crm.rooms.moveToRoom, {
      to: { kind: "room", room: roomOf(host), seenPeople: [host] },
      travellerId: moved,
    });
    await head.as.mutation(api.crm.rooms.setRoomKind, {
      jobCardId,
      kind: "Double",
      room: roomOf(kind),
      seenPeople: [kind],
    });
    expect((await group())?.roomEach?.people).toBe(3);
    expect(await takeBack()).toEqual({ kept: 3, more: false, people: 3 });
    await settle(t);
    const after = await group();
    expect(after?.waiting.map(({ id }) => String(id)).sort()).toEqual(ids.slice(3).sort());
    expect(after?.rooms.map(({ people }) => people.length).sort()).toEqual([1, 2]);
  });

  test("608 people go in parts as one change; a stop half way is gone on with and taken back whole", async () => {
    const { give, group, t, takeBack, waitingIds } = await waitingTrip(608);
    const ids = await waitingIds();
    const first = await give(ids);
    expect(first).toMatchObject({ more: true, people: 300 });
    // The page was closed here. What is done can be taken back, and a new press goes on with it.
    expect((await group())?.roomEach?.people).toBe(300);
    const second = await give(await waitingIds());
    expect(second).toEqual({ more: true, people: 300, runId: first.runId });
    expect(await give(ids, String(first.runId))).toEqual({
      more: false,
      people: 8,
      runId: first.runId,
    });
    const whole = await group();
    expect(whole?.rooms).toHaveLength(608);
    expect(new Set(whole?.rooms.map(({ room }) => room)).size).toBe(608);
    expect(whole?.roomEach?.people).toBe(608);
    expect(await takeBack()).toEqual({ kept: 0, more: true, people: 300 });
    await settle(t);
    expect((await group())?.rooms).toEqual([]);
    expect((await group())?.waiting).toHaveLength(608);
  }, 60_000);

  test("Taken back while it still goes on, the next part gives nobody a room", async () => {
    const { give, group, t, takeBack, waitingIds } = await waitingTrip(320);
    const ids = await waitingIds();
    const { runId } = await give(ids);
    await takeBack();
    await settle(t);
    await expect(give(ids, String(runId))).rejects.toThrow("took these rooms back");
    expect((await group())?.rooms).toEqual([]);
  });

  test("The press of another trip or another group is refused, and stays as it was", async () => {
    const { give, head, jobCardId, t, waitingIds } = await waitingTrip(4);
    const ids = await waitingIds();
    const own = await staff(t, "Own", ["Operations"]);
    const otherTrip = await trip(t, "JC-2", { operationsOwnerId: String(own.id) });
    await own.as.mutation(api.crm.ops.createHotel, { jobCardId: otherTrip, name: "Sea View" });
    const other = await addPerson(own, otherTrip, "Not of this trip");
    const { runId } = await give(ids.slice(0, 2));
    const run = () => t.run((ctx) => ctx.db.query("roomFillRuns").first());
    const before = await run();
    const into = (
      who: typeof head,
      jobCardId_: typeof jobCardId,
      travelBatchId: string | null,
      id: string
    ) =>
      who.as.mutation(api.crm.rooms.giveRoomEach, {
        jobCardId: jobCardId_,
        runId: String(runId),
        travelBatchId,
        travellerIds: [id],
      });
    await expect(into(own, otherTrip, null, other)).rejects.toThrow("Room change not found");
    const batchId = await batch(t, jobCardId, "B1");
    const [, , third = ""] = ids;
    await head.as.mutation(api.crm.travellers.update, {
      travelBatchId: batchId,
      travellerId: third,
    });
    await expect(into(head, jobCardId, batchId, third)).rejects.toThrow("Room change not found");
    expect(before?.changes).toHaveLength(2);
    expect(await run()).toEqual(before);
  });

  test("Taken back in parts, a new press waits until all of it is back", async () => {
    const { give, group, t, takeBack, waitingIds } = await waitingTrip(320);
    const ids = await waitingIds();
    const { runId } = await give(ids);
    await give(ids, String(runId));
    await takeBack();
    await expect(give(await waitingIds())).rejects.toThrow("still being taken back");
    await settle(t);
    expect((await group())?.rooms).toEqual([]);
    expect(await give(ids)).toMatchObject({ people: 300 });
    await settle(t);
    expect((await group())?.rooms).toHaveLength(300);
  });

  test("Not without a hotel, not before the first filling, and not on an old screen", async () => {
    const t = testDb();
    const head = await staff(t, "Head", ["Operations Head"]);
    const jobCardId = await trip(t, "JC-1");
    const id = await addPerson(head, jobCardId, "Asha");
    const press = () =>
      head.as.mutation(api.crm.rooms.giveRoomEach, {
        jobCardId,
        travelBatchId: null,
        travellerIds: [id],
      });
    await expect(press()).rejects.toThrow("Add the hotel first");
    await head.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
    // Switched on after the trip had people: it waits for its first filling.
    await switchAutomaticRooms(t, "enabled", NOW + 1000);
    await expect(press()).rejects.toThrow("Fill the rooms of this trip first");
    await switchAutomaticRooms(t, "disabled");
    expect(await press()).toMatchObject({ people: 1 });
    expect(await press()).toEqual({ more: false, people: 0, runId: null });
  });

  test("Whoever may not change travellers gives and takes back nothing", async () => {
    const { give, group, jobCardId, t, waitingIds } = await waitingTrip(2);
    const ids = await waitingIds();
    await give(ids);
    const runId = String((await group())?.roomEach?.id);
    for (const role of ["Ticketing", "Sales", "Tour Manager"] as const) {
      const who = await staff(t, `Some ${role}`, [role]);
      await expect(
        who.as.mutation(api.crm.rooms.giveRoomEach, {
          jobCardId,
          travelBatchId: null,
          travellerIds: ids,
        })
      ).rejects.toThrow("FORBIDDEN");
      await expect(who.as.mutation(api.crm.rooms.takeBackRoomEach, { runId })).rejects.toThrow(
        "FORBIDDEN"
      );
    }
  });
});

describe("Not travelling, and one move taken back", () => {
  test("Somebody who does not travel leaves the counts and the room, and can come back", async () => {
    const { head, ids, jobCardId, t } = await world("family");
    const set = (name: string, travelling: boolean) =>
      head.as.mutation(api.crm.rooms.setTravelling, { travellerId: idOf(ids, name), travelling });
    const active = async () =>
      (await head.as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY }))?.[0]
        ?.travellers;
    expect(await active()).toBe(6);
    await set("raj", false);
    expect(await active()).toBe(5);
    await settle(t);
    expect(await rooms(head, jobCardId)).toEqual({
      rooms: ["Room 1: Dad, Kid+, Mum"],
      waiting: { Lea: "nobody_to_share_with", Tom: "nobody_to_share_with" },
    });
    await expect(
      head.as.mutation(api.crm.rooms.moveToRoom, {
        to: { kind: "newRoom" },
        travellerId: idOf(ids, "raj"),
      })
    ).rejects.toThrow("not travelling");
    await set("raj", true);
    await settle(t);
    expect(await active()).toBe(6);
    expect((await rooms(head, jobCardId)).rooms).toContain("Room 2: Raj, Tom");
    // The only parent left still has the child; without any the child waits.
    await set("dad", false);
    await set("mum", false);
    await settle(t);
    expect((await rooms(head, jobCardId)).waiting.Kid).toBe("guardian_not_in_group");
    expect((await t.query(internal.crm.tripCounts.checkTrip, { jobCardId })).matches).toBe(true);
  });

  test("With automatic rooms off, somebody who comes back does not overfill the old room", async () => {
    const { head, ids, jobCardId, t } = await world("family");
    await switchAutomaticRooms(t, "disabled");
    const set = (travelling: boolean) =>
      head.as.mutation(api.crm.rooms.setTravelling, { travellerId: idOf(ids, "raj"), travelling });
    await set(false);
    await head.as.mutation(api.crm.rooms.moveToRoom, {
      to: {
        kind: "room",
        room: "Room 2",
        seenPeople: await peopleIn(head, jobCardId, "Room 2"),
      },
      travellerId: idOf(ids, "lea"),
    });
    await set(true);
    expect(await rooms(head, jobCardId)).toEqual({
      rooms: ["Room 1: Dad, Kid+, Mum", "Room 2: Lea, Tom"],
      waiting: { Raj: "nobody_to_share_with" },
    });
  });

  test("A move taken back leaves the room automatic again, unless it filled up", async () => {
    const { add, head, ids, jobCardId, t } = await world("family");
    const before = await rooms(head, jobCardId);
    const travellerId = idOf(ids, "tom");
    const move = () =>
      head.as.mutation(api.crm.rooms.moveToRoom, { to: { kind: "newRoom" }, travellerId });
    const moved = await move();
    expect(moved).toMatchObject({
      before: { placedBy: "automatic", room: "Room 2" },
      room: "Room 3",
    });
    const undo = ({ press } = moved) =>
      head.as.mutation(api.crm.rooms.undoMove, {
        before: moved.before,
        press,
        seenRoom: "Room 3",
        travellerId,
      });
    expect(await undo()).toEqual({ note: null, room: "Room 2" });
    await settle(t);
    expect(await rooms(head, jobCardId)).toEqual(before);
    const found = await head.as.query(api.crm.rooms.getTripRooms, { jobCardId });
    expect(found?.groups[0]?.rooms.map(({ setByStaff }) => setByStaff)).toEqual([false, false]);
    await expect(undo()).rejects.toThrow("Look again");
    const again = await move();
    await add("Late One");
    await settle(t);
    await expect(undo(again)).rejects.toThrow("Room 2 is full");
  });
});

describe("Who may see and change rooms", () => {
  const attempts = (who: Staff, jobCardId: Id<"jobCards">, travellerId: Id<"travellers">) => [
    who.as.mutation(api.crm.rooms.moveToRoom, { to: { kind: "noRoom" }, travellerId }),
    who.as.mutation(api.crm.rooms.letAutomatic, { seenRoom: "", travellerId }),
    who.as.mutation(api.crm.rooms.setTravelling, { travellerId, travelling: false }),
    who.as.mutation(api.crm.rooms.undoMove, { before: null, seenRoom: "", travellerId }),
    who.as.mutation(api.crm.rooms.confirmRoom, { jobCardId, room: "Room 1", seenPeople: [] }),
    who.as.mutation(api.crm.rooms.confirmRoomTypes, { jobCardId, people: [] }),
    who.as.mutation(api.crm.rooms.fillNow, { jobCardId }),
  ];

  test("One press says the kinds nobody recorded are right, and leaves the rest open", async () => {
    const { add, head, jobCardId, t } = await world();
    const guessed = await add("Asha");
    await add("Bela");
    await t.run((ctx) =>
      ctx.db.patch("travellers", guessed, { notRecordedFields: ["foodPreference", "roomType"] })
    );
    await settle(t);
    const confirmed = async () =>
      (await head.as.query(api.crm.rooms.getTripRooms, { jobCardId }))?.groups
        .flatMap((group) => [...group.waiting, ...group.rooms.flatMap((room) => room.people)])
        .every(({ roomTypeConfirmed }) => roomTypeConfirmed);
    expect(await confirmed()).toBe(false);
    const people = await guessedKinds(head, jobCardId);
    const press = () => head.as.mutation(api.crm.rooms.confirmRoomTypes, { jobCardId, people });
    expect(await press()).toMatchObject({ people: 1 });
    expect(await confirmed()).toBe(true);
    const saved = await t.run((ctx) => ctx.db.get("travellers", guessed));
    expect(saved?.notRecordedFields).toEqual(["foodPreference"]);
    expect(await press()).toMatchObject({ people: 0 });
  });

  test("The kinds of a trip of 1,100 people are confirmed in parts, everybody once", async () => {
    const { add, head, jobCardId, t } = await world();
    const one = await add("Asha");
    await t.run(async (ctx) => {
      const row = await ctx.db.get("travellers", one);
      if (!row) {
        throw new Error("expected the person");
      }
      const { _creationTime, _id, ...fields } = row;
      await ctx.db.patch("travellers", one, { notRecordedFields: ["roomType"] });
      await Promise.all(
        Array.from({ length: 1099 }, () =>
          ctx.db.insert("travellers", { ...fields, notRecordedFields: ["roomType"] })
        )
      );
    });
    const people = await guessedKinds(head, jobCardId);
    expect(people).toHaveLength(1100);
    const press = (from: number, to: number) =>
      head.as.mutation(api.crm.rooms.confirmRoomTypes, {
        jobCardId,
        people: people.slice(from, to),
      });
    await expect(press(0, 501)).rejects.toThrow("up to 500");
    expect(await press(0, 500)).toMatchObject({ people: 500 });
    expect(await press(500, 1000)).toMatchObject({ people: 500 });
    expect(await press(900, 1100)).toMatchObject({ people: 100 });
  });

  test("Sales sees nothing; a tour manager sees the own group and changes nothing", async () => {
    const { add, head, jobCardId, t } = await world();
    const own = await batch(t, jobCardId, "B01", { travelStartDate: "2027-01-05" });
    const other = await batch(t, jobCardId, "B02", { travelStartDate: "2027-01-05" });
    const mine = await add("Asha", { roomType: "Single", travelBatchId: own });
    await add("Bela", { roomType: "Single", travelBatchId: other });
    await settle(t);
    const [sales, guide] = [
      await staff(t, "Seller", ["Sales"]),
      await staff(t, "Guide", ["Tour Manager"]),
    ];
    await head.as.mutation(api.crm.ops.createTourManager, {
      jobCardId,
      name: "Guide",
      staffId: guide.id,
      travelBatchId: own,
    });
    await expect(sales.as.query(api.crm.rooms.getTripRooms, { jobCardId })).rejects.toThrow(
      "FORBIDDEN"
    );
    expect((await rooms(guide, jobCardId)).rooms).toEqual(["B01Room 1: Asha"]);
    expect((await guide.as.query(api.crm.rooms.getTripRooms, { jobCardId }))?.runs).toEqual([]);
    for (const who of [sales, guide]) {
      for (const attempt of attempts(who, jobCardId, mine)) {
        await expect(attempt).rejects.toThrow("FORBIDDEN");
      }
    }
  });

  test("Operations changes its own trip only", async () => {
    const { add, jobCardId, t } = await world();
    const travellerId = await add("Asha", { roomType: "Single" });
    await settle(t);
    const stranger = await staff(t, "Stranger", ["Operations"]);
    expect(await stranger.as.query(api.crm.rooms.getTripRooms, { jobCardId })).toBeNull();
    for (const attempt of attempts(stranger, jobCardId, travellerId)) {
      await expect(attempt).rejects.toThrow("FORBIDDEN");
    }
  });
});

test("Deleting a trip leaves none of its counts or room rows behind", async () => {
  const { head, jobCardId, t } = await world("family");
  await head.as.mutation(api.crm.jobCards.remove, { jobCardId });
  await settle(t);
  const left = await t.run(async (ctx) => {
    const tables = [
      "roomFillRequests",
      "roomFillRuns",
      "roomingListEntries",
      "travellerCountMarks",
      "tripCounts",
    ] as const;
    const rows = await Promise.all(tables.map((table) => ctx.db.query(table).collect()));
    return rows.flat().length;
  });
  expect(left).toBe(0);
});

/** A small repeatable source of chance. */
function chance(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
}

const BEDS = { "Child with Bed": 0, Double: 2, "Family Room": 4, Single: 1, Triple: 3, Twin: 2 };

async function checkEverything(
  t: TestDb,
  head: Staff,
  jobCardId: Id<"jobCards">,
  byHand: Map<string, string | null>
) {
  const found = await head.as.query(api.crm.rooms.getTripRooms, { jobCardId });
  const seen = new Map<string, string>();
  for (const { rooms: groupRooms } of found?.groups ?? []) {
    for (const { kind, people, room, setByStaff } of groupRooms) {
      for (const person of people) {
        expect(seen.has(person.id), `${person.fullName} is in two rooms`).toBe(false);
        seen.set(person.id, room);
      }
      const extra = people.filter(({ extraBed }) => extraBed).length;
      expect(people.length - extra, `${room} is over its size`).toBeLessThanOrEqual(BEDS[kind]);
      if (!setByStaff && people.some(({ isMinor }) => isMinor === true)) {
        const guardians = await t.run(async (ctx) => {
          const members = await Promise.all(people.map(({ id }) => ctx.db.get("travellers", id)));
          return members
            .filter((member): member is Doc<"travellers"> => member?.isMinor === true)
            .map(({ firstGuardianTravellerId }) => firstGuardianTravellerId);
        });
        expect(guardians.every((id) => people.some((person) => person.id === id))).toBe(true);
      }
    }
  }
  for (const [travellerId, room] of byHand) {
    expect(seen.get(travellerId) ?? null, "a hand-made choice changed").toBe(room);
  }
  expect((await t.query(internal.crm.tripCounts.checkTrip, { jobCardId })).matches).toBe(true);
}

const KINDS = ["Twin", "Twin", "Double", "Triple", "Single"] as const;

/** A trip that chance changes the way people in the office do. */
async function randomTrip(seed: number) {
  const { add, head, jobCardId, t } = await world();
  const pick = chance(seed * 7919);
  const people: Id<"travellers">[] = [];
  const grownUps: Id<"travellers">[] = [];
  const byHand = new Map<string, string | null>();
  const oneOf = (ids: Id<"travellers">[]) => ids[pick(Math.max(1, ids.length))];
  const kind = () => KINDS[pick(KINDS.length)] ?? "Twin";
  const move = async (
    travellerId: Id<"travellers">,
    to: { kind: "newRoom" } | { kind: "noRoom" } | { kind: "room"; room: string }
  ) => {
    const saved = await head.as
      .mutation(api.crm.rooms.moveToRoom, {
        to:
          to.kind === "room" ? { ...to, seenPeople: await peopleIn(head, jobCardId, to.room) } : to,
        travellerId,
      })
      .catch((cause: unknown) => {
        expect(String(cause)).toContain("is full");
        return null;
      });
    if (saved) {
      byHand.set(travellerId, saved.room);
    }
  };
  let number = 0;
  const join = async () => {
    number += 1;
    const guardian = pick(4) === 0 ? oneOf(grownUps) : undefined;
    const id = await add(`Guest ${number}`, {
      gender: ["Male", "Female", "Male", "Female", ""][pick(5)] ?? "",
      guardianTravellerIds: guardian ? [guardian] : undefined,
      isMinor: Boolean(guardian),
      roomType: guardian ? "Child with Bed" : kind(),
    });
    people.push(id);
    if (!guardian) {
      grownUps.push(id);
    }
  };
  const changes = [
    join,
    async (id: Id<"travellers">) => {
      await t.run(async (ctx) => {
        const { patchWithE2eOwnership } = await import("./lib/e2eOwnership");
        await patchWithE2eOwnership(ctx, "travellers", id, { cancellation: true });
      });
      people.splice(people.indexOf(id), 1);
      byHand.delete(id);
    },
    async (id: Id<"travellers">) => {
      if (grownUps.includes(id)) {
        await head.as.mutation(api.crm.travellers.update, { roomType: kind(), travellerId: id });
      }
    },
    (id: Id<"travellers">) => move(id, { kind: pick(3) === 0 ? "noRoom" : "newRoom" }),
    (id: Id<"travellers">) => move(id, { kind: "room", room: `Room ${1 + pick(5)}` }),
  ];
  return {
    check: async () => {
      await settle(t);
      await checkEverything(t, head, jobCardId, byHand);
    },
    join,
    pick,
    step: async () => {
      const id = oneOf(people);
      await (id ? changes[pick(changes.length)]?.(id) : join());
    },
  };
}

test.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])(
  "Random people, edits, cancellations and moves keep every rule (%i)",
  async (seed) => {
    const group = await randomTrip(seed);
    for (let index = 0; index < 8; index += 1) {
      await group.join();
    }
    for (let index = 0; index < 14; index += 1) {
      await group.step();
      if (group.pick(2) === 0) {
        await group.check();
      }
    }
    await group.check();
  }
);

test("A man and a woman staff put together stay, and To do asks until staff confirm the room", async () => {
  const { head, ids, jobCardId, t } = await world("family");
  const roomToDo = async () => {
    const [group] =
      (await head.as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY })) ?? [];
    return group?.steps
      .find(({ step }) => step === "rooms")
      ?.needs.find(({ code }) => code === "people_in_room_to_look_at");
  };
  expect(await roomToDo()).toBeUndefined();
  const moved = await head.as.mutation(api.crm.rooms.moveToRoom, {
    to: { kind: "newRoom" },
    travellerId: idOf(ids, "lea"),
  });
  await settle(t);
  // Tom shares with Raj; staff take him out and put him with Lea, whom nothing joins to him.
  const travellerId = idOf(ids, "tom");
  const together = await head.as.mutation(api.crm.rooms.moveToRoom, {
    to: {
      kind: "room",
      room: moved.room ?? "",
      seenPeople: await peopleIn(head, jobCardId, moved.room ?? ""),
    },
    travellerId,
  });
  await settle(t);
  expect((await rooms(head, jobCardId)).rooms).toContain(`${moved.room}: Lea, Tom`);
  expect(await roomToDo()).toEqual({ code: "people_in_room_to_look_at", count: 2 });
  await head.as.mutation(api.crm.rooms.confirmRoom, {
    jobCardId,
    room: moved.room ?? "",
    seenPeople: await peopleIn(head, jobCardId, moved.room ?? ""),
  });
  await settle(t);
  expect(await roomToDo()).toBeUndefined();
  expect(await t.query(internal.crm.tripCounts.checkTrip, { jobCardId })).toMatchObject({
    matches: true,
  });
  // Out and back again: they were together before, so the undo is allowed.
  const out = await head.as.mutation(api.crm.rooms.moveToRoom, {
    to: { kind: "noRoom" },
    travellerId,
  });
  expect(out.before?.togetherWith).toEqual([idOf(ids, "lea")]);
  await head.as.mutation(api.crm.rooms.undoMove, {
    before: out.before,
    press: out.press,
    seenRoom: "",
    travellerId,
  });
  await settle(t);
  expect((await rooms(head, jobCardId)).rooms).toContain(`${moved.room}: Lea, Tom`);
  expect(together.before).toEqual({ placedBy: "automatic", room: "Room 2" });
});

test("Staff put a woman into a man's automatic room: he stays by their choice, and an undo frees him", async () => {
  const { head, ids, jobCardId, t } = await world("family");
  const before = await rooms(head, jobCardId);
  const raj = idOf(ids, "raj");
  await head.as.mutation(api.crm.rooms.moveToRoom, { to: { kind: "noRoom" }, travellerId: raj });
  const travellerId = idOf(ids, "lea");
  const moved = await head.as.mutation(api.crm.rooms.moveToRoom, {
    to: {
      kind: "room",
      room: "Room 2",
      seenPeople: await peopleIn(head, jobCardId, "Room 2"),
    },
    travellerId,
  });
  expect(moved.before).toEqual({
    madeByStaff: [idOf(ids, "tom")],
    placedBy: "automatic",
    room: null,
  });
  await settle(t);
  expect((await rooms(head, jobCardId)).rooms).toContain("Room 2: Lea, Tom");
  await head.as.mutation(api.crm.rooms.undoMove, {
    before: moved.before,
    press: moved.press,
    seenRoom: "Room 2",
    travellerId,
  });
  await head.as.mutation(api.crm.rooms.letAutomatic, { seenRoom: "", travellerId: raj });
  await settle(t);
  expect(await rooms(head, jobCardId)).toEqual(before);
});
