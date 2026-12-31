import { describe, expect, test } from "bun:test";
import { fromAny } from "@total-typescript/shoehorn";
import { mergePlanned } from "../src/lib/sacredBharat/passportDraft";
import type { RuntimeObject, RuntimeValue } from "./lib/runtimeValues";
import { applyGuestProgressMerge } from "./lib/sacredBharatGuestMerge";
import { addPlanned } from "./lib/sacredBharatVisits";
import type { TestIndexQuery } from "./testSupport/runtimeContracts";

interface Row {
  _id: string;
  [key: string]: RuntimeValue;
}
type Tables = Record<string, Row[]>;

function makeMergeCtx(initialTables: Tables = {}) {
  const tables = Object.fromEntries(
    Object.entries(initialTables).map(([table, rows]) => [table, [...rows]])
  );

  const ctx = {
    db: {
      delete: (_table: string, id: string) => {
        for (const [tableName, rows] of Object.entries(tables)) {
          tables[tableName] = rows.filter((row) => row._id !== id);
        }
      },
      get: (_table: string, id: string) => {
        for (const rows of Object.values(tables)) {
          const row = rows.find((candidate) => candidate._id === id);
          if (row) {
            return row;
          }
        }
        return null;
      },
      insert: (tableName: string, doc: RuntimeObject) => {
        const id = `${tableName}_${(tables[tableName]?.length ?? 0) + 1}`;
        const row = { _id: id, ...doc };
        tables[tableName] = [...(tables[tableName] ?? []), row];
        return id;
      },
      patch: (_table: string, id: string, doc: RuntimeObject) => {
        for (const [tableName, rows] of Object.entries(tables)) {
          tables[tableName] = rows.map((row) => (row._id === id ? { ...row, ...doc } : row));
        }
      },
      query(tableName: string) {
        let rows = tables[tableName] ?? [];
        return {
          collect: async () => [...rows],
          unique: async () => rows[0] ?? null,
          withIndex(_indexName: string, callback: (q: TestIndexQuery) => TestIndexQuery) {
            const filters: Array<{ field: string; value: RuntimeValue }> = [];
            const q: TestIndexQuery = {
              eq(field: string, value: RuntimeValue) {
                filters.push({ field, value });
                return q;
              },
            };
            callback(q);
            rows = rows.filter((row) =>
              filters.every((filter) => row[filter.field] === filter.value)
            );
            return this;
          },
        };
      },
    },
  };

  return { ctx, tables };
}

const GUEST = { authUserId: "auth_guest", identityIds: ["auth_guest"] };

describe("MergePlanned", () => {
  test("Removes repeated guest wishlist entries", () => {
    expect(
      mergePlanned([
        { itemId: "badrinath", itemType: "temple" },
        { itemId: "badrinath", itemType: "temple" },
        { itemId: "shiva-trail", itemType: "trail" },
      ])
    ).toEqual([
      { itemId: "badrinath", itemType: "temple" },
      { itemId: "shiva-trail", itemType: "trail" },
    ]);
  });

  test("Canonicalizes temple aliases before deduplicating", () => {
    expect(
      mergePlanned([
        { itemId: "rameswaram", itemType: "temple" },
        { itemId: "ramanathaswamy", itemType: "temple" },
      ])
    ).toEqual([{ itemId: "ramanathaswamy", itemType: "temple" }]);
  });
});

describe("ApplyGuestProgressMerge", () => {
  test("Merges guest visits and wishlist for the authenticated user", async () => {
    const { ctx, tables } = makeMergeCtx();
    const now = 1_700_000_000_000;

    await applyGuestProgressMerge(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      GUEST,
      {
        templeIds: ["kedarnath"],
        wishlist: [{ itemId: "badrinath", itemType: "temple" }],
      },
      now
    );

    expect(tables.sacredBharatVisits).toEqual([
      expect.objectContaining({
        authUserId: "auth_guest",
        templeId: "kedarnath",
        visitedAt: now,
      }),
    ]);
    expect(tables.sacredBharatWishlist).toEqual([
      expect.objectContaining({
        authUserId: "auth_guest",
        createdAt: now,
        itemId: "badrinath",
        itemType: "temple",
      }),
    ]);
  });

  test("Merges wishlist-only guest drafts with no visited temples", async () => {
    const { ctx, tables } = makeMergeCtx();
    const now = 1_700_000_000_000;

    await applyGuestProgressMerge(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      GUEST,
      {
        templeIds: [],
        wishlist: [{ itemId: "shiva-trail", itemType: "trail" }],
      },
      now
    );

    expect(tables.sacredBharatVisits ?? []).toEqual([]);
    expect(tables.sacredBharatWishlist).toEqual([
      expect.objectContaining({
        authUserId: "auth_guest",
        createdAt: now,
        itemId: "shiva-trail",
        itemType: "trail",
      }),
    ]);
  });

  test("Keeps existing visit and wishlist rows instead of duplicating them", async () => {
    const { ctx, tables } = makeMergeCtx({
      sacredBharatVisits: [
        {
          _id: "visit_1",
          authUserId: "auth_guest",
          templeId: "kedarnath",
          visitedAt: 1,
        },
      ],
      sacredBharatWishlist: [
        {
          _id: "wish_1",
          authUserId: "auth_guest",
          createdAt: 2,
          itemId: "badrinath",
          itemType: "temple",
        },
      ],
    });

    await applyGuestProgressMerge(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      GUEST,
      {
        templeIds: ["kedarnath"],
        wishlist: [{ itemId: "badrinath", itemType: "temple" }],
      },
      3
    );

    expect(tables.sacredBharatVisits).toHaveLength(1);
    expect(tables.sacredBharatWishlist).toHaveLength(1);
  });

  test("Canonicalizes and collapses existing alias rows during replay", async () => {
    const { ctx, tables } = makeMergeCtx({
      sacredBharatVisits: [
        { _id: "visit_1", authUserId: "auth_guest", templeId: "rameswaram", visitedAt: 1 },
        {
          _id: "visit_2",
          authUserId: "auth_guest",
          templeId: "ramanathaswamy",
          visitedAt: 2,
        },
      ],
      sacredBharatWishlist: [
        {
          _id: "wish_1",
          authUserId: "auth_guest",
          createdAt: 1,
          itemId: "varanasi",
          itemType: "temple",
        },
        {
          _id: "wish_2",
          authUserId: "auth_guest",
          createdAt: 2,
          itemId: "kashi-vishwanath",
          itemType: "temple",
        },
      ],
    });

    await applyGuestProgressMerge(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      GUEST,
      {
        templeIds: ["rameswaram"],
        wishlist: [{ itemId: "varanasi", itemType: "temple" }],
      },
      3
    );

    expect(tables.sacredBharatVisits).toHaveLength(1);
    expect(tables.sacredBharatVisits[0].templeId).toBe("ramanathaswamy");
    expect(tables.sacredBharatWishlist).toHaveLength(1);
    expect(tables.sacredBharatWishlist[0].itemId).toBe("kashi-vishwanath");
  });

  test("Filters invalid temple ids before inserting visits", async () => {
    const { ctx, tables } = makeMergeCtx();

    await applyGuestProgressMerge(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      GUEST,
      {
        templeIds: ["not-a-temple"],
        wishlist: [{ itemId: "badrinath", itemType: "temple" }],
      },
      123
    );

    expect(tables.sacredBharatVisits ?? []).toEqual([]);
    expect(tables.sacredBharatWishlist).toHaveLength(1);
  });
});

describe("AddPlanned", () => {
  test("Deduplicates repeated entries before insert", async () => {
    const { ctx, tables } = makeMergeCtx();

    await addPlanned(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      GUEST,
      [
        { itemId: "badrinath", itemType: "temple" },
        { itemId: "badrinath", itemType: "temple" },
      ],
      456
    );

    expect(tables.sacredBharatWishlist).toHaveLength(1);
  });
});
