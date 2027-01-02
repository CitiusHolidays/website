import { expect, test } from "bun:test";
import { join } from "node:path";
import { gapsIn, readKnownGaps, readTestMap } from "./test-map";

/** It reads the whole project, which takes a second alone and many beside other heavy work. */
const LONGEST_MS = 60_000;

test(
  "nothing new is without a test: page, form, web route, email, scheduled job or function",
  () => {
    const known = readKnownGaps();
    const gaps = gapsIn(readTestMap(join(import.meta.dir, "../..")));
    expect(
      gaps.filter((gap) => !known.includes(gap)),
      "No test runs these by name. Add one: a page, an address and a visitor's form are found by the tests in src/app/every*, a public function by convex/everyFunction. `bun run test:map -- --gaps` lists them"
    ).toEqual([]);
    expect(
      known.filter((gap) => !gaps.includes(gap)),
      "These have a test now, or are gone. Run `bun run test:map -- --accept` to take them off the list"
    ).toEqual([]);
  },
  LONGEST_MS
);
