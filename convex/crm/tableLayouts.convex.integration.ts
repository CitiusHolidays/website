import type { FunctionArgs } from "convex/server";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { type Actor, actor, harness, seed } from "./appTrip.fixture";

// Saved columns, order and sorting of a table (F060 to F062). Synthetic data only.

type Harness = ReturnType<typeof harness>;
const LAYOUT = {
  columns: ["code", "client", "status"],
  hidden: ["status"],
  name: "Short",
  sort: { columnId: "client", direction: "asc" as const },
  tableId: "queries",
};
const TABLE = { tableId: "queries" };

async function setUp() {
  const t = harness();
  await seed(t);
  // The sales head manages staff here; the Operations people do not.
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("staffUsers").collect()).find(({ email }) =>
      email.startsWith("sales@")
    );
    if (row) {
      await ctx.db.patch("staffUsers", row._id, { roles: ["Admin", "Sales"] });
    }
  });
  return t;
}
const list = (t: Harness, who: Actor) =>
  actor(t, who).query(api.crm.tableLayouts.listForTable, TABLE);
const save = (
  t: Harness,
  who: Actor,
  over: Partial<FunctionArgs<typeof api.crm.tableLayouts.save>> = {}
) => actor(t, who).mutation(api.crm.tableLayouts.save, { ...LAYOUT, ...over });
const remove = (t: Harness, who: Actor, id: Id<"portalTableLayouts">) =>
  actor(t, who).mutation(api.crm.tableLayouts.remove, { id });

describe("a layout of one's own", () => {
  test("comes back as it was saved, to its owner and for its table only", async () => {
    const t = await setUp();
    await save(t, "ops-head");
    const { name, tableId: _table, ...saved } = LAYOUT;
    expect(await list(t, "ops-head")).toMatchObject([
      { ...saved, canDelete: true, name, sharedRole: null },
    ]);
    expect(await list(t, "ops-other")).toEqual([]);
    expect(
      await actor(t, "ops-head").query(api.crm.tableLayouts.listForTable, { tableId: "tickets" })
    ).toEqual([]);
  });

  test("the same name replaces it, so there are never two that look alike", async () => {
    const t = await setUp();
    await save(t, "ops-head");
    await save(t, "ops-head", { hidden: [], name: " short " });
    expect(await list(t, "ops-head")).toMatchObject([{ hidden: [], name: "short" }]);
  });

  test("nobody else can delete it", async () => {
    const t = await setUp();
    const { id } = await save(t, "ops-head");
    await expect(remove(t, "ops-other", id)).rejects.toThrow("FORBIDDEN");
    await expect(remove(t, "sales", id)).rejects.toThrow("FORBIDDEN");
    await remove(t, "ops-head", id);
    expect(await list(t, "ops-head")).toEqual([]);
  });

  test("at the limit it says how to make room, and replacing still works", async () => {
    const t = await setUp();
    for (let index = 0; index < 20; index += 1) {
      await save(t, "ops-head", { name: `Layout ${index}` });
    }
    await expect(save(t, "ops-head", { name: "One more" })).rejects.toThrow("Delete one");
    await save(t, "ops-head", { hidden: [], name: "Layout 3" });
  });
});

describe("a layout for a role", () => {
  test("is saved and deleted only by someone who manages staff", async () => {
    const t = await setUp();
    await expect(save(t, "ops-head", { sharedRole: "Operations Head" })).rejects.toThrow(
      "FORBIDDEN"
    );
    const { id } = await save(t, "sales", { sharedRole: "Operations Head" });
    expect(await list(t, "ops-head")).toMatchObject([
      { canDelete: false, sharedRole: "Operations Head" },
    ]);
    expect(await list(t, "ops-other")).toEqual([]);
    // Who manages staff sees it too, or could never take it away.
    expect(await list(t, "sales")).toMatchObject([{ canDelete: true }]);
    await expect(remove(t, "ops-head", id)).rejects.toThrow("FORBIDDEN");
    await remove(t, "sales", id);
    expect(await list(t, "ops-head")).toEqual([]);
  });

  test("a role that does not exist is refused", async () => {
    const t = await setUp();
    // @ts-expect-error a role that is not in the table of roles
    await expect(save(t, "sales", { sharedRole: "Everybody" })).rejects.toThrow();
  });
});

test("it holds column names and nothing else", async () => {
  const t = await setUp();
  await expect(save(t, "ops-head", { columns: [] })).rejects.toThrow("column");
  await expect(save(t, "ops-head", { columns: ["x".repeat(81)] })).rejects.toThrow("column");
  await expect(save(t, "ops-head", { name: " " })).rejects.toThrow("name");
  // @ts-expect-error a layout has no filters
  await expect(save(t, "ops-head", { filters: { status: "Lost" } })).rejects.toThrow();
  await expect(list(t, "asha")).rejects.toThrow();
});
