import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { roomPart } from "./lib/roomPart";
import {
  addPerson,
  batch,
  NOW,
  peopleIn,
  type Staff,
  settle,
  staff,
  switchAutomaticRooms,
  TODAY,
  testDb,
  trip,
} from "./operations.fixture";

/** Trips that had people before Automatic rooms was switched on wait for a person to press the button. */
const BEFORE = NOW - 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers({ now: BEFORE, toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

async function roomsOf({ as }: Staff, jobCardId: Id<"jobCards">) {
  const found = await as.query(api.crm.rooms.getTripRooms, { jobCardId });
  const groups = found?.groups ?? [];
  return {
    offered: found?.fillOffered,
    reasons: [...new Set(groups.flatMap(({ waiting }) => waiting.map(({ reason }) => reason)))],
    rooms: groups.reduce((sum, { rooms }) => sum + rooms.length, 0),
    runs: (found?.runs ?? []).map(({ id }) => id),
    waiting: groups.reduce((sum, { waiting }) => sum + waiting.length, 0),
  };
}

/** The oldest change shown, which is the first filling. */
const oldestRun = ({ runs }: { runs: readonly string[] }) => String([...runs].pop());

async function roomNeeds({ as }: Staff, jobCardId: Id<"jobCards">) {
  const groups = await as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY });
  return (groups ?? []).flatMap(({ steps }) =>
    steps
      .filter(({ step }) => step === "rooms")
      .flatMap(({ needs }) => needs.map(({ code, count }) => `${code} ${count}`))
  );
}

/** `size` men from before the switch, which goes on afterwards. */
async function oldTrip(size: number) {
  const t = testDb({ bytesRead: 16_000_000 });
  const [head, jobCardId] = await Promise.all([
    staff(t, "Head", ["Operations Head"]),
    trip(t, "JC-OLD", { confirmedPax: size, travelStartDate: "2027-06-30" }),
  ]);
  const people = await t.run(async (ctx) => {
    const ids: Id<"travellers">[] = [];
    for (let index = 0; index < size; index += 1) {
      ids.push(
        await ctx.db.insert("travellers", {
          callingStatus: "Pending",
          cancellation: false,
          createdAt: BEFORE,
          createdBy: "import",
          domesticTravelRequired: false,
          foodPreference: "Veg",
          fullName: `Guest ${index}`,
          gender: "Male",
          guestType: "Client",
          isMinor: false,
          jobCardId,
          paymentType: "Company Paid",
          roomType: "Twin",
          ticketStatus: "Pending Issue",
          updatedAt: BEFORE,
          visaRequired: false,
          visaStatus: "Not Required",
        })
      );
    }
    return ids;
  });
  await t.mutation(internal.crm.tripCounts.countTrip, { jobCardId });
  vi.setSystemTime(NOW);
  await switchAutomaticRooms(t, "enabled");
  await t.mutation(internal.crm.roomFill.fillOpenTrips, {});
  await settle(t);
  return { head, jobCardId, people, t };
}

describe("A trip of 608 people from before the switch", () => {
  test("no change starts the first filling; the button does, and its undo takes it all back", async () => {
    const { head, jobCardId, people, t } = await oldTrip(608);
    expect(await roomsOf(head, jobCardId)).toMatchObject({
      offered: false,
      reasons: ["no_hotel"],
      rooms: 0,
    });
    await head.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
    await settle(t);
    for (const travellerId of people.slice(0, 9)) {
      await head.as.mutation(api.crm.travellers.remove, { travellerId });
    }
    await settle(t);
    await addPerson(head, jobCardId, "One More");
    await settle(t);
    expect(await roomsOf(head, jobCardId)).toEqual({
      offered: true,
      reasons: ["waits_for_button"],
      rooms: 0,
      runs: [],
      waiting: 600,
    });
    expect(await roomNeeds(head, jobCardId)).toEqual(["rooms_to_fill 600"]);
    expect(await t.run((ctx) => ctx.db.query("roomingListEntries").collect())).toEqual([]);

    expect(await head.as.mutation(api.crm.rooms.fillNow, { jobCardId })).toMatchObject({
      more: true,
    });
    await settle(t);
    const filled = await roomsOf(head, jobCardId);
    expect(filled).toMatchObject({ offered: false, rooms: 300, waiting: 0 });
    expect(filled.runs).toHaveLength(1);
    expect(await roomNeeds(head, jobCardId)).toEqual([]);

    await head.as.mutation(api.crm.rooms.undoRun, { runId: String(filled.runs[0]) });
    await settle(t);
    expect(await roomsOf(head, jobCardId)).toMatchObject({
      offered: true,
      reasons: ["waits_for_button"],
      rooms: 0,
      waiting: 600,
    });
    expect(await t.run((ctx) => ctx.db.query("roomingListEntries").collect())).toEqual([]);
  }, 60_000);
});

describe("Which trips wait", () => {
  test("after the press an old trip works like any other", async () => {
    const { head, jobCardId, t } = await oldTrip(2);
    await head.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
    await head.as.mutation(api.crm.rooms.fillNow, { jobCardId });
    await settle(t);
    await addPerson(head, jobCardId, "Late One");
    await addPerson(head, jobCardId, "Late Two");
    await settle(t);
    expect(await roomsOf(head, jobCardId)).toMatchObject({ offered: false, rooms: 2, waiting: 0 });
  });

  test("everybody deleted and others added: it still waits", async () => {
    const { head, jobCardId, people, t } = await oldTrip(2);
    await head.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
    for (const travellerId of people) {
      await head.as.mutation(api.crm.travellers.remove, { travellerId });
    }
    await addPerson(head, jobCardId, "New One");
    await addPerson(head, jobCardId, "New Two");
    await settle(t);
    expect(await roomsOf(head, jobCardId)).toMatchObject({ offered: true, rooms: 0, waiting: 2 });
  });

  test("a trip without people at the switch is new, and fills by itself", async () => {
    const { head, jobCardId, t } = await oldTrip(0);
    await head.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
    await settle(t);
    await addPerson(head, jobCardId, "New One");
    await addPerson(head, jobCardId, "New Two");
    await settle(t);
    expect(await roomsOf(head, jobCardId)).toMatchObject({ offered: false, rooms: 1, waiting: 0 });
  });

  test("switched off and on: people who came meanwhile wait, a trip filled before goes on", async () => {
    const { head, jobCardId, t } = await oldTrip(0);
    const filled = await trip(t, "JC-FILLED");
    for (const id of [jobCardId, filled]) {
      await head.as.mutation(api.crm.ops.createHotel, { jobCardId: id, name: "Synthetic Palace" });
    }
    await addPerson(head, filled, "First One");
    await addPerson(head, filled, "First Two");
    await settle(t);
    await switchAutomaticRooms(t, "disabled");
    for (const id of [jobCardId, filled]) {
      await addPerson(head, id, "Meanwhile One");
      await addPerson(head, id, "Meanwhile Two");
    }
    vi.setSystemTime(Date.now() + 60_000);
    await t.run(async (ctx) => {
      const [row] = await ctx.db.query("operationalControlStates").collect();
      await ctx.db.patch("operationalControlStates", row._id, {
        state: "enabled",
        updatedAt: Date.now(),
      });
    });
    await t.mutation(internal.crm.roomFill.fillOpenTrips, {});
    await settle(t);
    expect(await roomsOf(head, jobCardId)).toMatchObject({ offered: true, rooms: 0, waiting: 2 });
    expect(await roomsOf(head, filled)).toMatchObject({ offered: false, rooms: 2, waiting: 0 });
  });

  test("before the press nobody is given to automatic rooms, and only who may press it is offered it", async () => {
    const { head, jobCardId, people, t } = await oldTrip(2);
    await head.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
    await expect(
      head.as.mutation(api.crm.rooms.letAutomatic, { seenRoom: "", travellerId: people[0] })
    ).rejects.toThrow("Fill the rooms of this trip first");
    const reader = await staff(t, "Reader", ["Head of Ticketing"]);
    expect(await roomsOf(reader, jobCardId)).toMatchObject({
      offered: false,
      reasons: ["waits_for_button"],
    });
    await expect(reader.as.mutation(api.crm.rooms.fillNow, { jobCardId })).rejects.toThrow(
      "FORBIDDEN"
    );
  });
});

describe("Empty groups, and the size of the whole trip", () => {
  const groupsOf = async ({ as }: Staff, jobCardId: Id<"jobCards">) =>
    (await as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY })) ?? [];

  test("a group added to a trip whose people are there is not late, and the trip keeps its mismatch", async () => {
    vi.setSystemTime(NOW);
    const t = testDb();
    const [head, jobCardId] = await Promise.all([
      staff(t, "Head", ["Operations Head"]),
      trip(t, "JC-1", { confirmedPax: 2 }),
    ]);
    for (const name of ["One", "Two", "Three"]) {
      await addPerson(head, jobCardId, `Guest ${name}`);
    }
    // As the form saves it when the size is left blank: the size of the Job Card.
    await batch(t, jobCardId, "B01", { confirmedPax: 2 });
    const groups = await groupsOf(head, jobCardId);
    expect(
      groups.map(({ batchCode, emptyGroup, steps }) => [batchCode, emptyGroup, steps.length > 0])
    ).toEqual([
      ["B01", true, false],
      ["", false, true],
    ]);
    for (const group of groups) {
      expect(group.trip).toEqual({ confirmedPax: 2, travellers: 3 });
    }
    const { items } = await head.as.query(api.crm.tripSteps.listToDo, { today: TODAY });
    expect(items.filter(({ batchCode }) => batchCode === "B01")).toEqual([]);
  });

  test("a group whose own people have yet to come is still asked for", async () => {
    vi.setSystemTime(NOW);
    const t = testDb();
    const [head, jobCardId] = await Promise.all([
      staff(t, "Head", ["Operations Head"]),
      trip(t, "JC-1", { confirmedPax: 4 }),
    ]);
    const [first] = await Promise.all([
      batch(t, jobCardId, "B01", { confirmedPax: 2 }),
      batch(t, jobCardId, "B02", { confirmedPax: 2 }),
    ]);
    await addPerson(head, jobCardId, "Guest One", { travelBatchId: first });
    await addPerson(head, jobCardId, "Guest Two", { travelBatchId: first });
    const second = (await groupsOf(head, jobCardId)).find(({ batchCode }) => batchCode === "B02");
    expect(second?.emptyGroup).toBe(false);
    expect(second?.steps.find(({ step }) => step === "passports")?.needs).toEqual([
      { code: "passports_to_add", count: 2 },
    ]);
  });
});

describe("The kind of a whole room", () => {
  async function twinRoom() {
    vi.setSystemTime(NOW);
    const t = testDb();
    const [head, jobCardId] = await Promise.all([
      staff(t, "Head", ["Operations Head"]),
      trip(t, "JC-1"),
    ]);
    const ids = await Promise.all([
      addPerson(head, jobCardId, "Tom"),
      addPerson(head, jobCardId, "Raj"),
    ]);
    await head.as.mutation(api.crm.rooms.moveToRoom, {
      to: { kind: "newRoom" },
      travellerId: ids[0],
    });
    await head.as.mutation(api.crm.rooms.moveToRoom, {
      to: { kind: "room", room: "Room 1", seenPeople: [ids[0]] },
      travellerId: ids[1],
    });
    const everywhere = async () => {
      const found = await head.as.query(api.crm.rooms.getTripRooms, { jobCardId });
      const [room] = found?.groups[0]?.rooms ?? [];
      return await t.run(async (ctx) => ({
        card: room?.kind,
        entries: (await ctx.db.query("roomingListEntries").collect()).map((row) => row.roomType),
        onCard: room?.people.map(({ roomType }) => roomType),
        people: (await ctx.db.query("travellers").collect()).map((row) => row.roomType),
        searched: (await ctx.db.query("travellers").collect()).filter((row) =>
          row.listSearchText?.toLowerCase().includes("double")
        ).length,
      }));
    };
    return { everywhere, head, ids, jobCardId, t };
  }
  const all = (kind: string, searched: number) => ({
    card: kind,
    entries: [kind, kind],
    onCard: [kind, kind],
    people: [kind, kind],
    searched,
  });

  test("one change says the same on the card, the room and everybody in it; undo puts all back", async () => {
    const { everywhere, head, jobCardId } = await twinRoom();
    expect(await everywhere()).toEqual(all("Twin", 0));
    const seenPeople = await peopleIn(head, jobCardId, "Room 1");
    const { before, press } = await head.as.mutation(api.crm.rooms.setRoomKind, {
      jobCardId,
      kind: "Double",
      room: "Room 1",
      seenPeople,
    });
    expect(await everywhere()).toEqual(all("Double", 2));
    await head.as.mutation(api.crm.rooms.undoRoomKind, {
      before,
      jobCardId,
      press,
      room: "Room 1",
      seenKind: "Double",
    });
    expect(await everywhere()).toEqual(all("Twin", 0));
  });

  test("refused when it is too small, when others are in it, and to undo a kind that changed again", async () => {
    const { everywhere, head, ids, jobCardId } = await twinRoom();
    const set = (kind: "Double" | "Single" | "Triple", seenPeople: string[]) =>
      head.as.mutation(api.crm.rooms.setRoomKind, { jobCardId, kind, room: "Room 1", seenPeople });
    await expect(set("Single", [...ids])).rejects.toThrow("2 people do not fit in a Single room");
    await expect(set("Double", [ids[0]])).rejects.toThrow("changed meanwhile");
    expect(await everywhere()).toEqual(all("Twin", 0));
    const { before, press } = await set("Double", [...ids]);
    await set("Triple", [...ids]);
    await expect(
      head.as.mutation(api.crm.rooms.undoRoomKind, {
        before,
        jobCardId,
        press,
        room: "Room 1",
        seenKind: "Double",
      })
    ).rejects.toThrow("Triple room by now");
  });
});

describe("The undo of a change that fits in one step", () => {
  const MEN = ["Tom", "Raj", "Sam", "Ben", "Jim", "Leo"];
  const WOMEN = ["Ann", "Eve", "Ida", "Kim", "Mia", "Zoe"];
  /** Six Twins; then all twelve ask for a Triple, and one run moves them to four rooms. */
  async function moved() {
    vi.setSystemTime(NOW);
    const t = testDb();
    const [head, jobCardId] = await Promise.all([
      staff(t, "Head", ["Operations Head"]),
      trip(t, "JC-1"),
    ]);
    await switchAutomaticRooms(t, "enabled");
    await head.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
    const ids: Id<"travellers">[] = [];
    for (const name of [...MEN, ...WOMEN]) {
      const gender = MEN.includes(name) ? "Male" : "Female";
      ids.push(await addPerson(head, jobCardId, name, { gender }));
    }
    await settle(t);
    const roomOf = async () => {
      const found = await head.as.query(api.crm.rooms.getTripRooms, { jobCardId });
      return Object.fromEntries(
        (found?.groups[0]?.rooms ?? []).flatMap(({ kind, people, room }) =>
          people.map(({ fullName }) => [fullName, `${room} ${kind}`])
        )
      );
    };
    const before = await roomOf();
    for (const travellerId of ids) {
      await head.as.mutation(api.crm.travellers.update, { roomType: "Triple", travellerId });
    }
    await settle(t);
    const after = await roomOf();
    const found = await head.as.query(api.crm.rooms.getTripRooms, { jobCardId });
    const undo = () =>
      head.as.mutation(api.crm.rooms.undoRun, { runId: String(found?.runs[0]?.id) });
    return { after, before, found, head, jobCardId, roomOf, t, undo };
  }

  test("everybody is back where they were", async () => {
    const { after, before, found, roomOf, undo } = await moved();
    expect(new Set(Object.values(after)).size).toBe(4);
    expect(found?.runs[0]).toMatchObject({ canUndo: true });
    expect(await undo()).toMatchObject({ kept: 0, stayed: [] });
    expect(await roomOf()).toEqual(before);
  });

  test("somebody staff put in an old room keeps it, and who cannot go back stays and is named", async () => {
    const { after, before, head, jobCardId, roomOf, undo } = await moved();
    const inUse = new Set(Object.values(after).map((room) => room.split(" Triple")[0]));
    const [free = ""] = Object.values(before)
      .map((room) => room.replace(" Twin", ""))
      .filter((room) => !inUse.has(room));
    const lea = await addPerson(head, jobCardId, "Lea", { gender: "Female" });
    await head.as.mutation(api.crm.rooms.moveToRoom, {
      to: { kind: "room", room: free, seenPeople: [] },
      travellerId: lea,
    });
    const answer = await undo();
    const now = await roomOf();
    expect(now.Lea).toBe(`${free} Twin`);
    // Two people have no old room now. They keep two beds of their Triple, and so on: a room takes back
    // all it had or nobody.
    expect(answer.stayed.length).toBeGreaterThan(1);
    expect(answer.undone).toBeGreaterThan(0);
    expect(answer).toMatchObject({ kept: answer.stayed.length, undone: 12 - answer.stayed.length });
    const stayed = new Set(answer.stayed);
    for (const name of [...MEN, ...WOMEN]) {
      expect(now[name]).toBe((stayed.has(name) ? after : before)[name]);
    }
  });
});

describe("One filling at a time", () => {
  const parts = roomPart.people;
  beforeEach(() => {
    roomPart.people = 4;
  });
  afterEach(() => {
    roomPart.people = parts;
  });

  async function oldTripWithHotel(size: number) {
    const at = await oldTrip(size);
    const { head, jobCardId, t } = at;
    await head.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
    await settle(t);
    return { ...at, press: () => head.as.mutation(api.crm.rooms.fillNow, { jobCardId }) };
  }

  test("a second press is refused, and the first filling is one change that its undo takes back", async () => {
    const { head, jobCardId, press, t } = await oldTripWithHotel(14);
    expect(await press()).toMatchObject({ more: true });
    await expect(press()).rejects.toThrow("The rooms are being filled now.");
    // A guest who comes while it runs starts no filling of their own.
    await addPerson(head, jobCardId, "Late One");
    await addPerson(head, jobCardId, "Late Two");
    await settle(t);
    const filled = await roomsOf(head, jobCardId);
    expect(filled).toMatchObject({ rooms: 8, waiting: 0 });
    await head.as.mutation(api.crm.rooms.undoRun, {
      runId: oldestRun(filled),
    });
    await settle(t);
    expect(await roomsOf(head, jobCardId)).toMatchObject({ offered: true, rooms: 0, waiting: 16 });
  });

  test("one that stopped half way goes on as the same change", async () => {
    const { head, jobCardId, press, t } = await oldTripWithHotel(14);
    await press();
    await t.run(async (ctx) => {
      const planned = await ctx.db.system.query("_scheduled_functions").collect();
      const next = planned.filter(
        ({ name, state }) => name.endsWith("roomFill:fill") && state.kind === "pending"
      );
      expect(next).toHaveLength(1);
      await Promise.all(next.map(({ _id }) => ctx.scheduler.cancel(_id)));
    });
    await expect(press()).rejects.toThrow("The rooms are being filled now.");
    vi.setSystemTime(Date.now() + 61_000);
    expect(await press()).toMatchObject({ more: true, movesWithoutUndo: null });
    await settle(t);
    const filled = await roomsOf(head, jobCardId);
    expect(filled).toMatchObject({ rooms: 7, waiting: 0 });
    expect(filled.runs).toHaveLength(1);
    await head.as.mutation(api.crm.rooms.undoRun, { runId: String(filled.runs[0]) });
    await settle(t);
    expect(await roomsOf(head, jobCardId)).toMatchObject({ offered: true, rooms: 0, waiting: 14 });
  });

  test("an undo that stopped on the way is finished before the rooms are filled again", async () => {
    const { head, jobCardId, press, t } = await oldTripWithHotel(14);
    await press();
    await settle(t);
    const runId = oldestRun(await roomsOf(head, jobCardId));
    await head.as.mutation(api.crm.rooms.undoRun, { runId });
    vi.setSystemTime(Date.now() + 61_000);
    await expect(press()).rejects.toThrow("Take the rest back first");
    await head.as.mutation(api.crm.rooms.undoRun, { runId });
    await settle(t);
    await press();
    await settle(t);
    expect(await roomsOf(head, jobCardId)).toMatchObject({ rooms: 7, waiting: 0 });
  });

  test("the undo of the first filling takes a late guest out too, and leaves whom staff placed", async () => {
    const { head, jobCardId, press, t } = await oldTripWithHotel(3);
    await press();
    await settle(t);
    await addPerson(head, jobCardId, "Late");
    await settle(t);
    const chosen = await addPerson(head, jobCardId, "Chosen");
    await head.as.mutation(api.crm.rooms.moveToRoom, {
      to: { kind: "newRoom" },
      travellerId: chosen,
    });
    await settle(t);
    const filled = await roomsOf(head, jobCardId);
    expect(filled).toMatchObject({ rooms: 3, waiting: 0 });
    await head.as.mutation(api.crm.rooms.undoRun, {
      runId: oldestRun(filled),
    });
    await settle(t);
    expect(await roomsOf(head, jobCardId)).toMatchObject({ offered: true, rooms: 1, waiting: 4 });
    // The change that placed the late guest came after it, and is gone with it.
    const found = await head.as.query(api.crm.rooms.getTripRooms, { jobCardId });
    expect(found?.runs.map(({ canUndo }) => canUndo)).toEqual([false, false]);
    await expect(
      head.as.mutation(api.crm.rooms.undoRun, { runId: String(filled.runs[0]) })
    ).rejects.toThrow("undone already");
  });
});
