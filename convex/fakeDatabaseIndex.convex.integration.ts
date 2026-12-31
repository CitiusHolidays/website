import { expect, test } from "vitest";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { NOW, testDb, trip } from "./crm/operations.fixture";

/**
 * `patches/convex-test` lets the test database find rows by a string without reading the whole table.
 * It must find what the whole table holds, whatever was added, moved, deleted or taken back since.
 */
test("an index lookup finds the rows a look through the whole table finds", async () => {
  const t = testDb();
  const trips = await Promise.all(["JC-A", "JC-B", "JC-C"].map((code) => trip(t, code)));
  const expectSame = async (ctx: MutationCtx) => {
    const [all, ...found] = await Promise.all([
      ctx.db.query("hotels").collect(),
      ...trips.map((jobCardId) =>
        ctx.db
          .query("hotels")
          .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
          .collect()
      ),
    ]);
    expect(found).toEqual(trips.map((id) => all.filter(({ jobCardId }) => jobCardId === id)));
    return found.map((rows) => rows.length);
  };
  const add = (ctx: MutationCtx, jobCardId: Id<"jobCards">) =>
    ctx.db.insert("hotels", {
      createdAt: NOW,
      createdBy: "synthetic",
      jobCardId,
      name: "Synthetic Palace",
      updatedAt: NOW,
    });
  const [first, second, third] = trips;

  // Looked up before anything is there, then in the transaction that writes, then after it.
  expect(await t.run(expectSame)).toEqual([0, 0, 0]);
  const [stays, moves, goes] = await t.run(async (ctx) => {
    const ids = [await add(ctx, first), await add(ctx, first), await add(ctx, second)] as const;
    expect(await expectSame(ctx)).toEqual([2, 1, 0]);
    return ids;
  });
  expect(await t.run(expectSame)).toEqual([2, 1, 0]);

  const change = async (ctx: MutationCtx) => {
    await ctx.db.patch("hotels", moves, { jobCardId: third });
    await ctx.db.delete("hotels", goes);
    await add(ctx, second);
    await ctx.db.patch("hotels", stays, { name: "Synthetic Lodge" });
    expect(await expectSame(ctx)).toEqual([1, 1, 1]);
  };
  // Taken back with its transaction, it is as if it never was.
  await expect(
    t.run(async (ctx) => {
      await change(ctx);
      throw new Error("taken back");
    })
  ).rejects.toThrow("taken back");
  expect(await t.run(expectSame)).toEqual([2, 1, 0]);
  await t.run(change);
  expect(await t.run(expectSame)).toEqual([1, 1, 1]);
});
