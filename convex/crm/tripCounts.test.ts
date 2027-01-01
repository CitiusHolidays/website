import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const CONVEX_ROOT = join(import.meta.dir, "..");
const TEST_FILE = /\.(?:test|fixture|integration)\.ts$/;
/** A write to a traveller that does not go through `lib/e2eOwnership`, which counts by itself. */
const RAW_WRITE = /ctx\.db\.(?:insert|patch|replace|delete)\(\s*"travellers"/;
test("Every file that writes a traveller also moves the trip's saved numbers", () => {
  const forgotten = readdirSync(CONVEX_ROOT, { recursive: true })
    .map(String)
    .filter((path) => path.endsWith(".ts") && !TEST_FILE.test(path))
    .filter((path) => {
      const source = readFileSync(join(CONVEX_ROOT, path), "utf8");
      return RAW_WRITE.test(source) && !source.includes("syncTravellerCounts(");
    });
  expect(forgotten.sort()).toEqual([]);
});
