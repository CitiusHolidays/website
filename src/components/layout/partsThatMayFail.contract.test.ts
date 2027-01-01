import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const DOWNLOADS = /\(\) =>\s*import\(/gu;
const GUARDED = /loadOrElse(?:<[^(]+>)?\(\s*"[^"]+",\s*\(\) =>\s*import\(/gu;

// A `dynamic` import that fails replaces the whole page with the failure page. Every public page has
// these parts, and nobody came for them.
test("Parts of every page that decorate or count are loaded so that they may fail", () => {
  for (const file of ["headerGlassLoader.ts", "RuntimeInsights.js"]) {
    const source = readFileSync(`src/components/layout/${file}`, "utf8");
    const downloads = source.match(DOWNLOADS) ?? [];
    expect(downloads.length).toBeGreaterThan(0);
    expect(source.match(GUARDED)).toHaveLength(downloads.length);
  }
});
