import { isDeepStrictEqual } from "node:util";
import { defineSchema, defineTable } from "convex/server";
import { type Value, v } from "convex/values";
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { forRandomCases, type RandomCase } from "../test-helpers/randomCases";

/**
 * patches/convex-test finds equal values of an index by looking them up. This compares what it finds with a read of the
 * whole table, on values that are easy to mix up, inside a mutation that has not been saved and after it.
 */
const schema = defineSchema({
  things: defineTable({
    kind: v.any(),
    label: v.optional(v.any()),
    nested: v.optional(v.object({ code: v.any() })),
  })
    .index("by_kind_and_label", ["kind", "label"])
    .index("by_code", ["nested.code"]),
});

const VALUES: Value[] = [0, 1, 1.5, "", "0", "1", "a", true, false, null, 1n, [], [1], { a: 1 }];
/** Where a value stands in VALUES. The database hands back a copy, so this compares what is inside. */
const placeOf = (value: Value | undefined) =>
  VALUES.findIndex((one) => isDeepStrictEqual(one, value));

test("An index finds what a read of the whole table finds", async () => {
  let found = 0;
  await forRandomCases(12, async (random: RandomCase) => {
    const t = convexTest({ modules: { "./_generated/api.js": async () => ({}) }, schema });
    const makeOne = () => ({
      kind: random.pick(VALUES),
      label: random.chance(3) ? undefined : random.pick(VALUES),
      nested: random.chance(3) ? undefined : { code: random.pick(VALUES) },
    });
    for (let round = 0; round < 3; round += 1) {
      await t.run(async (ctx) => {
        const compare = async () => {
          const all = await ctx.db.query("things").collect();
          const kind = random.pick(VALUES);
          const label = random.pick([...VALUES, undefined]);
          const code = random.pick([...VALUES, undefined]);
          const [both, nested] = await Promise.all([
            ctx.db
              .query("things")
              .withIndex("by_kind_and_label", (q) => q.eq("kind", kind).eq("label", label))
              .collect(),
            ctx.db
              .query("things")
              .withIndex("by_code", (q) => q.eq("nested.code", code))
              .collect(),
          ]);
          const idsOf = (list: typeof all) => list.map(({ _id }) => _id).sort();
          expect(idsOf(both)).toEqual(
            idsOf(
              all.filter(
                (row) =>
                  placeOf(row.kind) === placeOf(kind) && placeOf(row.label) === placeOf(label)
              )
            )
          );
          expect(idsOf(nested)).toEqual(
            idsOf(all.filter((row) => placeOf(row.nested?.code) === placeOf(code)))
          );
          found += both.length + nested.length;
        };
        for (let step = 0; step < 12; step += 1) {
          await ctx.db.insert("things", makeOne());
        }
        await compare();
        const rows = await ctx.db.query("things").collect();
        await ctx.db.replace(random.pick(rows)._id, makeOne());
        await ctx.db.delete(random.pick(rows)._id);
        for (let step = 0; step < 6; step += 1) {
          await compare();
        }
      });
    }
  });
  expect(found).toBeGreaterThan(50);
});
