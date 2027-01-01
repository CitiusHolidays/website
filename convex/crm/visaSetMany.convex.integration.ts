import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { addPerson, NOW, staff, TODAY, testDb, trip } from "./operations.fixture";

const { setMany } = api.crm.visa;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

async function twoPeople() {
  const t = testDb();
  const [head, jobCardId] = await Promise.all([
    staff(t, "Head", ["Operations Head"]),
    trip(t, "JC-1", { confirmedPax: 2 }),
  ]);
  const ids = [
    await addPerson(head, jobCardId, "Asha Rao", { visaRequired: true }),
    await addPerson(head, jobCardId, "Dev Nair"),
  ];
  const group = async () =>
    (await head.as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY }))?.[0];
  const visas = async () => (await group())?.steps.find(({ step }) => step === "visas");
  return { group, head, ids, t, visas };
}

test("one status for several people reaches each record, the person and the trip's step", async () => {
  const { group, head, ids, t, visas } = await twoPeople();
  expect(await visas()).toMatchObject({ needs: [{ code: "visas_to_ask", count: 1 }], total: 1 });
  await head.as.mutation(setMany, { status: "Submitted", travellerIds: ids });
  // The trip leaves in five days, so visas that are asked for now should have been back already.
  expect(await visas()).toMatchObject({
    needs: [{ code: "visas_not_back", count: 2 }],
    total: 2,
    underWay: [],
  });
  await head.as.mutation(setMany, { status: "Visa on Arrival", travellerIds: ids });
  expect(await visas()).toMatchObject({ done: 2, state: "done", total: 2 });
  expect((await group())?.visasOnArrival).toBe(2);
  const records = await t.run((ctx) => ctx.db.query("visaRecords").collect());
  expect(records.map(({ status }) => status)).toEqual(["Visa on Arrival", "Visa on Arrival"]);
  expect(records.every(({ submittedAt }) => Boolean(submittedAt))).toBe(true);
  await head.as.mutation(setMany, { status: "Not Required", travellerIds: ids });
  expect(await visas()).toBeUndefined();
});

test("nothing changes for people who may not keep visas, or for too many at once", async () => {
  const { head, ids, t, visas } = await twoPeople();
  const ticketing = await staff(t, "Ticketing", ["Head of Ticketing"]);
  await expect(
    ticketing.as.mutation(setMany, { status: "Approved", travellerIds: ids })
  ).rejects.toThrow("FORBIDDEN");
  const many = Array.from({ length: 51 }, (_, index) => `${ids[0]}${index}`);
  await expect(
    head.as.mutation(setMany, { status: "Approved", travellerIds: many })
  ).rejects.toThrow("Choose 1 to 50 people");
  await expect(head.as.mutation(setMany, { status: "Approved", travellerIds: [] })).rejects.toThrow(
    "Choose 1 to 50 people"
  );
  expect(await visas()).toMatchObject({ done: 0, total: 1 });
});

test("the answers say for whom a value is new, so only those are taken back", async () => {
  const { head, ids, t } = await twoPeople();
  const [asha = "", dev = ""] = ids;
  const visas = (status: "Approved" | "Submitted", ...travellerIds: string[]) =>
    head.as.mutation(setMany, { status, travellerIds });
  await visas("Submitted", asha);
  expect(await visas("Submitted", asha, dev)).toEqual({ changed: 2, changedIds: [dev] });
  const food = (...travellerIds: string[]) =>
    head.as.mutation(api.crm.travellers.updateMany, { foodPreference: "Jain", travellerIds });
  expect((await food(asha)).changedIds).toEqual([asha]);
  // The same value that nobody had recorded is new as well.
  await t.run(async (ctx) => {
    const id = ctx.db.normalizeId("travellers", asha);
    if (id) {
      await ctx.db.patch("travellers", id, { notRecordedFields: ["foodPreference"] });
    }
  });
  expect((await food(asha, dev)).changedIds).toEqual([asha, dev]);
  expect((await food(asha, dev)).changedIds).toEqual([]);
  const off = () =>
    head.as.mutation(api.crm.rooms.setTravelling, { travellerId: asha, travelling: false });
  expect([(await off()).changed, (await off()).changed]).toEqual([true, false]);
});
