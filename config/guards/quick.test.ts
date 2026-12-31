import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { guardTargets } from "./quick";

const ROOT = resolve(import.meta.dir, "../..");
const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8");

test("Checks the changed code files, and everything when a guard changed", () => {
  expect(guardTargets(["convex/a.ts", "docs/a.md", "citius-blog/a.ts", "src/b.jsx"])).toEqual([
    "convex/a.ts",
    "src/b.jsx",
  ]);
  expect(guardTargets(["docs/a.md"])).toEqual([]);
  expect(guardTargets(["tools/oxlint/citius/allowances.json"])).toEqual(["."]);
  expect(guardTargets(["oxlint.config.ts", "src/b.jsx"])).toEqual(["."]);
});

test("Git and the editor hook run the same script", () => {
  expect(read(".husky/pre-commit")).toContain("bun config/guards/quick.ts --staged");
  expect(read(".claude/hooks/react-doctor.mjs")).toContain('"config", "guards", "quick.ts"');
});
