import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { roomPart } from "./lib/roomPart";
import {
  addPerson,
  NOW,
  peopleIn,
  type Staff,
  settle,
  staff,
  switchAutomaticRooms,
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

/** A late part of an undo must not empty rooms somebody filled again since. Made-up people only. */
describe("The undo of a first filling, part by part", () => {
  const parts = roomPart.people;
  beforeEach(() => {
    roomPart.people = 4;
  });
  afterEach(() => {
    roomPart.people = parts;
  });

  test("one that stopped on the way is finished before the rooms are filled again", async () => {
    const { head, jobCardId, t } = await oldTrip(14);
    await head.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
    await settle(t);
    await head.as.mutation(api.crm.rooms.fillNow, { jobCardId });
    await settle(t);
    const runId = oldestRun(await roomsOf(head, jobCardId));
    await head.as.mutation(api.crm.rooms.undoRun, { runId });
    vi.setSystemTime(Date.now() + 61_000);
    await head.as.mutation(api.crm.rooms.undoRun, { runId });
    await settle(t);
    await head.as.mutation(api.crm.rooms.fillNow, { jobCardId });
    await settle(t);
    expect(await roomsOf(head, jobCardId)).toMatchObject({ rooms: 7, waiting: 0 });
  });
});

test("switched off, putting the kind of a room back takes nobody out of it", async () => {
  const t = testDb();
  const head = await staff(t, "Head", ["Operations Head"]);
  await switchAutomaticRooms(t, "enabled", BEFORE - 1000);
  const jobCardId = await trip(t, "JC-OFF", { travelStartDate: "2027-06-30" });
  await head.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
  const [first] = [
    await addPerson(head, jobCardId, "Anna One", { gender: "Female" }),
    await addPerson(head, jobCardId, "Bina Two", { gender: "Female" }),
  ];
  await settle(t);
  await switchAutomaticRooms(t, "disabled");
  await head.as.mutation(api.crm.travellers.update, { gender: "Male", travellerId: first });
  await settle(t);
  const seenPeople = await peopleIn(head, jobCardId, "Room 1");
  expect(seenPeople).toHaveLength(2);
  const room = { jobCardId, room: "Room 1" };
  const { before, press } = await head.as.mutation(api.crm.rooms.setRoomKind, {
    ...room,
    kind: "Double",
    seenPeople,
  });
  await head.as.mutation(api.crm.rooms.undoRoomKind, {
    ...room,
    before,
    press,
    seenKind: "Double",
  });
  await settle(t);
  expect(await peopleIn(head, jobCardId, "Room 1")).toHaveLength(2);
});

test("a room each that is taken back already cannot be taken back again from an old screen", async () => {
  const t = testDb();
  const head = await staff(t, "Head", ["Operations Head"]);
  await switchAutomaticRooms(t, "disabled");
  const jobCardId = await trip(t, "JC-EACH", { travelStartDate: "2027-06-30" });
  await head.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
  const travellerIds = [await addPerson(head, jobCardId, "Anna One", { gender: "Female" })];
  const group = async () =>
    (await head.as.query(api.crm.rooms.getTripRooms, { jobCardId }))?.groups[0];
  const give = () =>
    head.as.mutation(api.crm.rooms.giveRoomEach, { jobCardId, travelBatchId: null, travellerIds });
  await give();
  const runId = String((await group())?.roomEach?.id);
  await head.as.mutation(api.crm.rooms.takeBackRoomEach, { runId });
  await settle(t);
  await give();
  await expect(head.as.mutation(api.crm.rooms.takeBackRoomEach, { runId })).rejects.toThrow(
    "taken back already"
  );
  await settle(t);
  expect((await group())?.rooms).toHaveLength(1);
});
