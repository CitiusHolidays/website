import { afterEach, describe, expect, test, vi } from "vitest";
import { passportBytes } from "../../test-helpers/fakeGoogleDrive";
import {
  endHarness,
  type MadeUpPassport,
  passportPage,
  person,
  smudgedPage,
  type TripHarness,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { TripStepName } from "./lib/tripSteps";

/** The automatic passports and the steps and rooms of a trip, working on one trip together. */
afterEach(endHarness);

const TODAY = "2027-01-04";
/** Leaves in twelve days, so that every step of it is due or close. */
const SOON = { travelEndDate: "2027-01-22", travelStartDate: "2027-01-16" };

const men: MadeUpPassport[] = [1, 3, 5].map((index) => ({ ...person(index), sex: "M" }));
const page = (index: number) => passportPage(men[index] ?? person(index));

const wordsOf = (rows: readonly { code: string; count: number }[]) =>
  rows.map(({ code, count }) => `${count} ${code}`);

/** One step of a trip as the to-do list, the trip's page and the passport numbers tell it. */
async function told(h: TripHarness, jobCardId: Id<"jobCards">, name: TripStepName) {
  const reader = h.as("operations");
  const [list, trip, passports] = await Promise.all([
    reader.query(api.crm.tripSteps.listToDo, { today: TODAY }),
    reader.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY }),
    h.progress(jobCardId),
  ]);
  const step = trip?.[0]?.steps.find((row) => row.step === name);
  const listed = [...list.items, ...list.underWay].find(
    (row) => row.jobCardId === jobCardId && row.step === name
  );
  // The list and the page never differ: what the page says is open is in the list.
  const isOpen = step?.state === "needs_person" || step?.state === "under_way";
  expect(listed?.needs).toEqual(isOpen ? step?.needs : undefined);
  expect(listed?.underWay).toEqual(isOpen ? step?.underWay : undefined);
  return {
    needs: wordsOf(step?.needs ?? []),
    passports,
    state: step?.state,
    underWay: wordsOf(step?.underWay ?? []),
  };
}

const countsMatch = async (h: TripHarness, jobCardId: Id<"jobCards">) =>
  (await h.t.query(internal.crm.tripCounts.checkTrip, { jobCardId })).matches;

describe("A dropped passport in the to-do list, on the trip and in the counts", () => {
  test("being read, doubtful, and settled by a person", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard({ ...SOON, confirmedPax: 3 });
    const dropId = await h.startDrop(trip, 2);
    await h.send(dropId, passportBytes(page(0)));
    await h.send(dropId, passportBytes(smudgedPage(person(3))));
    // Two in hand, so only the third person is asked for.
    expect(await told(h, trip, "passports")).toMatchObject({
      needs: ["1 passports_to_add"],
      passports: { missing: { passports: 0, travellers: 0 }, processing: 2 },
      underWay: ["2 passports_being_read"],
    });

    await h.endDrop(dropId);
    await h.settle();
    expect(await told(h, trip, "passports")).toMatchObject({
      needs: ["1 passports_doubtful", "1 passports_to_add"],
      passports: { made: 1, missing: { passports: 0, travellers: 1 }, processing: 0, waiting: 1 },
      underWay: [],
    });
    expect((await told(h, trip, "compare")).needs).toEqual(["1 passports_to_compare"]);

    const [row] = await h.waiting(trip);
    const open = await h
      .as("operations")
      .mutation(api.crm.tripPassports.openWaiting, { fileId: String(row?.id) });
    await h.as("operations").action(api.crm.tripPassportActions.settlePassport, {
      fields: {
        ...open.fields,
        issueDate: "2023-06-02",
        nationality: "IND",
        number: person(3).number,
        placeOfIssue: "KOCHI",
        sex: "M",
      },
      fileId: open.id,
      givenNames: open.givenNames,
      revision: open.revision,
      surname: open.surname,
      target: { kind: "new" },
    });
    // Settling it is the staff check too: it is neither doubtful nor waiting to be compared.
    expect((await told(h, trip, "passports")).needs).toEqual(["1 passports_to_add"]);
    expect((await told(h, trip, "compare")).needs).toEqual(["1 passports_to_compare"]);
    expect(await countsMatch(h, trip)).toBe(true);

    // Not a passport after all: the person stays, and their passport is asked for again.
    await h.markNotPassport(open.id);
    expect((await told(h, trip, "passports")).needs).toEqual(["2 passports_to_add"]);
    expect((await told(h, trip, "passports")).passports.missing).toMatchObject({
      passports: 1,
      travellers: 2,
    });
    expect(await countsMatch(h, trip)).toBe(true);
  });

  test("failed, and tried again by somebody else", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard({ ...SOON, confirmedPax: 1 });
    const dropId = await h.startDrop(trip, 1, { who: "ops-head" });
    await h.send(dropId, passportBytes(page(0)), "ops-head");
    await h.endDrop(dropId, "ops-head");
    // The person who dropped it may not upload passports any more.
    await h.t.run((ctx) =>
      ctx.db.patch("staffUsers", h.staffIds["ops-head"], { roles: ["Ticketing"] })
    );
    await h.settle();
    expect(await told(h, trip, "passports")).toMatchObject({
      needs: ["1 passport_files_failed"],
      passports: { failed: 1 },
      state: "needs_person",
    });
    const [file] = await h.all("tripPassportFiles");
    await h
      .as("operations")
      .mutation(api.crm.tripPassports.tryAgain, { fileId: String(file?._id) });
    expect((await told(h, trip, "passports")).underWay).toEqual(["1 passports_being_read"]);
    await h.settle();
    expect(await told(h, trip, "passports")).toMatchObject({
      needs: [],
      passports: { failed: 0, made: 1 },
      state: "done",
    });
    expect(await countsMatch(h, trip)).toBe(true);
  });
});

test("Travellers the reader makes get a room and move the steps; taking one back undoes both", async () => {
  const h = await tripHarness();
  await h.setControl("operations.automatic_rooms", "enabled");
  const trip = await h.jobCard({ ...SOON, confirmedPax: 2 });
  await h
    .as("operations")
    .mutation(api.crm.ops.createHotel, { jobCardId: trip, name: "Synthetic Palace" });
  expect((await told(h, trip, "rooms")).needs).toEqual([]);
  await h.drop(trip, [page(0), page(1)]);
  const roomsNow = async () =>
    (
      await h.as("operations").query(api.crm.rooms.getTripRooms, { jobCardId: trip })
    )?.groups[0]?.rooms.map(({ people, room }) => [room, people.length]);
  // The passport says age and gender, so nobody has to type them for the two to share.
  expect(await roomsNow()).toEqual([["Room 1", 2]]);
  // Nobody typed them in, so nothing of them is staff's own for a later sheet.
  expect((await h.all("travellers")).map(({ importedValues }) => importedValues)).toEqual([
    undefined,
    undefined,
  ]);
  expect((await told(h, trip, "rooms")).state).toBe("done");
  expect((await told(h, trip, "passports")).state).toBe("done");
  expect((await told(h, trip, "compare")).needs).toEqual(["2 passports_to_compare"]);
  expect((await told(h, trip, "tickets")).underWay).toEqual(["2 waiting_for_ticketing"]);
  // Nobody said yet whether they need a visa. That is asked, never taken for a no.
  expect((await told(h, trip, "visas")).needs).toEqual(["2 visas_to_ask"]);

  const [file] = await h.all("tripPassportFiles");
  await h.undo(String(file?._id));
  await h.settle();
  expect(await roomsNow()).toEqual([]);
  expect((await told(h, trip, "passports")).needs).toEqual(["1 passports_doubtful"]);
  expect((await told(h, trip, "rooms")).needs).toEqual(["1 people_without_room"]);
  expect(await h.all("travellers")).toHaveLength(1);
  expect(await countsMatch(h, trip)).toBe(true);
});

test("Somebody staff put in a room stays on the trip when the passport is taken back", async () => {
  const h = await tripHarness();
  await h.setControl("operations.automatic_rooms", "enabled");
  const trip = await h.jobCard({ ...SOON, confirmedPax: 2 });
  await h
    .as("operations")
    .mutation(api.crm.ops.createHotel, { jobCardId: trip, name: "Synthetic Palace" });
  await h.drop(trip, [page(0), page(1)]);
  // Confirming the room is a person's decision, though it changes nothing on the traveller.
  await h.as("operations").mutation(api.crm.rooms.confirmRoom, {
    jobCardId: trip,
    room: "Room 1",
    seenPeople: (await h.all("travellers")).map(({ _id }) => _id),
  });
  const [file] = await h.all("tripPassportFiles");
  const answer = await h.undo(String(file?._id));
  expect(answer).toEqual({ travellerKept: true });
  expect(await h.all("travellers")).toHaveLength(2);
});

/** Every table that only the two new parts write, and the rows both hang on. */
const TABLES = [
  "passportDetails",
  "roomFillRequests",
  "roomFillRuns",
  "roomFillStarts",
  "roomingListEntries",
  "travellerCountMarks",
  "travellers",
  "tripCounts",
  "tripPassportDriveDeletions",
  "tripPassportDrops",
  "tripPassportFiles",
  "tripPassportFolders",
  "tripPassportTrips",
] as const;
const rowsIn = (h: TripHarness) =>
  h.t.run(async (ctx) =>
    Object.fromEntries(
      await Promise.all(
        TABLES.map(async (table) => [table, (await ctx.db.query(table).collect()).length] as const)
      )
    )
  );

test("A deleted trip leaves nothing of either part, in the CRM or in Drive", async () => {
  const h = await tripHarness();
  await h.setControl("operations.automatic_rooms", "enabled");
  const trip = await h.jobCard({ ...SOON, confirmedPax: 3 });
  await h
    .as("operations")
    .mutation(api.crm.ops.createHotel, { jobCardId: trip, name: "Synthetic Palace" });
  await h.drop(trip, [page(0), page(1), smudgedPage(person(5))]);
  expect(await rowsIn(h)).toMatchObject({
    roomFillRuns: 1,
    roomingListEntries: 2,
    travellerCountMarks: 2,
    tripCounts: 1,
    tripPassportFiles: 3,
  });
  // Deleted while another passport is on its way, and rooms are about to be looked at.
  const dropId = await h.startDrop(trip, 1);
  await h.send(dropId, passportBytes(passportPage(person(8))));
  await h.as("admin").mutation(api.crm.jobCards.remove, { jobCardId: trip });
  for (let run = 0; run < 3; run += 1) {
    await h.settle();
    vi.setSystemTime(Date.now() + 15 * 60 * 1000);
    await h.t.action(internal.crm.tripPassportActions.cleanDrive, {});
  }
  await h.settle();
  expect(await rowsIn(h)).toEqual(Object.fromEntries(TABLES.map((table) => [table, 0])));
  expect(h.drive.folders()).toEqual([]);
  expect(await h.blobs()).toEqual([]);
});

test("A postponed trip without a date keeps its passports, files and folder", async () => {
  const h = await tripHarness();
  const trip = await h.jobCard({ ...SOON, confirmedPax: 2 });
  const travelBatchId = await h.t.run((ctx) =>
    ctx.db.insert("travelBatches", {
      batchCode: "B01",
      batchReference: "JC-0001-ES / B01",
      confirmedPax: 2,
      createdAt: Date.now(),
      createdBy: "synthetic-sales",
      jobCardId: trip,
      status: "Open",
      updatedAt: Date.now(),
      ...SOON,
    })
  );
  await h.drop(trip, [page(0), smudgedPage(person(5))], { travelBatchId });
  const before = await rowsIn(h);
  expect(before).toMatchObject({
    passportDetails: 1,
    tripPassportFiles: 2,
    tripPassportFolders: 1,
  });
  // Staff clear the dates of the Job Card; its travel batch keeps the old ones.
  await h
    .as("ops-head")
    .mutation(api.crm.jobCards.update, { jobCardId: trip, travelEndDate: "", travelStartDate: "" });
  vi.setSystemTime(Date.parse("2027-09-01T06:30:00Z"));
  await h.t.mutation(internal.crm.retention.passportScans.purgeExpired, {});
  await h.settle();
  await h.t.action(internal.crm.tripPassportActions.cleanDrive, {});
  await h.settle();
  expect(await rowsIn(h)).toEqual(before);
  const [folder] = h.drive.folders();
  expect(h.drive.filesIn(String(folder?.id))).toHaveLength(2);
  expect((await h.blobs()).length).toBeGreaterThan(0);
  expect(await countsMatch(h, trip)).toBe(true);
});
