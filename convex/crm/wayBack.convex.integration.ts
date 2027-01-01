import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  installImportEncryptionKey,
  setup,
  sheetRow,
} from "../../test-helpers/passengerImportHarness";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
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
 * A way back takes back only its own press. Alpha presses something, Beta chooses something after it, and
 * Alpha takes the press back: what Beta chose stands, also when it is the same value, there and back.
 */
const { rooms, travellers } = api.crm;
const DAY = 86_400_000;
installImportEncryptionKey();
beforeEach(() => {
  vi.useFakeTimers({ now: NOW - DAY, toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const NEW_ROOM = { kind: "newRoom" as const };
const NO_ROOM = { kind: "noRoom" as const };

async function world(
  size: number,
  { fields = {}, isKeptOut }: { fields?: Partial<Doc<"travellers">>; isKeptOut?: boolean } = {}
) {
  const t = testDb();
  const [alpha, beta] = [
    await staff(t, "Alpha", ["Operations Head"]),
    await staff(t, "Beta", ["Operations Head"]),
  ];
  const jobCardId = await trip(t, "JC-1", { confirmedPax: size });
  const at = Date.now();
  const ids = await t.run((ctx) =>
    Promise.all(
      Array.from({ length: size }, async (_, index) => {
        const id = await ctx.db.insert("travellers", {
          callingStatus: "Pending",
          createdAt: at,
          createdBy: "fixture",
          foodPreference: "Veg",
          fullName: `Guest ${index + 1}`,
          gender: "Male",
          guestType: "Client",
          isMinor: false,
          jobCardId,
          paymentType: "Company Paid",
          roomType: "Twin",
          ticketStatus: "Pending Issue",
          updatedAt: at,
          visaRequired: false,
          visaStatus: "Not Required",
          ...fields,
        });
        if (isKeptOut) {
          await ctx.db.insert("roomingListEntries", {
            createdAt: at,
            createdBy: "fixture",
            jobCardId,
            placedBy: "staff",
            roomType: "Twin",
            travellerId: id,
            updatedAt: at,
          });
        }
        return id;
      })
    )
  );
  await t.mutation(internal.crm.tripCounts.countTrip, { jobCardId });
  await settle(t);
  const read = async () => {
    const found = await alpha.as.query(rooms.getTripRooms, { jobCardId });
    if (!found) {
      throw new Error("expected the rooms");
    }
    return found;
  };
  return {
    alpha,
    beta,
    /** Switched on after these people came, so the trip waits for its button. */
    enable: async (since = NOW) => {
      vi.setSystemTime(NOW);
      await switchAutomaticRooms(t, "enabled", since);
      await t.mutation(internal.crm.roomFill.fillOpenTrips, {});
      await settle(t);
    },
    fill: async (args: { agreedTo?: number; letGo?: string[] } = {}) => {
      const answer = await alpha.as.mutation(rooms.fillNow, { jobCardId, ...args });
      await settle(t);
      return answer;
    },
    get: (id: Id<"travellers">) => t.run((ctx) => ctx.db.get("travellers", id)),
    hotel: async () => {
      await alpha.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Hotel Example" });
      await settle(t);
    },
    ids,
    inGroup: async (group: string | null) =>
      (await read()).groups.find(({ travelBatchId }) => travelBatchId === group),
    jobCardId,
    move: (who: Staff, travellerId: string, to: typeof NEW_ROOM | typeof NO_ROOM) =>
      who.as.mutation(rooms.moveToRoom, { to, travellerId }),
    read,
    /** The next part of something never comes. */
    stop: (name: string) =>
      t.run(async (ctx) => {
        const planned = await ctx.db.system.query("_scheduled_functions").collect();
        const next = planned.filter(
          (one) => one.name.endsWith(name) && one.state.kind === "pending"
        );
        expect(next).toHaveLength(1);
        await Promise.all(next.map(({ _id }) => ctx.scheduler.cancel(_id)));
      }),
    t,
    toGroup: async (who: Staff, travelBatchId: string, ...travellerIds: string[]) => {
      await who.as.mutation(travellers.updateMany, { travelBatchId, travellerIds });
      await settle(t);
    },
  };
}

describe("One room", () => {
  test("taken out, then moved to another group by a colleague: no room of the old group there", async () => {
    const { alpha, beta, ids, inGroup, jobCardId, move, t, toGroup } = await world(1);
    const [one] = ids;
    const [first, second] = [await batch(t, jobCardId, "A"), await batch(t, jobCardId, "B")];
    await toGroup(beta, first, one);
    await move(alpha, one, NEW_ROOM);
    const { before, press } = await move(alpha, one, NO_ROOM);
    const undo = () =>
      alpha.as.mutation(rooms.undoMove, { before, press, seenRoom: "", travellerId: one });
    await toGroup(beta, second, one);
    await expect(undo()).rejects.toThrow("this traveller stays as they are");
    expect((await inGroup(second))?.rooms).toEqual([]);
    await toGroup(beta, first, one);
    await expect(undo()).rejects.toThrow("this traveller stays as they are");
  });

  test("taken out and given the same room again by a colleague, it is the colleague's", async () => {
    const { alpha, beta, ids, move, read } = await world(1);
    const given = await move(alpha, ids[0], NEW_ROOM);
    await move(beta, ids[0], NO_ROOM);
    const again = await move(beta, ids[0], NEW_ROOM);
    expect(again.room).toBe(given.room);
    const undo = (press?: string) =>
      alpha.as.mutation(rooms.undoMove, {
        before: given.before,
        press,
        seenRoom: "Room 1",
        travellerId: ids[0],
      });
    await expect(undo(given.press)).rejects.toThrow(
      "The room was changed since, so this traveller stays in Room 1."
    );
    // The answer of a page from before the marks has no way back any more.
    await expect(undo()).rejects.toThrow("The room was changed since");
    expect((await read()).groups[0].rooms).toHaveLength(1);
  });

  test("a kind a colleague chose after the move stays recorded, and an empty room gets its own back", async () => {
    const { alpha, beta, get, ids, jobCardId, move, read } = await world(1, {
      fields: { notRecordedFields: ["roomType"] },
    });
    const [travellerId] = ids;
    const { before, press } = await move(alpha, travellerId, NEW_ROOM);
    await beta.as.mutation(travellers.updateMany, {
      roomType: "Twin",
      travellerIds: [travellerId],
    });
    await alpha.as.mutation(rooms.undoMove, { before, press, seenRoom: "Room 1", travellerId });
    expect((await get(travellerId))?.notRecordedFields).toBeUndefined();

    await move(alpha, travellerId, NEW_ROOM);
    await alpha.as.mutation(rooms.setRoomKind, {
      jobCardId,
      kind: "Triple",
      room: "Room 1",
      seenPeople: [travellerId],
    });
    await beta.as.mutation(travellers.updateMany, {
      roomType: "Twin",
      travellerIds: [travellerId],
    });
    const out = await move(alpha, travellerId, NO_ROOM);
    await alpha.as.mutation(rooms.undoMove, {
      before: out.before,
      press: out.press,
      seenRoom: "",
      travellerId,
    });
    expect((await read()).groups[0].rooms[0]).toMatchObject({ kind: "Triple", room: "Room 1" });
  });

  test("the kind of a room goes back, and whose own kind a colleague chose keeps it, by name", async () => {
    const { alpha, beta, enable, fill, get, hotel, ids, jobCardId, read } = await world(2);
    await enable();
    await hotel();
    await fill();
    const room = { jobCardId, room: "Room 1", travelBatchId: null };
    const set = (who: Staff, kind: "Double" | "Twin") =>
      who.as.mutation(rooms.setRoomKind, { ...room, kind, seenPeople: ids });
    const first = await set(alpha, "Double");
    await beta.as.mutation(travellers.updateMany, { roomType: "Single", travellerIds: [ids[0]] });
    const undo = (given: typeof first) =>
      alpha.as.mutation(rooms.undoRoomKind, { ...room, ...given, seenKind: "Double" });
    expect(await undo(first)).toEqual({
      note: "Guest 1 keeps the kind of room somebody chose since.",
    });
    expect((await get(ids[0]))?.roomType).toBe("Single");
    expect((await get(ids[1]))?.roomType).toBe("Twin");
    expect((await read()).groups[0].rooms[0].kind).toBe("Twin");
    // There and back by a colleague.
    const second = await set(alpha, "Double");
    await set(beta, "Twin");
    await set(beta, "Double");
    await expect(undo(second)).rejects.toThrow("The room was changed since");
  });
});

describe("Travelling, and guessed kinds", () => {
  test("not travelling, then travelling and not travelling again by a colleague: it stays", async () => {
    const { alpha, beta, get, ids } = await world(1);
    const [travellerId] = ids;
    const set = (who: Staff, travelling: boolean, more: { press?: string; undoes?: string } = {}) =>
      who.as.mutation(rooms.setTravelling, { travellerId, travelling, ...more });
    expect(await set(alpha, false, { press: "a" })).toMatchObject({ changed: true });
    await set(beta, true);
    await set(beta, false);
    expect(await set(alpha, true, { undoes: "a" })).toEqual({ changed: false, travelling: false });
    expect((await get(travellerId))?.cancellation).toBe(true);
    await set(beta, true);
    // Said by both: the second one's word stands when the first takes theirs back.
    await set(alpha, false, { press: "b" });
    expect(await set(beta, false)).toMatchObject({ changed: false });
    expect(await set(alpha, true, { undoes: "b" })).toMatchObject({ changed: false });
    await set(beta, true);
    await set(alpha, false, { press: "c" });
    expect(await set(alpha, true, { undoes: "c" })).toMatchObject({ changed: true });
    expect(await set(alpha, true, { undoes: "c" })).toMatchObject({ changed: false });
  });

  test("who dropped out at the last minute has done so again", async () => {
    const { alpha, get, ids } = await world(1, { fields: { lastMinuteDrop: true } });
    const set = (travelling: boolean, more: { press?: string; undoes?: string }) =>
      alpha.as.mutation(rooms.setTravelling, { travellerId: ids[0], travelling, ...more });
    await set(true, { press: "a" });
    expect(await get(ids[0])).toMatchObject({ cancellation: false, lastMinuteDrop: false });
    await set(false, { undoes: "a" });
    expect(await get(ids[0])).toMatchObject({ cancellation: false, lastMinuteDrop: true });
  });

  test("marks of more than a week go with the next change; of the room one stays, without its past", async () => {
    const { alpha, get, ids, move } = await world(1);
    const change = (values: { foodPreference?: "Jain"; travelHub?: string }) =>
      alpha.as.mutation(travellers.updateMany, { ...values, press: "a", travellerIds: ids });
    await change({ travelHub: "Delhi" });
    await move(alpha, ids[0], NEW_ROOM);
    await move(alpha, ids[0], NO_ROOM);
    vi.setSystemTime(Date.now() + 8 * DAY);
    await change({ foodPreference: "Jain" });
    const { foodPreference, room, ...others } = (await get(ids[0]))?.lastChanges ?? {};
    expect(others).toEqual({});
    expect(foodPreference).toHaveLength(1);
    expect(room).toEqual([expect.objectContaining({ had: "" })]);
  });

  test("only the guesses the screen showed are confirmed, with the kind it showed", async () => {
    const { alpha, beta, get, ids, jobCardId, t } = await world(3, {
      fields: { notRecordedFields: ["roomType"] },
    });
    await beta.as.mutation(rooms.setTravelling, { travellerId: ids[1], travelling: false });
    const people = await guessedKinds(alpha, jobCardId);
    expect(people.map(({ id }) => id)).toEqual([ids[0], ids[2]]);
    const late = await addPerson(beta, jobCardId, "Late");
    await t.run(async (ctx) => {
      await ctx.db.patch("travellers", late, { notRecordedFields: ["roomType"] });
      await ctx.db.patch("travellers", ids[2], { roomType: "Double" });
    });
    const answer = await alpha.as.mutation(rooms.confirmRoomTypes, { jobCardId, people });
    expect(answer).toEqual({ people: 1, travellerIds: [ids[0]] });
    expect((await get(ids[0]))?.notRecordedFields).toBeUndefined();
    for (const id of [ids[1], ids[2], late]) {
      expect((await get(id))?.notRecordedFields).toEqual(["roomType"]);
    }
  });
});

describe("A sheet, and a room, that say the same as a press", () => {
  test("taken back, what the sheet said again stays: hub, group and kind of room", async () => {
    const f = await setup();
    const upload = async (fields: Partial<Parameters<typeof rowWith>[0]>) => {
      await f.ops.action(api.crm.importActions.commitPassengerImport, {
        jobCardId: f.jobCardId,
        rows: [rowWith(fields)],
      });
      await settle(f.t);
    };
    const rowWith = (fields: {
      roomType?: "Double" | "Twin";
      travelBatchReference?: string;
      travelHub?: string;
    }) => ({
      ...sheetRow("GUEST", "ONE"),
      importKind: "rooming" as const,
      sourceRowNumber: 2,
      ...fields,
    });
    const one = async () => {
      const all = await f.t.run((ctx) => ctx.db.query("travellers").collect());
      return all.find(({ fullName }) => fullName.includes("ONE")) ?? expect.fail("No guest");
    };
    await upload({ roomType: "Twin", travelHub: "Delhi" });
    const [{ _id }, group] = [await one(), await batch(f.t, f.jobCardId, "B")];
    const press = (values: { roomType?: "Double"; travelBatchId?: string; travelHub?: string }) =>
      f.ops.mutation(travellers.updateMany, { ...values, press: "a", travellerIds: [_id] });
    await press({ travelHub: "Pune" });
    await press({ travelBatchId: group });
    await press({ roomType: "Double" });
    const { travelBatchReference } = await one();
    await upload({ roomType: "Double", travelBatchReference, travelHub: "Pune" });
    for (const field of ["travelHub", "travelBatchId", "roomType"] as const) {
      const answer = await f.ops.mutation(api.crm.putBack.putBack, {
        field,
        press: "a",
        travellerIds: [_id],
      });
      expect(answer).toMatchObject({ kept: 1 });
    }
    expect(await one()).toMatchObject({
      roomType: "Double",
      travelBatchId: group,
      travelHub: "Pune",
    });
  });

  test("a kind confirmed for many stays when a colleague gave a room with it since", async () => {
    const { alpha, beta, get, ids, jobCardId, move } = await world(1, {
      fields: { notRecordedFields: ["roomType"] },
    });
    const people = await guessedKinds(alpha, jobCardId);
    await alpha.as.mutation(rooms.confirmRoomTypes, { jobCardId, people, press: "a" });
    await move(beta, ids[0], NEW_ROOM);
    const answer = await alpha.as.mutation(api.crm.putBack.putBack, {
      field: "roomType",
      press: "a",
      travellerIds: ids,
    });
    expect(answer).toMatchObject({ kept: 1 });
    expect((await get(ids[0]))?.notRecordedFields).toBeUndefined();
  });
});

describe("Filling, and what it says first", () => {
  test("302 people kept out: asked, declined, and nobody is moved, also not later", async () => {
    const { enable, fill, hotel, ids, read } = await world(302, { isKeptOut: true });
    await enable(NOW - 2 * DAY);
    await hotel();
    const before = await read();
    expect(before.groups[0].waiting).toHaveLength(302);
    const asked = await fill({ letGo: ids });
    expect(asked).toEqual({ changed: 0, more: false, movesWithoutUndo: 302 });
    expect(await read()).toEqual(before);
    // Agreed to fewer than it moves by now, it asks again.
    expect(await fill({ agreedTo: 300, letGo: ids })).toEqual(asked);
    expect(await read()).toEqual(before);
    await fill({ agreedTo: 302, letGo: ids });
    expect((await read()).groups[0].rooms).toHaveLength(151);
  }, 60_000);

  test("whom a colleague gave a room meanwhile keeps it; taken back, the others are kept out again", async () => {
    const { alpha, beta, enable, fill, hotel, ids, move, read, t } = await world(3, {
      isKeptOut: true,
    });
    await enable(NOW - 2 * DAY);
    await hotel();
    await move(beta, ids[0], NEW_ROOM);
    await settle(t);
    await fill({ letGo: ids });
    const filled = await read();
    expect(filled.groups[0].rooms.map(({ people }) => people.length)).toEqual([1, 2]);
    expect(filled.groups[0].rooms[0]).toMatchObject({ setByStaff: true });
    await alpha.as.mutation(rooms.undoRun, { runId: filled.runs[0].id });
    await settle(t);
    const after = await read();
    expect(after.groups[0].rooms).toHaveLength(1);
    expect(after.groups[0].waiting.map(({ reason }) => reason)).toEqual([
      "left_out_by_staff",
      "left_out_by_staff",
    ]);
  });

  test("the first filling can be taken back after later changes, and with the switch off", async () => {
    const { alpha, enable, fill, hotel, jobCardId, read, t } = await world(2);
    await enable();
    await hotel();
    await fill();
    const first = (await read()).firstFilling;
    expect(first).toMatchObject({ isHalfUndone: false, people: 2 });
    for (const name of ["Late A", "Late B"]) {
      await addPerson(alpha, jobCardId, name);
    }
    await settle(t);
    await alpha.as.mutation(rooms.undoRun, { runId: (await read()).runs[0].id });
    await settle(t);
    expect((await read()).firstFilling).toMatchObject({ id: first?.id, people: 2 });
    await switchAutomaticRooms(t, "disabled");
    const off = await read();
    expect(off).toMatchObject({ automatic: false, firstFilling: { id: first?.id } });
    await alpha.as.mutation(rooms.undoRun, { runId: String(first?.id) });
    expect((await read()).firstFilling).toBeNull();
  });

  test("a first press that finds nobody a room can be taken back, also after somebody came", async () => {
    const { alpha, enable, fill, hotel, jobCardId, read, t } = await world(1);
    await enable();
    await hotel();
    expect((await fill()).changed).toBe(0);
    expect((await read()).firstFilling).toMatchObject({ people: 0 });
    await addPerson(alpha, jobCardId, "Late");
    await settle(t);
    const now = await read();
    expect(now.firstFilling).toMatchObject({ people: 2 });
    await alpha.as.mutation(rooms.undoRun, { runId: String(now.firstFilling?.id) });
    await settle(t);
    expect(await read()).toMatchObject({ fillOffered: true, firstFilling: null });
    expect((await read()).groups[0].waiting.map(({ reason }) => reason)).toEqual([
      "waits_for_button",
      "waits_for_button",
    ]);
  });

  test("people added in the very moment of the switch wait for the button", async () => {
    const { enable, hotel, read } = await world(2);
    await enable(NOW - DAY);
    await hotel();
    expect(await read()).toMatchObject({ fillOffered: true });
  });

  test("somebody of an unknown gender is no couple with whom they name", async () => {
    const { alpha, enable, fill, hotel, jobCardId, read } = await world(0);
    const add = (name: string, gender: string, guestCompanions = "") =>
      addPerson(alpha, jobCardId, name, { gender, guestCompanions, roomType: "Double" });
    await add("First Guest", "", "Second Guest");
    await add("Second Guest", "Male");
    await add("Third Guest", "", "Fourth Guest");
    await add("Fourth Guest", "");
    await enable();
    await hotel();
    await fill();
    expect((await read()).groups[0].rooms).toEqual([]);
  });
});

describe("Changing group", () => {
  test("an automatic change taken back leaves whoever changed group since where they are", async () => {
    const { alpha, beta, enable, fill, hotel, ids, inGroup, jobCardId, read, t, toGroup } =
      await world(2);
    const other = await batch(t, jobCardId, "B");
    await enable();
    await hotel();
    await fill();
    await beta.as.mutation(travellers.update, { gender: "Female", travellerId: ids[0] });
    await settle(t);
    const [run] = (await read()).runs;
    expect((await read()).groups.flatMap((group) => group.rooms)).toEqual([]);
    await toGroup(beta, other, ids[0]);
    await alpha.as.mutation(rooms.undoRun, { runId: run.id });
    await settle(t);
    expect((await inGroup(other))?.rooms).toEqual([]);
    expect((await inGroup(null))?.rooms.map(({ people }) => people.map(({ id }) => id))).toEqual([
      [ids[1]],
    ]);
  });

  test.each([true, false])(
    "the old room stays behind, typed or given; automatic: %s",
    async (on) => {
      const { alpha, beta, enable, get, hotel, inGroup, jobCardId, move, t, toGroup } =
        await world(0);
      const [first, second] = [await batch(t, jobCardId, "A"), await batch(t, jobCardId, "B")];
      const add = (name: string, hotelAllocation: string, travelBatchId: string) =>
        addPerson(alpha, jobCardId, name, { hotelAllocation, travelBatchId });
      const typed = await add("Typed", "Room 17", first);
      await add("Second", "Room 17", second);
      await add("Third", "Room 17", second);
      const [named, given] = [
        await add("Named", "Hotel Example", first),
        await add("Given", "", first),
      ];
      if (on) {
        await enable();
      }
      await hotel();
      await move(alpha, given, NEW_ROOM);
      await toGroup(beta, second, typed, named, given);
      expect((await inGroup(second))?.rooms.map(({ people }) => people.length)).toEqual([2]);
      expect((await get(typed))?.hotelAllocation).toBe("");
      expect((await get(typed))?.listSearchText).not.toContain("room 17");
      expect((await get(given))?.hotelAllocation).toBe("");
      expect((await get(named))?.hotelAllocation).toBe("Hotel Example");
      expect(await t.query(internal.crm.tripCounts.checkTrip, { jobCardId })).toMatchObject({
        matches: true,
      });
    }
  );

  test("a colleague's room in the new group stands when the change of group is taken back", async () => {
    const { alpha, beta, get, ids, inGroup, jobCardId, move, t } = await world(2);
    const group = await batch(t, jobCardId, "B");
    await alpha.as.mutation(travellers.updateMany, {
      press: "group",
      travelBatchId: group,
      travellerIds: ids,
    });
    await move(beta, ids[0], NEW_ROOM);
    const undone = await alpha.as.mutation(api.crm.putBack.putBack, {
      field: "travelBatchId",
      press: "group",
      travellerIds: ids,
    });
    expect(undone).toEqual({ changed: 1, changedIds: [ids[1]], kept: 1 });
    expect((await get(ids[1]))?.travelBatchId).toBeUndefined();
    expect((await inGroup(group))?.rooms).toHaveLength(1);
  });
});

describe("A room each", () => {
  test("the same number in another group, or given again, is another room", async () => {
    const { alpha, beta, hotel, ids, inGroup, jobCardId, move, t, toGroup } = await world(1);
    await hotel();
    const [first, second] = [await batch(t, jobCardId, "A"), await batch(t, jobCardId, "B")];
    const [one] = ids;
    await toGroup(beta, first, one);
    const give = () =>
      alpha.as.mutation(rooms.giveRoomEach, {
        jobCardId,
        travelBatchId: first,
        travellerIds: [one],
      });
    const back = (runId: string | null) =>
      alpha.as.mutation(rooms.takeBackRoomEach, { runId: String(runId) });
    const old = await give();
    await toGroup(beta, second, one);
    expect((await move(beta, one, NEW_ROOM)).room).toBe("Room 1");
    expect((await inGroup(first))?.roomEach).toBeNull();
    expect(await back(old.runId)).toMatchObject({ kept: 1, people: 0 });
    expect((await inGroup(second))?.rooms).toHaveLength(1);
    // Off the trip and on again by a colleague, the room is theirs too.
    await toGroup(beta, first, one);
    const next = await give();
    for (const travelling of [false, true]) {
      await beta.as.mutation(rooms.setTravelling, { travellerId: one, travelling });
    }
    expect(await back(next.runId)).toMatchObject({ kept: 1, people: 0 });
    expect((await inGroup(first))?.rooms).toHaveLength(1);
  });

  test("a guessed kind is a guess again", async () => {
    const { alpha, get, hotel, ids, jobCardId, read } = await world(1, {
      fields: { notRecordedFields: ["foodPreference", "roomType"] },
    });
    await hotel();
    const { runId } = await alpha.as.mutation(rooms.giveRoomEach, {
      jobCardId,
      travelBatchId: null,
      travellerIds: ids,
    });
    expect((await get(ids[0]))?.notRecordedFields).toEqual(["foodPreference"]);
    await alpha.as.mutation(rooms.takeBackRoomEach, { runId: String(runId) });
    expect((await read()).groups[0].waiting[0].roomTypeConfirmed).toBe(false);
  });
});

describe("A way back in parts whose next part never comes", () => {
  const undoneIn = (logs: Doc<"activityLogs">[], action: string) =>
    logs.filter((log) => log.action === action).map(({ message }) => message);

  test("608 of a first filling: it says so, is offered still, and goes on where it stopped", async () => {
    const { alpha, enable, fill, hotel, read, stop, t } = await world(608);
    await enable();
    await hotel();
    await fill();
    const runId = String((await read()).firstFilling?.id);
    const undo = () => alpha.as.mutation(rooms.undoRun, { runId });
    expect(await undo()).toMatchObject({ more: true, undone: 300 });
    await stop("rooms:undoNextPart");
    const logs = () => t.run((ctx) => ctx.db.query("activityLogs").collect());
    expect(undoneIn(await logs(), "rooms_undone")).toEqual([]);
    await expect(undo()).rejects.toThrow("being taken back now");
    vi.setSystemTime(Date.now() + 61_000);
    expect(await read()).toMatchObject({
      fillOffered: false,
      firstFilling: { id: runId, isHalfUndone: true, people: 308 },
    });
    await expect(fill()).rejects.toThrow("Take the rest back first");
    expect(await undo()).toMatchObject({ more: true });
    await settle(t);
    expect(await read()).toMatchObject({ fillOffered: true, firstFilling: null });
    expect((await read()).groups[0].rooms).toEqual([]);
    expect(undoneIn(await logs(), "rooms_undone")).toEqual([
      "JC-1: automatic room change undone for 608 people",
    ]);
    await expect(undo()).rejects.toThrow("undone already");
  }, 60_000);

  test("608 rooms for one each: the same", async () => {
    const { alpha, hotel, ids, jobCardId, read, stop, t } = await world(608);
    await hotel();
    const args = { jobCardId, travelBatchId: null, travellerIds: ids };
    const first = await alpha.as.mutation(rooms.giveRoomEach, args);
    const runId = String(first.runId);
    await alpha.as.mutation(rooms.giveRoomEach, { ...args, runId });
    await alpha.as.mutation(rooms.giveRoomEach, { ...args, runId });
    const back = () => alpha.as.mutation(rooms.takeBackRoomEach, { runId });
    expect(await back()).toEqual({ kept: 0, more: true, people: 300 });
    await stop("rooms:takeBackNextPart");
    vi.setSystemTime(Date.now() + 61_000);
    expect((await read()).groups[0].roomEach?.people).toBe(308);
    expect(await back()).toMatchObject({ more: true, people: 600 });
    await settle(t);
    expect((await read()).groups[0]).toMatchObject({ roomEach: null, rooms: [] });
    const logs = await t.run((ctx) => ctx.db.query("activityLogs").collect());
    expect(undoneIn(logs, "rooms_each_undone")).toEqual([
      "JC-1: a room each taken back for 608 people",
    ]);
  }, 60_000);
});
