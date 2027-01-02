import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  checkApiModules,
  compareApiModules,
  convexModuleFiles,
  writeApiModules,
} from "./convex-api-modules";

const FILE = `import type * as gone from "../gone.js";
import type * as lib_day_plan from "../lib/day-plan.js";

declare const fullApi: ApiFromModules<{
  gone: typeof gone;
  "lib/day-plan": typeof lib_day_plan;
}>;
`;

test("convex/_generated/api.d.ts names every Convex module and no other", () => {
  // Put it right with: bun run convex:api-modules --write
  expect(checkApiModules()).toEqual({ leftOver: [], missing: [] });
});

test("a missing and a left over module are named, and written right without touching the rest", () => {
  const modules = ["crm/queries", "lib/day-plan", "trips"];
  expect(compareApiModules(FILE, modules)).toEqual({
    leftOver: ["gone"],
    missing: ["crm/queries", "trips"],
  });
  const written = writeApiModules(FILE, modules);
  expect(written).toBe(`import type * as crm_queries from "../crm/queries.js";
import type * as lib_day_plan from "../lib/day-plan.js";
import type * as trips from "../trips.js";

declare const fullApi: ApiFromModules<{
  "crm/queries": typeof crm_queries;
  "lib/day-plan": typeof lib_day_plan;
  trips: typeof trips;
}>;
`);
  expect(compareApiModules(written, modules)).toEqual({ leftOver: [], missing: [] });
});

test("only what a push takes counts as a module", () => {
  const root = mkdtempSync(join(tmpdir(), "convex-modules-"));
  const files = [
    "trips.ts",
    "crm/queries.ts",
    "schema.ts",
    "convex.config.ts",
    "trips.test.ts",
    "tsconfig.json",
    "_generated/api.js",
    "other/convex.config.ts",
    "other/inside.ts",
  ];
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), "export const one = 1;\n");
  }
  writeFileSync(join(root, "empty.ts"), "// nothing yet\n");
  const found = convexModuleFiles(root);
  rmSync(root, { recursive: true });
  expect(new Set(found)).toEqual(new Set(["crm/queries.ts", "trips.ts"]));
});
