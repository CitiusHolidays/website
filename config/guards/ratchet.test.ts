import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CHILD_TEST_TIMEOUT_MS } from "../../test-helpers/runChild";
import { DELETE_OWNERS, WRITE_GUARDS } from "../../tools/oxlint/citius/owners";
import { compareWithList, countHits, findHits, lowerList, readList } from "./ratchet";

const ROOT = resolve(import.meta.dir, "../..");
const page = readFileSync(resolve(ROOT, "docs/agents/guards.md"), "utf8");
const said = (guard: string) => `Fix it. See docs/agents/guards.md, \`${guard}\`.`;

describe("The reviewed list of old hits", () => {
  test(
    "Holds exactly what is in the code, each file with a reason",
    () => {
      const list = readList();
      expect(compareWithList(list, findHits())).toEqual({ lowered: [], raised: [] });
      for (const { reason } of Object.values(list).flatMap((files) => Object.values(files))) {
        expect(reason.length).toBeGreaterThan(20);
      }
    },
    CHILD_TEST_TIMEOUT_MS
  );

  test("Names every guard on the page a worker is sent to", () => {
    const guards = [...Object.keys(readList()), ...WRITE_GUARDS.map(({ id }) => id)];
    for (const guard of [
      ...guards,
      "unnamed-table",
      "row-currency",
      "silent-failure",
      "trip-end",
    ]) {
      expect(page).toContain(`\`${guard}\``);
    }
  });

  test("Points only at owners that exist", () => {
    for (const owner of [...WRITE_GUARDS.map((guard) => guard.owner), ...DELETE_OWNERS.values()]) {
      expect([owner, existsSync(resolve(ROOT, owner))]).toEqual([owner, true]);
    }
  });
});

describe("Counting hits", () => {
  const list = { "utc-day": { "convex/a.ts": { count: 2, reason: "Old" } } };

  test("A new hit is raised and a fixed one lowers the list, never the other way", () => {
    expect(compareWithList(list, { "utc-day": { "convex/a.ts": 3 } }).raised).toHaveLength(1);
    expect(compareWithList(list, { "utc-day": { "convex/b.ts": 1 } }).raised).toHaveLength(1);
    expect(compareWithList(list, { "utc-day": { "convex/a.ts": 1 } }).lowered).toHaveLength(1);
    expect(lowerList(list, { "utc-day": { "convex/a.ts": 5 } })).toEqual(list);
    expect(lowerList(list, {})).toEqual({});
  });

  test("A guard that crashed is an error, not a clean file", () => {
    const crash = { filename: "convex/a.ts", message: "Error running JS plugin.\nTypeError" };
    expect(() => countHits([crash])).toThrow("could not read convex/a.ts");
    const other = {
      code: "unicorn(no-useless-spread)",
      filename: "convex/a.ts",
      message: "Spread",
    };
    const hit = {
      code: "citius(calendar-dates)",
      filename: "convex/a.ts",
      message: said("utc-day"),
    };
    expect(countHits([other, hit])).toEqual({ "utc-day": { "convex/a.ts": 1 } });
  });
});
