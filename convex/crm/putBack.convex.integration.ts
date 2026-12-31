import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { addPerson, batch, NOW, staff, testDb, trip } from "./operations.fixture";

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

test("Everybody gets their own earlier value back, and whoever was changed since stays", async () => {
  const { asha, bela, head, now } = await world();
  const set = (foodPreference: "Jain" | "Non-Veg" | "Vegan", ...travellerIds: string[]) =>
    head.as.mutation(api.crm.travellers.updateMany, { foodPreference, travellerIds });
  await set("Non-Veg", bela);
  await set("Jain", asha, bela);
  await set("Vegan", asha);
  const people = [
    { before: { foodPreference: "Veg" as const }, notRecorded: false, travellerId: asha },
    { before: { foodPreference: "Non-Veg" as const }, notRecorded: false, travellerId: bela },
  ];
  const answer = await head.as.mutation(api.crm.putBack.putBack, { changedTo: "Jain", people });
  expect(answer).toEqual({ changed: 1, kept: 1 });
  expect((await now(asha))?.foodPreference).toBe("Vegan");
  expect((await now(bela))?.foodPreference).toBe("Non-Veg");
});

test("What nobody had recorded is not recorded again: food, and that a visa is needed", async () => {
  const { asha, guess, head, jobCardId, now, t } = await world();
  await guess("foodPreference", "visaRequired");
  const { visaStatus = "Not Started" } = (await now(asha)) ?? {};
  await head.as.mutation(api.crm.travellers.updateMany, {
    foodPreference: "Jain",
    travellerIds: [asha],
  });
  await head.as.mutation(api.crm.visa.setMany, { status: "Submitted", travellerIds: [asha] });
  expect((await now(asha))?.notRecordedFields).toBeUndefined();
  await head.as.mutation(api.crm.putBack.putBack, {
    changedTo: "Submitted",
    people: [{ before: { visaStatus }, notRecorded: true, travellerId: asha }],
  });
  await head.as.mutation(api.crm.putBack.putBack, {
    changedTo: "Jain",
    people: [{ before: { foodPreference: "Veg" }, notRecorded: true, travellerId: asha }],
  });
  expect(await now(asha)).toMatchObject({ foodPreference: "Veg", visaStatus });
  expect(new Set((await now(asha))?.notRecordedFields)).toEqual(
    new Set(["foodPreference", "visaRequired"])
  );
  expect((await t.query(internal.crm.tripCounts.checkTrip, { jobCardId })).matches).toBe(true);
});

test("A confirmed kind of room is a guess again, and nobody's kind changes", async () => {
  const { asha, guess, head, jobCardId, now } = await world();
  await guess("roomType");
  await head.as.mutation(api.crm.rooms.confirmRoomTypes, { jobCardId });
  expect((await now(asha))?.notRecordedFields).toBeUndefined();
  await head.as.mutation(api.crm.putBack.putBack, {
    changedTo: "Twin",
    people: [{ before: { roomType: "Twin" }, notRecorded: true, travellerId: asha }],
  });
  expect(await now(asha)).toMatchObject({ notRecordedFields: ["roomType"], roomType: "Twin" });
});

test("People go back to the group they came from, or to none", async () => {
  const { asha, bela, head, jobCardId, now, t } = await world();
  const [first, second] = [await batch(t, jobCardId, "B01"), await batch(t, jobCardId, "B02")];
  const move = (travelBatchId: string, ...travellerIds: string[]) =>
    head.as.mutation(api.crm.travellers.updateMany, { travelBatchId, travellerIds });
  await move(first, asha);
  await move(second, asha, bela);
  await head.as.mutation(api.crm.putBack.putBack, {
    changedTo: second,
    people: [
      { before: { travelBatchId: first }, notRecorded: false, travellerId: asha },
      { before: { travelBatchId: "" }, notRecorded: false, travellerId: bela },
    ],
  });
  expect((await now(asha))?.travelBatchId).toBe(first);
  expect((await now(bela))?.travelBatchId).toBeUndefined();
});

test("It takes 25 people and one change at a time, from whoever may change them", async () => {
  const { asha, head, t } = await world();
  const person = { before: { travelHub: "Pune" }, notRecorded: false, travellerId: asha };
  const send = (who: typeof head, people: (typeof person)[]) =>
    who.as.mutation(api.crm.putBack.putBack, { changedTo: "", people });
  await expect(send(head, new Array(26).fill(person))).rejects.toThrow("Choose 1 to 25");
  await expect(
    send(head, [{ ...person, before: { ...person.before, ...{ foodPreference: "Veg" } } }])
  ).rejects.toThrow("one change at a time");
  for (const role of ["Sales", "Ticketing", "Tour Manager"] as const) {
    await expect(send(await staff(t, role, [role]), [person])).rejects.toThrow("FORBIDDEN");
  }
  const stranger = await staff(t, "Other", ["Operations"]);
  await expect(send(stranger, [person])).rejects.toThrow();
});
