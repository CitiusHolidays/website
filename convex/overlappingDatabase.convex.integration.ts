import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import schema from "./schema";
import { modules } from "./test.setup";

const ROW = {
  canonicalAuthUserId: "https://issuer.example.invalid|one",
  createdAt: 1,
  legacyAuthUserId: "one",
  status: "linked",
  updatedAt: 1,
} as const;

/**
 * Proves the setup file. On the live server a call started now is answered after everything the
 * save can do without the database, so "look, then add" done twice at once adds two rows even if
 * one of them has more work to do first. Without the setup file the quick one finishes before the
 * slow one looks, and this test finds a single row.
 */
test("two looks started together both look before either adds", async () => {
  const t = convexTest(schema, modules);
  const rows = await t.run(async (ctx) => {
    const lookThenAdd = async (workFirst: number) => {
      for (let step = 0; step < workFirst; step += 1) {
        await Promise.resolve();
      }
      const found = await ctx.db.query("authIdentityLinks").first();
      if (!found) {
        await ctx.db.insert("authIdentityLinks", ROW);
      }
    };
    await Promise.all([lookThenAdd(0), lookThenAdd(100)]);
    return await ctx.db.query("authIdentityLinks").collect();
  });
  expect(rows).toHaveLength(2);
});
