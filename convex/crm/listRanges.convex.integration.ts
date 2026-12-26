import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import type { Doc } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { paginateRanges } from "./paginationPolicy";

type Status = Doc<"approvalRequests">["status"];
const STATUSES = ["Pending", "Needs Info", "Rejected"] as const satisfies Status[];

/** Five that are pending, none that needs info and three rejected, oldest first by number. */
async function setUp() {
  const t = convexTest({ modules, schema });
  const add = (requestCode: string, status: Status, createdAt: number) =>
    t.run((ctx) =>
      ctx.db.insert("approvalRequests", {
        createdAt,
        entityId: "none",
        entityType: "proposal",
        requestCode,
        requestedBy: "auth-someone",
        status,
        summary: "Needs a decision",
        type: "Finance",
        updatedAt: createdAt,
      })
    );
  await Promise.all([
    ...[1, 2, 3, 4, 5].map((day) => add(`P${day}`, "Pending", day)),
    ...[1, 2, 3].map((day) => add(`R${day}`, "Rejected", day)),
    add("A1", "Approved", 9),
  ]);
  const read = (options: { cursor: string | null; endCursor?: string; numItems: number }) =>
    t.run(async (ctx) => {
      const ranges = STATUSES.map((status) =>
        ctx.db
          .query("approvalRequests")
          .withIndex("by_status_and_createdAt", (q) => q.eq("status", status))
          .order("desc")
      );
      const { continueCursor, isDone, page } = await paginateRanges(ranges, options);
      return { codes: page.map((row) => row.requestCode), continueCursor, isDone };
    });
  return { add, read };
}

type Read = Awaited<ReturnType<typeof setUp>>["read"];

async function readAll(read: Read, cursor: string | null = null): Promise<string[][]> {
  const { codes, continueCursor, isDone } = await read({ cursor, numItems: 3 });
  return isDone ? [codes] : [codes, ...(await readAll(read, continueCursor))];
}

test("several ranges read as one list, each to its end and an empty one passed over", async () => {
  const { read } = await setUp();
  expect((await readAll(read)).flat()).toEqual(["P5", "P4", "P3", "P2", "P1", "R3", "R2", "R1"]);
});

test("a page that is read again keeps its end, so a new record leaves no gap", async () => {
  const { add, read } = await setUp();
  const first = await read({ cursor: null, numItems: 3 });
  const second = await read({ cursor: first.continueCursor, numItems: 3 });
  await add("P0", "Pending", 0);
  await add("P6", "Pending", 6);
  const again = { endCursor: first.continueCursor, numItems: 3 };
  expect((await read({ cursor: null, ...again })).codes).toEqual(["P6", "P5", "P4", "P3"]);
  // The second page ran to the end of its range, so an older record belongs to it.
  expect(
    (await read({ cursor: first.continueCursor, endCursor: second.continueCursor, numItems: 3 }))
      .codes
  ).toEqual(["P2", "P1", "P0"]);
});

test("a page that ended its range keeps that end when more rows than a page join it", async () => {
  const { add, read } = await setUp();
  const first = await read({ cursor: null, numItems: 3 });
  const second = await read({ cursor: first.continueCursor, numItems: 3 });
  const joined = [-1, -2, -3, -4, -5];
  await Promise.all(joined.map((day) => add(`P${day}`, "Pending", day)));
  const again = await read({
    cursor: first.continueCursor,
    endCursor: second.continueCursor,
    numItems: 3,
  });
  expect(again.codes).toEqual(["P2", "P1", ...joined.map((day) => `P${day}`)]);
});

test("a cursor of another list is refused", async () => {
  const { read } = await setUp();
  await expect(read({ cursor: "7|x", numItems: 3 })).rejects.toThrow("Invalid list cursor");
  await expect(read({ cursor: "x", numItems: 3 })).rejects.toThrow("Invalid list cursor");
});
