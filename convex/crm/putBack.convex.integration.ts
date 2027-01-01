import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  addPerson,
  batch,
  guessedKinds,
  NOW,
  type Staff,
  staff,
  testDb,
  trip,
} from "./operations.fixture";

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

async function world() {
  const t = testDb();
  const head = await staff(t, "Head", ["Operations Head"]);
  const jobCardId = await trip(t, "JC-1");
  const [asha, bela] = [
    await addPerson(head, jobCardId, "Asha"),
    await addPerson(head, jobCardId, "Bela"),
  ];
  const guess = (...notRecordedFields: NonNullable<Doc<"travellers">["notRecordedFields"]>) =>
    t.run((ctx) => ctx.db.patch("travellers", asha, { notRecordedFields }));
  const now = (id: Id<"travellers">) => t.run((ctx) => ctx.db.get("travellers", id));
  return { asha, bela, guess, head, jobCardId, now, t };
}

type Field = "foodPreference" | "roomType" | "travelBatchId" | "travelHub" | "visaStatus";
const putBack = (who: Staff, field: Field, press: string, ...travellerIds: string[]) =>
  who.as.mutation(api.crm.putBack.putBack, { field, press, travellerIds });

test("Everybody gets their own earlier value back, and whoever was changed since stays", async () => {
  const { asha, bela, head, now } = await world();
  const set = (foodPreference: "Jain" | "Non-Veg" | "Vegan", press: string, ...ids: string[]) =>
    head.as.mutation(api.crm.travellers.updateMany, { foodPreference, press, travellerIds: ids });
  await set("Non-Veg", "one", bela);
  await set("Jain", "two", asha, bela);
  await set("Vegan", "three", asha);
  expect(await putBack(head, "foodPreference", "two", asha, bela)).toEqual({
    changed: 1,
    changedIds: [bela],
    kept: 1,
  });
  expect((await now(asha))?.foodPreference).toBe("Vegan");
  expect((await now(bela))?.foodPreference).toBe("Non-Veg");
  // Taken back, the press before it is the last one again.
  expect(await putBack(head, "foodPreference", "three", asha)).toMatchObject({ changed: 1 });
  expect(await putBack(head, "foodPreference", "two", asha)).toMatchObject({ changed: 1 });
  expect((await now(asha))?.foodPreference).toBe("Veg");
  expect(await putBack(head, "foodPreference", "two", asha, bela)).toMatchObject({ kept: 2 });
});

test("What nobody had recorded is not recorded again: food, and that a visa is needed", async () => {
  const { asha, guess, head, jobCardId, now, t } = await world();
  await guess("foodPreference", "visaRequired");
  const { visaStatus = "Not Started" } = (await now(asha)) ?? {};
  await head.as.mutation(api.crm.travellers.updateMany, {
    foodPreference: "Jain",
    press: "food",
    travellerIds: [asha],
  });
  await head.as.mutation(api.crm.visa.setMany, {
    press: "visa",
    status: "Submitted",
    travellerIds: [asha],
  });
  expect((await now(asha))?.notRecordedFields).toBeUndefined();
  await putBack(head, "visaStatus", "visa", asha);
  await putBack(head, "foodPreference", "food", asha);
  expect(await now(asha)).toMatchObject({ foodPreference: "Veg", visaStatus });
  expect(new Set((await now(asha))?.notRecordedFields)).toEqual(
    new Set(["foodPreference", "visaRequired"])
  );
  expect((await t.query(internal.crm.tripCounts.checkTrip, { jobCardId })).matches).toBe(true);
});

test("A confirmed kind of room is a guess again, and nobody's kind changes", async () => {
  const { asha, guess, head, jobCardId, now } = await world();
  await guess("roomType");
  await head.as.mutation(api.crm.rooms.confirmRoomTypes, {
    jobCardId,
    people: await guessedKinds(head, jobCardId),
    press: "kinds",
  });
  expect((await now(asha))?.notRecordedFields).toBeUndefined();
  await putBack(head, "roomType", "kinds", asha);
  expect(await now(asha)).toMatchObject({ notRecordedFields: ["roomType"], roomType: "Twin" });
});

test("People go back to the group they came from, or to none, and its name goes along", async () => {
  const { asha, bela, head, jobCardId, now, t } = await world();
  const [first, second] = [await batch(t, jobCardId, "B01"), await batch(t, jobCardId, "B02")];
  const move = (travelBatchId: string, press: string, ...travellerIds: string[]) =>
    head.as.mutation(api.crm.travellers.updateMany, { press, travelBatchId, travellerIds });
  await move(first, "one", asha);
  await move(second, "two", asha, bela);
  await putBack(head, "travelBatchId", "two", asha, bela);
  expect(await now(asha)).toMatchObject({ travelBatchCode: "B01", travelBatchId: first });
  expect(await now(bela)).toMatchObject({ travelBatchCode: "", travelBatchReference: "" });
  expect((await now(bela))?.travelBatchId).toBeUndefined();
  expect((await now(bela))?.listSearchText).not.toContain("b02");
});

test("A visa goes back with the days of before, and without a record when there was none", async () => {
  const { asha, bela, head, now, t } = await world();
  const DAY = 86_400_000;
  const record = (id: Id<"travellers">) =>
    t.run((ctx) =>
      ctx.db
        .query("visaRecords")
        .withIndex("by_travellerId", (q) => q.eq("travellerId", id))
        .unique()
    );
  const statuses = ["Checklist Shared", "Submitted", "Approved", "Rejected"] as const;
  const set = (status: (typeof statuses)[number], press: string, ...travellerIds: string[]) =>
    head.as.mutation(api.crm.visa.setMany, { press, status, travellerIds });
  await set("Submitted", "start", asha);
  for (const [index, status] of statuses.entries()) {
    const before = await record(asha);
    const wasIt = before?.status === status;
    vi.setSystemTime(NOW + (index + 1) * DAY);
    await set(status, status, asha);
    vi.setSystemTime(NOW + (index + 1) * DAY + DAY / 2);
    expect(await putBack(head, "visaStatus", status, asha)).toMatchObject({ kept: wasIt ? 1 : 0 });
    if (!wasIt) {
      const { updatedAt: _then, ...was } = before ?? {};
      expect(await record(asha)).toMatchObject(was);
      expect((await record(asha))?.approvedAt).toBe(before?.approvedAt);
      expect((await now(asha))?.visaStatus).toBe("Submitted");
    }
  }
  const row = await record(bela);
  await t.run(async (ctx) => {
    if (row) {
      await ctx.db.delete("visaRecords", row._id);
    }
  });
  const earlier = await now(bela);
  await set("Submitted", "first", bela);
  expect(await record(bela)).not.toBeNull();
  await putBack(head, "visaStatus", "first", bela);
  expect(await record(bela)).toBeNull();
  expect(await now(bela)).toMatchObject({
    visaRequired: earlier?.visaRequired,
    visaStatus: earlier?.visaStatus,
  });
});

test("A week after the press everybody stays, and a row from before the marks does too", async () => {
  const { asha, bela, head, now, t } = await world();
  await head.as.mutation(api.crm.travellers.updateMany, {
    press: "hub",
    travelHub: " Pune ",
    travellerIds: [asha, bela],
  });
  expect((await now(asha))?.travelHub).toBe("Pune");
  await t.run((ctx) => ctx.db.patch("travellers", bela, { lastChanges: undefined }));
  expect(await putBack(head, "travelHub", "hub", bela)).toMatchObject({ kept: 1 });
  vi.setSystemTime(NOW + 7 * 86_400_000 + 60_000);
  expect(await putBack(head, "travelHub", "hub", asha)).toMatchObject({ kept: 1 });
  expect((await now(asha))?.travelHub).toBe("Pune");
});

test("It takes 25 people and one change at a time, from whoever may change them", async () => {
  const { asha, head, t } = await world();
  const press = { press: "hub", travelHub: "Pune", travellerIds: [asha] };
  await head.as.mutation(api.crm.travellers.updateMany, press);
  const many = Array.from({ length: 26 }, (_, index) => `${index}`);
  await expect(putBack(head, "travelHub", "hub", ...many)).rejects.toThrow("Choose 1 to 25");
  for (const role of ["Sales", "Ticketing", "Tour Manager"] as const) {
    const who = await staff(t, role, [role]);
    await expect(putBack(who, "travelHub", "hub", asha)).rejects.toThrow("FORBIDDEN");
  }
  const stranger = await staff(t, "Other", ["Operations"]);
  await expect(putBack(stranger, "travelHub", "hub", asha)).rejects.toThrow();
});
