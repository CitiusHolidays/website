import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { addPerson, NOW, type Staff, staff, testDb, trip } from "./operations.fixture";

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const readPage = (
  who: Staff,
  jobCardIds: readonly Id<"jobCards">[],
  cursor: string | null,
  more: { search?: string } = {}
) =>
  who.as.query(api.crm.travellers.listPage, {
    jobCardIds: [...jobCardIds],
    paginationOpts: { cursor, numItems: 2 },
    ...more,
  });

/** Every name the list gives, two people at a time until it says it is done. */
async function namesOf(
  who: Staff,
  jobCardIds: readonly Id<"jobCards">[],
  cursor: string | null = null
): Promise<string[]> {
  const { continueCursor, isDone, page } = await readPage(who, jobCardIds, cursor);
  const names = page.map(({ fullName }) => fullName);
  return isDone ? names : [...names, ...(await namesOf(who, jobCardIds, continueCursor))];
}

test("the people of several trips are one list to the last person, in the order of the trips", async () => {
  const t = testDb();
  const [head, first, empty, last, other] = await Promise.all([
    staff(t, "Head", ["Operations Head"]),
    trip(t, "JC-1"),
    trip(t, "JC-2"),
    trip(t, "JC-3"),
    trip(t, "JC-4"),
  ]);
  await Promise.all([
    addPerson(head, last, "Lata Iyer"),
    addPerson(head, first, "Asha Rao"),
    addPerson(head, other, "Omar Khan"),
    addPerson(head, first, "Dev Nair"),
    addPerson(head, first, "Mira Sen"),
  ]);
  const names = await namesOf(head, [first, empty, last]);
  expect(names.slice(0, 3).sort()).toEqual(["Asha Rao", "Dev Nair", "Mira Sen"]);
  expect(names.slice(3)).toEqual(["Lata Iyer"]);
});

test("one change for many people is made for each of them, or for nobody when one may not be changed", async () => {
  const t = testDb();
  const [head, guide, jobCardId] = await Promise.all([
    staff(t, "Head", ["Operations Head"]),
    staff(t, "Guide", ["Tour Manager"]),
    trip(t, "JC-1"),
  ]);
  const travellerIds = await Promise.all(
    Array.from({ length: 25 }, (_, index) => addPerson(head, jobCardId, `Guest ${index}`))
  );
  const change = (who: Staff, ids: string[], travelHub: string) =>
    who.as.mutation(api.crm.travellers.updateMany, {
      callingStatus: "Done",
      travelHub,
      travellerIds: ids,
    });
  const having = (travelHub: string) =>
    t.run(async (ctx) => {
      const people = await ctx.db.query("travellers").collect();
      return people.filter((one) => one.travelHub === travelHub && one.callingStatus === "Done")
        .length;
    });
  const answer = await change(head, travellerIds, "Pune");
  expect([answer.changed, await having("Pune")]).toEqual([25, 25]);

  await expect(change(guide, travellerIds, "Surat")).rejects.toThrow();
  await expect(change(head, [...travellerIds, "one more"], "Surat")).rejects.toThrow("1 to 25");
  const [gone = ""] = travellerIds;
  await head.as.mutation(api.crm.travellers.remove, { travellerId: gone });
  await expect(change(head, [...travellerIds].reverse(), "Surat")).rejects.toThrow("not found");
  expect(await having("Surat")).toBe(0);
});

test("a trip the reader may not see gives nobody, and a list without trips is refused", async () => {
  const t = testDb();
  const [head, guide, jobCardId] = await Promise.all([
    staff(t, "Head", ["Operations Head"]),
    staff(t, "Guide", ["Tour Manager"]),
    trip(t, "JC-1"),
  ]);
  await addPerson(head, jobCardId, "Asha Rao");
  expect(await namesOf(head, [jobCardId])).toEqual(["Asha Rao"]);
  expect(await namesOf(guide, [jobCardId])).toEqual([]);
  await expect(readPage(head, [], null)).rejects.toThrow("Choose 1 to");
  await expect(readPage(head, [jobCardId], null, { search: "Asha" })).rejects.toThrow(
    "without a search"
  );
});
