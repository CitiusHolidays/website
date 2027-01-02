import { expect, test } from "bun:test";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { convexTest } from "convex-test";
import { forRandomCases } from "../../../test-helpers/randomCases";
import { insideOf, keepDatabases } from "./keptDatabase";

const schema = defineSchema({
  guests: defineTable({ name: v.string(), trip: v.string() }).index("by_trip", ["trip"]),
});

test("A database that was put back is found by its indexes as it was kept", async () => {
  const backend = convexTest({ modules: { "./_generated/api.js": async () => ({}) }, schema });
  const namesOf = (trip: string) =>
    backend.run(async ({ db }) => {
      const found = await db
        .query("guests")
        .withIndex("by_trip", (q) => q.eq("trip", trip))
        .collect();
      return found.map(({ name }) => name);
    });
  const { components } = await insideOf(backend);
  await backend.run(async ({ db }) => {
    await db.insert("guests", { name: "Asha", trip: "Baku" });
  });
  const putBack = keepDatabases(Object.values(components).map(({ db }) => db));
  const changeAll = () =>
    backend.run(async ({ db }) => {
      for (const { _id } of await db.query("guests").collect()) {
        // biome-ignore lint/performance/noAwaitInLoops: one change after another, as a save makes them.
        await db.delete(_id);
      }
      await db.insert("guests", { name: "Ravi", trip: "Baku" });
    });
  for (const time of ["first", "second"]) {
    // biome-ignore lint/performance/noAwaitInLoops: each time starts from what the one before put back.
    expect(await namesOf("Baku"), time).toEqual(["Asha"]);
    await changeAll();
    expect(await namesOf("Baku"), time).toEqual(["Ravi"]);
    putBack();
  }
  expect(await namesOf("Baku")).toEqual(["Asha"]);
});

test("An index finds what a read of all finds, whatever was saved or put back before", async () => {
  const TRIPS = ["Baku", "Goa", "Puri"];
  let found = 0;
  await forRandomCases(10, async (random) => {
    const backend = convexTest({ modules: { "./_generated/api.js": async () => ({}) }, schema });
    const { components } = await insideOf(backend);
    const databases = Object.values(components).map(({ db }) => db);
    const kept = [keepDatabases(databases)];
    for (let step = 0; step < 60; step += 1) {
      if (random.chance(6)) {
        kept.push(keepDatabases(databases));
      } else if (random.chance(4)) {
        random.note("put back");
        random.pick(kept)();
      }
      const trip = random.pick(TRIPS);
      // biome-ignore lint/performance/noAwaitInLoops: one save after another.
      await backend.run(async ({ db }) => {
        const all = await db.query("guests").collect();
        const change = all.length > 0 ? random.pick(["add", "move", "remove"]) : "add";
        random.note(`${change}, then look for ${trip}`);
        if (change === "add") {
          await db.insert("guests", { name: `guest ${step}`, trip: random.pick(TRIPS) });
        } else if (change === "move") {
          await db.patch(random.pick(all)._id, { trip: random.pick(TRIPS) });
        } else {
          await db.delete(random.pick(all)._id);
        }
      });
      const [byIndex, byReading] = await backend.run(async ({ db }) => [
        await db
          .query("guests")
          .withIndex("by_trip", (q) => q.eq("trip", trip))
          .collect(),
        (await db.query("guests").collect()).filter((guest) => guest.trip === trip),
      ]);
      expect(byIndex).toEqual(byReading);
      found += byIndex?.length ?? 0;
    }
  });
  expect(found).toBeGreaterThan(200);
});
