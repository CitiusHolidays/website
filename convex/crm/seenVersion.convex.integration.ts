import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  addPerson,
  batch,
  NOW,
  type Staff,
  settle,
  staff,
  switchAutomaticRooms,
  testDb,
  trip,
} from "./operations.fixture";

// Synthetic people only. A delete says which state of the row its person saw.
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const versionOf = async ({ as }: Staff, travellerId: string) =>
  (await as.query(api.crm.travellers.getListRow, { travellerId }))?.version;

async function office() {
  const t = testDb();
  const [head, jobCardId] = await Promise.all([
    staff(t, "Head", ["Operations Head"]),
    trip(t, "JC-1", { confirmedPax: 3 }),
  ]);
  const isThere = (id: Id<"travellers">) =>
    t.run(async (ctx) => (await ctx.db.get("travellers", id)) !== null);
  return { head, isThere, jobCardId, t };
}

test("automatic rooms and a new count are no change by a person", async () => {
  const { head, isThere, jobCardId, t } = await office();
  const asha = await addPerson(head, jobCardId, "Asha Rao");
  await addPerson(head, jobCardId, "Meera Rao");
  await head.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Palm Hotel" });
  const seenVersion = await versionOf(head, asha);
  vi.setSystemTime(NOW + 60_000);
  await switchAutomaticRooms(t, "enabled");
  await t.mutation(internal.crm.roomFill.fill, { jobCardId });
  await t.mutation(internal.crm.tripCounts.countTrip, { jobCardId });
  await settle(t);
  const row = await head.as.query(api.crm.travellers.getListRow, { travellerId: asha });
  expect(row?.room).not.toBe("");
  expect(row?.version).toBe(seenVersion);
  await head.as.mutation(api.crm.travellers.remove, { seenVersion, travellerId: asha });
  expect(await isThere(asha)).toBe(false);
});

test("a page from before says nothing of what it saw, and deletes as it did", async () => {
  const { head, isThere, jobCardId } = await office();
  const [asha, dev] = [
    await addPerson(head, jobCardId, "Asha Rao"),
    await addPerson(head, jobCardId, "Dev Nair"),
  ];
  vi.setSystemTime(NOW + 1000);
  await head.as.mutation(api.crm.travellers.update, { travelHub: "Delhi", travellerId: asha });
  await head.as.mutation(api.crm.travellers.remove, { travellerId: asha });
  await head.as.mutation(api.crm.travellers.removeMany, { travellerIds: [dev] });
  expect([await isThere(asha), await isThere(dev)]).toEqual([false, false]);
});

test("nobody of several goes when one was changed, and a whole part fits in one call", async () => {
  const { head, isThere, jobCardId } = await office();
  const ids: Id<"travellers">[] = [];
  for (let index = 0; index < 32; index += 1) {
    ids.push(await addPerson(head, jobCardId, `Guest ${index}`));
  }
  const versions = async () =>
    Object.fromEntries(
      await Promise.all(ids.map(async (id) => [id, (await versionOf(head, id)) ?? ""]))
    );
  const seenVersions = await versions();
  vi.setSystemTime(NOW + 1000);
  const last = ids[31] ?? "";
  await head.as.mutation(api.crm.travellers.update, { travelHub: "Delhi", travellerId: last });
  const remove = (seen: Record<string, string>) =>
    head.as.mutation(api.crm.travellers.removeMany, { seenVersions: seen, travellerIds: ids });
  await expect(remove(seenVersions)).rejects.toThrow("Some of these people were changed meanwhile");
  expect(await Promise.all(ids.map(isThere))).not.toContain(false);
  await remove(await versions());
  expect(await Promise.all(ids.map(isThere))).not.toContain(true);
});

test("who may not delete hears of no change, and a guardian goes with their child", async () => {
  const { head, isThere, jobCardId, t } = await office();
  const [north, south, guide] = await Promise.all([
    batch(t, jobCardId, "N"),
    batch(t, jobCardId, "S"),
    staff(t, "Guide", ["Tour Manager", "Operations"]),
  ]);
  await t.run(async (ctx) => {
    await ctx.db.patch("jobCards", jobCardId, { assignedTourManagerStaffIds: [guide.id] });
    await ctx.db.insert("tourManagerAssignments", {
      callingStatus: "Pending",
      createdAt: NOW,
      createdBy: "accounts",
      jobCardId,
      name: "Guide",
      staffId: guide.id,
      status: "Assigned",
      travelBatchId: north,
      updatedAt: NOW,
    });
  });
  const meera = await addPerson(head, jobCardId, "Meera Rao", { travelBatchId: south });
  const kavi = await addPerson(head, jobCardId, "Kavi Rao", {
    guardianTravellerIds: [meera],
    isMinor: true,
    travelBatchId: south,
  });
  const old = { seenVersion: "1" };
  await expect(
    guide.as.mutation(api.crm.travellers.remove, { ...old, travellerId: kavi })
  ).rejects.toThrow("FORBIDDEN");
  await expect(
    guide.as.mutation(api.crm.travellers.removeMany, {
      seenVersions: { [kavi]: "1" },
      travellerIds: [kavi],
    })
  ).rejects.toThrow("FORBIDDEN");
  const seenVersions = {
    [kavi]: (await versionOf(head, kavi)) ?? "",
    [meera]: (await versionOf(head, meera)) ?? "",
  };
  vi.setSystemTime(NOW + 1000);
  // Taking the guardian off changes the child, in this very call.
  await head.as.mutation(api.crm.travellers.removeMany, {
    seenVersions,
    travellerIds: [meera, kavi],
  });
  expect([await isThere(meera), await isThere(kavi)]).toEqual([false, false]);
});

test("sixty in parts: a guardian in an earlier part changes their child, so the children go first", async () => {
  const { head, isThere, jobCardId } = await office();
  const meera = await addPerson(head, jobCardId, "Meera Rao");
  const others: Id<"travellers">[] = [];
  for (let index = 0; index < 58; index += 1) {
    others.push(await addPerson(head, jobCardId, `Guest ${index}`));
  }
  const kavi = await addPerson(head, jobCardId, "Kavi Rao", {
    guardianTravellerIds: [meera],
    isMinor: true,
  });
  const ids = [meera, ...others, kavi];
  const seen = new Map(
    await Promise.all(ids.map(async (id) => [id, (await versionOf(head, id)) ?? ""] as const))
  );
  vi.setSystemTime(NOW + 1000);
  const remove = (part: Id<"travellers">[]) =>
    head.as.mutation(api.crm.travellers.removeMany, {
      seenVersions: Object.fromEntries(part.map((id) => [id, seen.get(id) ?? ""])),
      travellerIds: part,
    });
  // PeopleTable sends 32 at a time. In the order of the list our own first part refuses the second.
  await remove(ids.slice(0, 32));
  await expect(remove(ids.slice(32))).rejects.toThrow(
    "Some of these people were changed meanwhile"
  );
  // With the child out of the way first, nothing that is still to go is changed by it.
  const left = await addPerson(head, jobCardId, "Dev Nair");
  const child = await addPerson(head, jobCardId, "Omar Nair", {
    guardianTravellerIds: [left],
    isMinor: true,
  });
  for (const id of [child, left]) {
    seen.set(id, (await versionOf(head, id)) ?? "");
    vi.setSystemTime(NOW + 2000);
  }
  await remove([child, ...others.slice(31, 50)]);
  await remove([left, ...others.slice(50)]);
  expect(await isThere(child)).toBe(false);
  expect(await isThere(left)).toBe(false);
  expect(await isThere(kavi)).toBe(true);
});
