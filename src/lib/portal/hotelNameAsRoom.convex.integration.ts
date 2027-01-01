import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../../../convex/_generated/api";
import {
  addPerson,
  batch,
  NOW,
  settle,
  staff,
  switchAutomaticRooms,
  TODAY,
  testDb,
  trip,
} from "../../../convex/crm/operations.fixture";
import { rowsOfSheet } from "../../../test-helpers/passengerImportSheets";

/** The "Hotel" columns of our own sheets write the name of the hotel where a room stands. It is no room. */
const NUMBERED = /^Room \d+$/;
const HOTEL = "Grand Palace Hotel";
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.stubEnv("ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const letters = (index: number) =>
  String.fromCharCode(65 + (index % 26), 65 + (Math.floor(index / 26) % 26));

async function world() {
  const t = testDb();
  const [head, jobCardId] = await Promise.all([
    staff(t, "Head", ["Operations Head"]),
    trip(t, "JC-1", { confirmedPax: 608 }),
  ]);
  const { as } = head;
  return {
    as,
    head,
    jobCardId,
    look: async () => {
      const [rooms, steps, progress, departure, check] = await Promise.all([
        as.query(api.crm.rooms.getTripRooms, { jobCardId }),
        as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY }),
        as.query(api.crm.tripPassports.getProgress, { jobCardId }),
        as.query(api.crm.tripPassports.getDeparture, { jobCardId, today: TODAY }),
        t.query(internal.crm.tripCounts.checkTrip, { jobCardId }),
      ]);
      const step = steps
        ?.flatMap((group) => group.steps)
        .find(({ step: name }) => name === "rooms");
      return {
        matches: check.matches,
        missing: [progress.missing.rooms, departure.roomsMissing],
        needs: step?.needs.map(({ code, count }) => `${code} ${count}`),
        offered: rooms?.fillOffered,
        rooms: rooms?.groups.reduce((sum, group) => sum + group.rooms.length, 0),
        waiting: rooms?.groups.reduce((sum, group) => sum + group.waiting.length, 0),
      };
    },
    people: () => t.run((ctx) => ctx.db.query("travellers").collect()),
    settled: () => t.finishAllScheduledFunctions(vi.runAllTimers, 5000),
    t,
  };
}
type World = Awaited<ReturnType<typeof world>>;

/** People as a sheet of ours brings them, with the name of the hotel in this column. */
async function upload({ as, jobCardId, settled }: World, column: string, count: number) {
  const rows = rowsOfSheet(
    "traveller",
    ["SURNAME", "GIVEN NAME", "Gender", column, "Dealer Name"],
    ...Array.from({ length: count }, (_, index) => [
      `S${letters(index)}`,
      `G${letters(index * 7)}${letters(index)}`,
      "Male",
      HOTEL,
      "D",
    ])
  );
  for (let from = 0; from < count; from += 50) {
    // biome-ignore lint/performance/noAwaitInLoops: parts of one sheet come one after another.
    await as.action(api.crm.importActions.commitPassengerImport, {
      jobCardId,
      rows: rows.slice(from, from + 50),
    });
  }
  await settled();
}

const grownUp = ({ t }: World) =>
  t.run(async (ctx) => {
    const all = await ctx.db.query("travellers").collect();
    await Promise.all(all.map(({ _id }) => ctx.db.patch("travellers", _id, { isMinor: false })));
  });

describe("608 people with the name of the hotel in their sheet", () => {
  test.each(["Hotel", "Hotel Allocation"])(
    "column %s: nobody has a room, before the hotel is added and after; the texts stay",
    async (column) => {
      const at = await world();
      await upload(at, column, 608);
      const texts = async () =>
        new Set((await at.people()).map(({ hotelAllocation }) => hotelAllocation));
      expect(await at.people()).toHaveLength(608);
      expect(await texts()).toEqual(new Set([HOTEL]));
      const nobody = { matches: true, missing: [608, 608], rooms: 0, waiting: 608 };
      expect(await at.look()).toMatchObject({
        ...nobody,
        needs: ["hotel_to_add 1", "people_without_room 608"],
      });

      await at.as.mutation(api.crm.ops.createHotel, { jobCardId: at.jobCardId, name: HOTEL });
      await at.settled();
      expect(await at.look()).toMatchObject({ ...nobody, needs: ["people_without_room 608"] });

      // One edit of one person asks nobody to look at a room.
      const [one] = await at.people();
      await at.as.mutation(api.crm.travellers.update, { gender: "Female", travellerId: one._id });
      await at.settled();
      expect(await at.look()).toMatchObject({ ...nobody, needs: ["people_without_room 608"] });
      expect((await at.people()).filter(({ roomToLookAt }) => roomToLookAt)).toEqual([]);
      expect(await texts()).toEqual(new Set([HOTEL]));

      // The list of people and the person say no room either, and the sheet's text is still there.
      const { page: listed } = await at.as.query(api.crm.travellers.listPage, {
        jobCardId: at.jobCardId,
        paginationOpts: { cursor: null, numItems: 100 },
      });
      expect(new Set(listed.map(({ room }) => room))).toEqual(new Set([""]));
      expect(new Set(listed.map(({ hotelAllocation }) => hotelAllocation))).toEqual(
        new Set([HOTEL])
      );
      const travellerId = one._id;
      const row = () => at.as.query(api.crm.travellers.getListRow, { travellerId });
      expect((await row())?.room).toBe("");
      await at.t.run((ctx) => ctx.db.patch("travellers", travellerId, { hotelAllocation: "12" }));
      expect((await row())?.room).toBe("12");
      await at.t.run((ctx) => ctx.db.patch("travellers", travellerId, { hotelAllocation: HOTEL }));

      // The rooming list has a column for the room, and it is empty. Our own list keeps the hotel.
      const access = await at.as.query(api.crm.staff.getMyPortalAccess, {});
      const printed = async (exportKind: "rooming" | "traveller") => {
        const page = await at.t.query(internal.crm.imports.getPassengerExportSourcePage, {
          access,
          exportKind,
          jobCardId: at.jobCardId,
          paginationOpts: { cursor: null, numItems: 20 },
          verifiedPassportsOnly: false,
        });
        return new Set(page.page.map(({ hotelAllocation }) => hotelAllocation));
      };
      expect(await printed("rooming")).toEqual(new Set([""]));
      expect(await printed("traveller")).toEqual(new Set([HOTEL]));

      const count = await at.t.query(internal.crm.hotelTexts.countHotelTexts, {});
      expect(count).toMatchObject({ isDone: true, people: 608, peopleWithRoom: 0, trips: 1 });
    },
    180_000
  );

  test("the button fills their rooms, and its undo brings the texts back", async () => {
    const at = await world();
    await upload(at, "Hotel", 608);
    await grownUp(at);
    await at.as.mutation(api.crm.ops.createHotel, { jobCardId: at.jobCardId, name: HOTEL });
    vi.setSystemTime(Date.now() + 60_000);
    await switchAutomaticRooms(at.t, "enabled", Date.now());
    await at.t.mutation(internal.crm.roomFill.fillOpenTrips, {});
    await at.settled();
    expect(await at.look()).toMatchObject({ needs: ["rooms_to_fill 608"], offered: true });

    await at.as.mutation(api.crm.rooms.fillNow, { jobCardId: at.jobCardId });
    await at.settled();
    expect(await at.look()).toMatchObject({
      matches: true,
      missing: [0, 0],
      needs: [],
      rooms: 304,
      waiting: 0,
    });
    expect(
      (await at.people()).every(({ hotelAllocation = "" }) => NUMBERED.test(hotelAllocation))
    ).toBe(true);

    const found = await at.as.query(api.crm.rooms.getTripRooms, { jobCardId: at.jobCardId });
    await at.as.mutation(api.crm.rooms.undoRun, { runId: String(found?.runs[0]?.id) });
    await at.settled();
    expect(await at.look()).toMatchObject({ matches: true, offered: true, rooms: 0, waiting: 608 });
    expect(new Set((await at.people()).map((one) => one.hotelAllocation))).toEqual(
      new Set([HOTEL])
    );
  }, 180_000);
});

describe("Rooms staff typed stay theirs", () => {
  test("two groups with 101 each, three people in it", async () => {
    const at = await world();
    const [first, second] = [
      await batch(at.t, at.jobCardId, "B01"),
      await batch(at.t, at.jobCardId, "B02"),
    ];
    for (const [travelBatchId, name] of [
      [first, "One"],
      [second, "Two"],
    ] as const) {
      for (const guest of ["A", "B", "C"]) {
        // biome-ignore lint/performance/noAwaitInLoops: people are added one after another.
        await addPerson(at.head, at.jobCardId, `${name} ${guest}`, {
          hotelAllocation: "101",
          roomType: "Triple",
          travelBatchId,
        });
      }
    }
    await settle(at.t);
    expect(await at.look()).toMatchObject({
      matches: true,
      missing: [0, 0],
      rooms: 2,
      waiting: 0,
    });
  });

  test("a hotel text beside them does not take their room, and a hotel for one person is one too", async () => {
    const at = await world();
    await addPerson(at.head, at.jobCardId, "In 101", { hotelAllocation: "101" });
    const lone = await addPerson(at.head, at.jobCardId, "Lone", {
      hotelAllocation: "Grand Palace",
    });
    await settle(at.t);
    // Without the hotel on the trip nobody can know that this is one.
    expect(await at.look()).toMatchObject({ missing: [0, 0], rooms: 2 });
    await at.as.mutation(api.crm.ops.createHotel, { jobCardId: at.jobCardId, name: HOTEL });
    await settle(at.t);
    expect(await at.look()).toMatchObject({ matches: true, missing: [1, 1], rooms: 1, waiting: 1 });

    // Put in a room by hand and taken out again, the text is back.
    const { before, press, room } = await at.as.mutation(api.crm.rooms.moveToRoom, {
      to: { kind: "newRoom" },
      travellerId: lone,
    });
    expect(await at.look()).toMatchObject({ missing: [0, 0], rooms: 2 });
    await at.as.mutation(api.crm.rooms.undoMove, {
      before,
      press,
      seenRoom: room ?? "",
      travellerId: lone,
    });
    const person = (await at.people()).find(({ _id }) => _id === lone);
    expect(person?.hotelAllocation).toBe("Grand Palace");
    expect(await at.look()).toMatchObject({ matches: true, missing: [1, 1], rooms: 1 });
  });
});
