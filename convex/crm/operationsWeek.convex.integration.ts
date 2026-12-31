import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  addPerson,
  NOW,
  setPassport,
  settle,
  staff,
  switchAutomaticRooms,
  testDb,
  trip,
} from "./operations.fixture";
import { indiaCalendarDate, shiftCalendarDate } from "./referenceTimePolicy";

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

/**
 * One week of an Operations executive, through the functions the screens call: a trip that leaves in
 * twelve days goes from a handful of names to ready, and the list says each morning what is left.
 */
test("A week in Operations, morning by morning", async () => {
  const t = testDb();
  const head = await staff(t, "Head", ["Operations Head"]);
  const asha = await staff(t, "Asha", ["Operations"]);
  await switchAutomaticRooms(t, "enabled");
  const start = shiftCalendarDate(indiaCalendarDate(NOW), 12);
  const jobCardId = await trip(t, "JC-0018-ES", {
    confirmedPax: 6,
    operationsOwnerId: asha.id,
    travelEndDate: shiftCalendarDate(start, 6),
    travelStartDate: start,
  });
  let day = 0;
  const morning = async () => {
    vi.setSystemTime(NOW + day * 86_400_000);
    day += 1;
    const { items, underWay } = await asha.as.query(api.crm.tripSteps.listToDo, {
      today: indiaCalendarDate(Date.now()),
    });
    const words = (rows: typeof items | typeof underWay) =>
      rows.map(
        ({ daysLate, needs, step, underWay: running }) =>
          `${step} ${daysLate}: ${[...needs, ...running].map(({ code, count }) => `${count} ${code}`).join(", ")}`
      );
    return { alone: words(underWay), toDo: words(items) };
  };
  const add = (name: string, fields: Parameters<typeof addPerson>[3]) =>
    addPerson(asha, jobCardId, name, { visaRequired: true, ...fields });

  // Monday: nobody is on the trip yet, and nothing is asked twice.
  expect(await morning()).toEqual({
    alone: [],
    toDo: [
      "passports 18: 6 passports_to_add",
      "rooms -2: 1 hotel_to_add",
      "tourManager -5: 1 tour_manager_to_choose",
    ],
  });
  const dad = await add("Ravi Shah", {});
  const mum = await add("Meera Shah", { gender: "Female" });
  const kid = await add("Isha Shah", {
    gender: "Female",
    guardianTravellerIds: [dad, mum],
    isMinor: true,
  });
  // Typed in without a passport: neither age nor gender is known.
  const vikram = await add("Vikram Rao", { gender: "", isMinor: null });
  const arjun = await add("Arjun Nair", {});
  await asha.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
  await settle(t);

  // Tuesday: Vikram has no room until his passport is there, and Arjun has nobody to share with yet.
  expect((await morning()).toDo).toEqual([
    "passports 19: 6 passports_to_add",
    "visas 3: 5 visas_to_ask",
    "rooms -1: 2 people_without_room",
    "tourManager -4: 1 tour_manager_to_choose",
  ]);
  for (const id of [dad, mum, kid, vikram, arjun]) {
    await setPassport(t, id, "pending");
  }
  // What the passport reading fills in.
  await asha.as.mutation(api.crm.travellers.update, {
    gender: "Male",
    isMinor: false,
    travellerId: vikram,
  });
  await settle(t);

  // Wednesday: rooms are done without anybody pairing people.
  expect((await morning()).toDo).toEqual([
    "passports 20: 1 passports_to_add",
    "compare 18: 5 passports_to_compare",
    "visas 4: 5 visas_to_ask",
    "tourManager -3: 1 tour_manager_to_choose",
  ]);
  const roomsNow = async () =>
    (await asha.as.query(api.crm.rooms.getTripRooms, { jobCardId }))?.groups[0]?.rooms.map(
      ({ people, room }) => `${room}: ${people.map(({ fullName }) => fullName).join(", ")}`
    );
  expect(await roomsNow()).toEqual([
    "Room 1: Ravi Shah, Meera Shah, Isha Shah",
    "Room 2: Vikram Rao, Arjun Nair",
  ]);
  for (const id of [dad, mum, kid, vikram, arjun]) {
    await setPassport(t, id, "verified");
  }
  const visaOf = (travellerId: Id<"travellers">) =>
    t.run(async (ctx) => {
      const visa = await ctx.db
        .query("visaRecords")
        .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
        .unique();
      return String(visa?._id);
    });
  const setVisas = async (status: "Approved" | "Submitted") => {
    for (const id of [dad, mum, kid, vikram, arjun]) {
      await asha.as.mutation(api.crm.visa.updateStatus, {
        status,
        visaRecordId: await visaOf(id),
      });
    }
  };
  const issueTickets = (ids: Id<"travellers">[]) =>
    t.run(async (ctx) => {
      const { patchWithE2eOwnership } = await import("./lib/e2eOwnership");
      for (const id of ids) {
        await patchWithE2eOwnership(ctx, "travellers", id, { ticketStatus: "Issued" });
      }
    });
  await issueTickets([dad, mum, kid, vikram, arjun]);
  await setVisas("Submitted");
  await head.as.mutation(api.crm.ops.createTourManager, { jobCardId, name: "Synthetic Guide" });

  // Thursday: the visas are asked for, but should have been back five days ago, so somebody has to ask
  // where they are. The last person's passport is still missing.
  expect(await morning()).toEqual({
    alone: [],
    toDo: ["passports 21: 1 passports_to_add", "visas 5: 5 visas_not_back"],
  });
  const late = await add("Kabir Sen", { visaRequired: false });
  await setPassport(t, late, "verified");
  await issueTickets([late]);
  await asha.as.mutation(api.crm.rooms.moveToRoom, {
    seenRoom: "",
    to: { kind: "newRoom" },
    travellerId: late,
  });
  await setVisas("Approved");
  await settle(t);

  // Friday: nothing is left, and the automatic rooms did not touch what Asha chose.
  expect(await morning()).toEqual({ alone: [], toDo: [] });
  expect(await roomsNow()).toContain("Room 3: Kabir Sen");
  const [ready] =
    (await asha.as.query(api.crm.tripSteps.getTrip, {
      jobCardId,
      today: indiaCalendarDate(Date.now()),
    })) ?? [];
  expect(ready?.steps.map(({ state }) => state)).toEqual(ready?.steps.map(() => "done"));
  expect(ready?.steps).toHaveLength(6);
  expect((await t.query(internal.crm.tripCounts.checkTrip, { jobCardId })).matches).toBe(true);
});
