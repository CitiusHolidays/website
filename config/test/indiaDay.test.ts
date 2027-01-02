import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Glob } from "bun";

/**
 * A moment written as a day by `toISOString()` gives the UTC day, which until 05:30 in India is
 * yesterday. `indiaCalendarDate` gives the day staff and customers are in.
 */
const DAY_OF_A_MOMENT =
  /new Date\(((?:[^()]|\([^()]*\))*)\)\s*\.toISOString\(\)\s*\.(?:slice\(0, 10\)|split\("T"\))/g;
/** No argument is now; the others are names of moments. */
const MOMENT = /^\s*$|\bnow\b|Now\b|At\b|Date\.now\(\)|[Tt]imestamp/;
/** To India, or to where the visitor of the website is, by the clock of their own browser. */
const MOVED = /IST_OFFSET_MS|INDIA_OFFSET_MS|getTimezoneOffset\(\)/;
const NOT_THE_APP = /^src\/flows\/|\.test\.|\.flow\.|\.integration\.|\.fixture\.|\/_generated\//;

/**
 * The reminders still go by the UTC day. Moving them changes when a run started by hand at night sends
 * email, which the owner decides (`emailsStayTheSame.convex.integration.ts`).
 */
const WAITS_FOR_THE_OWNER = new Map([
  ["convex/crm/notificationWorkAudience.ts", 3],
  ["convex/crm/workflowNudges.ts", 3],
]);

function utcDays(source: string) {
  return [...source.matchAll(DAY_OF_A_MOMENT)].flatMap(([words, from = "", ..._rest]) =>
    MOMENT.test(from) && !MOVED.test(from) ? [words] : []
  );
}

test("the check knows a UTC day from an India day and from plain date arithmetic", () => {
  expect(utcDays("new Date().toISOString().slice(0, 10)")).toHaveLength(1);
  expect(utcDays("new Date(Date.now() + 14 * DAY).toISOString().slice(0, 10)")).toHaveLength(1);
  expect(utcDays("new Date(report.submittedAt).toISOString().slice(0, 10)")).toHaveLength(1);
  expect(utcDays("new Date(now + IST_OFFSET_MS).toISOString().slice(0, 10)")).toEqual([]);
  expect(
    utcDays("new Date(now - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)")
  ).toEqual([]);
  expect(utcDays("new Date(Date.parse(day) + DAY).toISOString().slice(0, 10)")).toEqual([]);
});

test("no day is read off a moment in UTC", async () => {
  const found: string[] = [];
  for await (const path of new Glob("{convex,src}/**/*.{ts,tsx,js,jsx}").scan(".")) {
    if (!NOT_THE_APP.test(path)) {
      const days = utcDays(readFileSync(path, "utf8"));
      if (days.length !== (WAITS_FOR_THE_OWNER.get(path) ?? 0)) {
        found.push(...days.map((words) => `${path}: ${words}`));
      }
    }
  }
  expect(found).toEqual([]);
});
