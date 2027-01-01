import { afterEach, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A day such as 2026-11-13 is the same day for a customer in San Francisco, Delhi or Auckland.
 * Every function of the site and the Staff Workspace that turns a day into words is asked in each
 * place, and must say the same. New ones are found by their names.
 */
const SRC = join(import.meta.dir, "..");
const CODE = /(?<!\.d|\.test|\.fixture)\.[jt]s$/;
const OUTSIDE = /^(?:app|flows)\//;
const ABOUT_A_DAY =
  /export (?:async )?(?:function|const) (?!use)(\w*(?:[dD]ate|[dD]ay|Nights)\w*)/g;
const PLACES = ["Asia/Kolkata", "America/Los_Angeles", "Pacific/Auckland", "UTC"];
const DAY = "2026-11-13";
const LAST_DAY = "2026-11-15";
/** The ways these functions take a day: as such, as a pair, or in a trip or another record. */
const TRIP = { date: DAY, endDate: LAST_DAY, startDate: DAY };
const RECORD = { ...TRIP, travelEndDate: LAST_DAY, travelStartDate: DAY };
const WAYS = [[DAY], [DAY, LAST_DAY], [RECORD], [RECORD, DAY]];

/** These are about a moment, or start a day where the reader is, and differ on purpose. */
const LOCAL = new Set([
  "lib/formatDate.js formatDisplayDateTime",
  "lib/portal/periodFilter.js endOfDateOnly",
  "lib/portal/periodFilter.js parseDateOnly",
  "lib/portal/periodFilter.js parseRowDate",
]);
const REACT = /from "react"/;

const home = process.env.TZ;
afterEach(() => {
  process.env.TZ = home;
});

const found = readdirSync(SRC, { recursive: true })
  .map(String)
  .filter((file) => CODE.test(file) && !OUTSIDE.test(file))
  .map((file) => ({ code: readFileSync(join(SRC, file), "utf8"), file }))
  .filter(({ code }) => !REACT.test(code))
  .flatMap(({ code, file }) => [...code.matchAll(ABOUT_A_DAY)].map(([, name]) => ({ file, name })))
  .sort((left, right) => (left.file < right.file ? -1 : 1));

/** What it says, or nothing for a way it cannot be asked. */
function say(ask: (...args: (object | string)[]) => object | string, way: (object | string)[]) {
  try {
    return JSON.stringify(ask(...way)) ?? "";
  } catch {
    return "";
  }
}

test("a day is the same day wherever it is read", async () => {
  const answered = new Set<string>();
  const differ: string[] = [];
  for (const { file, name } of found) {
    // biome-ignore lint/performance/noAwaitInLoops: the place is set for the whole process
    const { [name]: ask } = await import(join(SRC, file));
    if (!(ask instanceof Function)) {
      continue;
    }
    for (const way of WAYS) {
      const said = PLACES.map((place) => {
        process.env.TZ = place;
        return say(ask, way);
      });
      if (said[0]) {
        answered.add(name);
      }
      const same = new Set(said).size === 1;
      if (!(same || LOCAL.has(`${file} ${name}`))) {
        differ.push(`${file} ${name}: ${PLACES.map((at, i) => `${at} ${said[i]}`).join(", ")}`);
      }
    }
  }
  expect(differ).toEqual([]);
  expect(answered.size).toBeGreaterThan(50);
});
