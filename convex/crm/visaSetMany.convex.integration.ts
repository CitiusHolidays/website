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
  expect(await visas("Submitted", asha, dev)).toEqual({
    changed: 2,
    changedIds: [dev],
    left: [],
  });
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

test("who got another status since the screen showed them keeps it, and is named", async () => {
  const { head, ids, t } = await twoPeople();
  const [asha = "", dev = ""] = ids;
  const statuses = () =>
    t.run(async (ctx) =>
      Promise.all(
        ids.map(async (id) => {
          const travellerId = ctx.db.normalizeId("travellers", id);
          return travellerId && (await ctx.db.get("travellers", travellerId))?.visaStatus;
        })
      )
    );
  const seenStatuses = { [asha]: "Submitted", [dev]: "Submitted" };
  await head.as.mutation(setMany, { status: "Submitted", travellerIds: ids });
  await head.as.mutation(setMany, { status: "Rejected", travellerIds: [asha] });
  const answer = await head.as.mutation(setMany, {
    press: "press-1",
    seenStatuses,
    status: "Approved",
    travellerIds: ids,
  });
  expect(answer).toEqual({
    changed: 1,
    changedIds: [dev],
    left: [{ status: "Rejected", travellerId: asha }],
  });
  expect(await statuses()).toEqual(["Rejected", "Approved"]);
  // Somebody else said the same: that is no clash.
  const again = await head.as.mutation(setMany, {
    seenStatuses,
    status: "Approved",
    travellerIds: [dev],
  });
  expect(again).toEqual({ changed: 1, changedIds: [], left: [] });
  // A page from before sends nothing of what it showed, and writes as it did.
  await head.as.mutation(setMany, { status: "Approved", travellerIds: ids });
  expect(await statuses()).toEqual(["Approved", "Approved"]);
});

test("a visa nobody had recorded was shown as empty, until somebody records it", async () => {
  const { head, ids, t } = await twoPeople();
  const [asha = ""] = ids;
  await t.run(async (ctx) => {
    const id = ctx.db.normalizeId("travellers", asha);
    if (id) {
      await ctx.db.patch("travellers", id, { notRecordedFields: ["visaRequired"] });
    }
  });
  const grant = { seenStatuses: { [asha]: "" }, travellerIds: [asha] };
  expect(await head.as.mutation(setMany, { ...grant, status: "Submitted" })).toMatchObject({
    changedIds: [asha],
    left: [],
  });
  expect(await head.as.mutation(setMany, { ...grant, status: "Approved" })).toMatchObject({
    changedIds: [],
    left: [{ status: "Submitted", travellerId: asha }],
  });
});

test("a trip of 650 people is granted fifty at a time, each part within a function's limits", async () => {
  const { head, ids, t } = await twoPeople();
  const [asha = ""] = ids;
  const many = await t.run(async (ctx) => {
    const id = ctx.db.normalizeId("travellers", asha);
    const like = id && (await ctx.db.get("travellers", id));
    if (!like) {
      throw new Error("Asha is not there");
    }
    const { _creationTime, _id, ...fields } = like;
    return await Promise.all(
      Array.from({ length: 648 }, (_, index) =>
        ctx.db.insert("travellers", {
          ...fields,
          fullName: `Guest ${index}`,
          importKey: `guest-${index}`,
          specialRequests: "A room near the lift, and a quiet one. ".repeat(10),
        })
      )
    );
  });
  const everybody = [...ids, ...many];
  const give = async (status: "Approved" | "Submitted", seen: string) => {
    const left: string[] = [];
    for (let from = 0; from < everybody.length; from += 50) {
      const travellerIds = everybody.slice(from, from + 50);
      const answer = await head.as.mutation(setMany, {
        press: "press-1",
        seenStatuses: Object.fromEntries(travellerIds.map((id) => [id, seen])),
        status,
        travellerIds,
      });
      left.push(...answer.left.map(({ travellerId }) => travellerId));
    }
    return left;
  };
  // Dev needs no visa, and the screen showed something else.
  expect(await give("Submitted", "Not Started")).toEqual([ids[1]]);
  const refused = everybody.slice(300, 303);
  await head.as.mutation(setMany, { status: "Rejected", travellerIds: refused });
  expect(await give("Approved", "Submitted")).toEqual([ids[1], ...refused]);
  const records = await t.run((ctx) => ctx.db.query("visaRecords").collect());
  const count = (status: string) => records.filter((record) => record.status === status).length;
  expect([count("Approved"), count("Rejected")]).toEqual([646, 3]);
});
