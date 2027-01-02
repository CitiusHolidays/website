import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CHILD_TEST_TIMEOUT_MS, runChild } from "../../test-helpers/runChild";
import { parseClockReport } from "./bun-suite";
import { readsTheSameEverywhere } from "./local-text";

const INDIA = "Asia/Kolkata";
const NEW_YORK = "America/New_York";
/** Eight in the evening in UTC: already tomorrow in India, still today in New York. */
const EVENING = 'new Date("2026-03-04T20:00:00Z")';

/** Each way a result can depend on the zone, and the zones where it does. */
const DEPENDS: [string, string[]][] = [
  [`${EVENING}.getDate()`, [INDIA]],
  [`${EVENING}.getHours()`, [INDIA, NEW_YORK]],
  [`${EVENING}.toLocaleDateString("en-GB")`, [INDIA]],
  [`new Intl.DateTimeFormat("en-GB").format(${EVENING})`, [INDIA]],
  [`new Intl.DateTimeFormat("en-GB").formatToParts(${EVENING})`, [INDIA]],
  [`String(${EVENING})`, [INDIA, NEW_YORK]],
  ["Date()", [INDIA, NEW_YORK]],
  ["new Intl.DateTimeFormat().resolvedOptions().timeZone", [INDIA, NEW_YORK]],
  [`${EVENING}.getTimezoneOffset()`, [INDIA, NEW_YORK]],
  ["new Date(2026, 0, 31).getTime()", [INDIA, NEW_YORK]],
  ["new Date(new Date(2026, 0, 31)).toISOString()", [INDIA, NEW_YORK]],
  ["JSON.stringify({ at: new Date(2026, 0, 31) })", [INDIA, NEW_YORK]],
  ['new Date("2026-03-04T10:00") < new Date(0)', [INDIA, NEW_YORK]],
  ['Date.parse("2026-03-04T10:00")', [INDIA, NEW_YORK]],
  ["structuredClone([new Date(2026, 0, 31)])", [INDIA, NEW_YORK]],
  [
    "expect({ at: new Date(2026, 0, 31) }).toEqual({ at: new Date(1769817600000) })",
    [INDIA, NEW_YORK],
  ],
  // Half past two did not exist in New York that night.
  ["new Date(2026, 2, 8, 2, 30).getHours()", [NEW_YORK]],
  ['spawn("true")', [INDIA, NEW_YORK]],
  ['Bun.spawn(["true"])', [INDIA, NEW_YORK]],
  // The end of these looks like an offset.
  ['new Date("31-Jan-2026").toISOString()', [INDIA, NEW_YORK]],
  ['new Date("01-31-2026").toISOString()', [INDIA, NEW_YORK]],
  ['Date.parse("Jan-31-2026")', [INDIA, NEW_YORK]],
  [
    "expect({ due: new Date(2026, 0, 31) }).toEqual(expect.objectContaining({ due: new Date(1769817600000) }))",
    [INDIA, NEW_YORK],
  ],
  [
    "expect([new Date(2026, 0, 31)]).toEqual(expect.not.arrayContaining([new Date(0)]))",
    [INDIA, NEW_YORK],
  ],
  ["Bun.deepEquals(new Date(2026, 0, 31), new Date(0))", [INDIA, NEW_YORK]],
  ["isDeepStrictEqual(new Date(2026, 0, 31), new Date(0))", [INDIA, NEW_YORK]],
  ["notDeepStrictEqual(new Date(2026, 0, 31), new Date(0))", [INDIA, NEW_YORK]],
  [`${EVENING}.toTemporalInstant().toLocaleString("en-GB")`, [INDIA, NEW_YORK]],
  ["Bun.$`true`.quiet()", [INDIA, NEW_YORK]],
  ['runInNewContext("new Date(2026, 0, 31).getTime()")', [INDIA, NEW_YORK]],
  ["serialize(new Date(2026, 0, 31))", [INDIA, NEW_YORK]],
  ["zoneOfHelper()", [INDIA, NEW_YORK]],
  ["movedTo(new Date(1769889600000).getTime()).getDate()", [INDIA]],
  ["movedTo(new Date(2026, 0, 31)).getDate()", [INDIA, NEW_YORK]],
  ["utimesSync(import.meta.path, new Date(2026, 0, 31), 0)", [INDIA, NEW_YORK]],
  ["utimes(import.meta.path, 0, new Date(2026, 0, 31))", [INDIA, NEW_YORK]],
  ["clockAt(new Date(2026, 0, 31), () => Date.now())", [INDIA, NEW_YORK]],
  ["clockAt(new Date(2026, 0, 31), () => new Date())", [INDIA, NEW_YORK]],
  ["clockAt(new Date(2026, 0, 31), () => later(1000))", [INDIA, NEW_YORK]],
  [
    'clockAt(new Date(2026, 0, 31), () => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC" }).format())',
    [INDIA, NEW_YORK],
  ],
  ["jest.useFakeTimers({ now: new Date(2026, 0, 31) })", [INDIA, NEW_YORK]],
  ["jest.useFakeTimers().setSystemTime(new Date(2026, 0, 31))", [INDIA, NEW_YORK]],
  ["vi.useFakeTimers({ now: new Date(2026, 0, 31) })", [INDIA, NEW_YORK]],
  ['new Bun.Cookie("a", "b", { expires: new Date(2026, 0, 31) }).toString()', [INDIA, NEW_YORK]],
  ['new Bun.Cookie("a", "b", { expires: new Date(2026, 0, 31) }).expires', [INDIA, NEW_YORK]],
  ['Bun.Cookie.from("a", "b", { expires: new Date(2026, 0, 31) })', [INDIA, NEW_YORK]],
  ['new Bun.CookieMap().set("a", "b", { expires: new Date(2026, 0, 31) })', [INDIA, NEW_YORK]],
  [
    'new Bun.CookieMap().set(new Bun.Cookie("a", "b", { expires: new Date(2026, 0, 31) }))',
    [INDIA, NEW_YORK],
  ],
];

/** What reads a date and still answers the same on every clock. */
const STEADY = [
  "Date.now()",
  `${EVENING}.toISOString()`,
  `${EVENING}.getUTCDate()`,
  `${EVENING}.toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" })`,
  'new Date(2026, 0, 31).toLocaleDateString("en-GB")',
  "new Date(2026, 0, 31).getDate()",
  "new Date(2026, 0, 31).setDate(32)",
  'new Date("2026-03-04").getTime()',
  'new Date("2026-03-04T10:00:00+05:30").getTime()',
  "expect({ due: new Date(0) }).toEqual(expect.objectContaining({ due: new Date(0) }))",
  "Bun.deepEquals(new Date(0), new Date(0))",
  "clockAt(new Date(0), () => Date.now())",
  "[new Date(2026, 0, 31).getDate(), clockAt(new Date(0), () => Date.now())]",
  "[new Date(2026, 0, 31).getDate(), Date.now()]",
  "jest.useFakeTimers({ now: new Date(0) })",
  '[new Date(2026, 0, 31).getDate(), new Bun.Cookie("a", "b").toString()]',
  'new Bun.Cookie("a", "b", { expires: new Date(0) }).toString()',
];

const DAYS =
  "31-Jan-2026|01-31-2026|Jan-31-2026|1/31/2026|31 January 2026|Jan 31, 2026|Sat Jan 31 2026";
const ISO_DAYS =
  "2026|2026-01|2026-01-31|2026-1-31|2026-02-30|20260131|12026|+012026-01-31|2026/01/31";
const TIMES = "| 10:00| 10:00:30| 10:00:30.5|T10:00|T10:00:30.123| 10:00 PM";
const ZONES =
  "|Z| Z| GMT| UTC| UT| EST| pdt|+0530|+05:30| +0530| -05:30| GMT+0530| UTC-0500|-0500 (EST)| (UTC)| (GMT+0530)|-2026| 2026";
const formsOf = (list: string) => list.split("|");
/** Every day with every time and every ending: 1,000 and more texts, most of them odd. */
const TEXTS = formsOf(`${DAYS}|${ISO_DAYS}`).flatMap((day) =>
  formsOf(TIMES).flatMap((time) => formsOf(ZONES).map((zone) => `${day}${time}${zone}`))
);

test(
  "Takes a text for the same everywhere only when two other clocks agree",
  async () => {
    const read = async (zone: string) => {
      const code = `console.log(JSON.stringify(${JSON.stringify(TEXTS)}.map((text) => Date.parse(text))))`;
      const { stdout } = await runChild(process.execPath, ["-e", code], {
        env: { ...process.env, TZ: zone },
      });
      const moments: (number | null)[] = JSON.parse(stdout);
      return moments;
    };
    const [inUtc, ...others] = await Promise.all(["UTC", INDIA, NEW_YORK].map(read));
    const differs = TEXTS.filter((_text, index) =>
      others.some((moments) => moments[index] !== inUtc?.[index])
    );
    expect(differs.length).toBeGreaterThan(100);
    expect(differs.filter(readsTheSameEverywhere)).toEqual([]);
    expect(TEXTS.filter(readsTheSameEverywhere).length).toBeGreaterThan(100);
  },
  CHILD_TEST_TIMEOUT_MS
);

describe("Clock watcher", () => {
  let folder = "";
  let link = "";
  let noted = new Map<string, string[]>();
  const all = [...DEPENDS.map(([code]) => code), ...STEADY];
  const fileOf = (code: string) => `case-${all.indexOf(code)}.test.ts`;

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "citius-clock-watch-"));
    const report = join(folder, "clocks.jsonl");
    const helper = join(folder, "helper.ts");
    // A checkout can be reached through a link, and the runner then knows its files by another name than Bun does.
    link = `${folder}-link`;
    symlinkSync(folder, link);
    for (const code of all) {
      writeFileSync(
        join(folder, fileOf(code)),
        `import { afterEach, expect, jest, setSystemTime, test, vi } from "bun:test";
import { notDeepStrictEqual } from "node:assert/strict";
import { spawn } from "node:child_process";
import { utimesSync } from "node:fs";
import { utimes } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { serialize } from "node:v8";
import { runInNewContext } from "node:vm";
${code.startsWith("zoneOfHelper") ? 'import { zoneOfHelper } from "./helper";' : ""}
const movedTo = (at) => { const day = new Date(2026, 0, 1); day.setTime(at); return day; };
const clockAt = (at, read) => { setSystemTime(at); return read(); };
const later = (ms) => { jest.useFakeTimers(); jest.advanceTimersByTime(ms); return Date.now(); };
afterEach(() => { jest.useRealTimers(); setSystemTime(); });
void [clockAt, expect, jest, later, movedTo, vi, utimes, utimesSync, isDeepStrictEqual, notDeepStrictEqual, runInNewContext, serialize, spawn];
test("case", () => { void (${code}); });`
      );
    }
    writeFileSync(helper, "export const zoneOfHelper = () => process.env.TZ;");
    const run = await runChild(
      process.execPath,
      ["test", "--isolate", `--preload=${resolve(import.meta.dir, "clock-watch.ts")}`],
      {
        cwd: folder,
        env: {
          ...process.env,
          CLOCK_WATCH_OUT_OF_SIGHT: JSON.stringify([join(link, "helper.ts")]),
          CLOCK_WATCH_REPORT: report,
          CLOCK_WATCH_ZONES: `${INDIA},${NEW_YORK}`,
          TZ: "UTC",
        },
      }
    );
    expect(run.stderr).toContain(`${all.length} pass`);
    noted = new Map(
      parseClockReport(readFileSync(report, "utf8")).map(({ file, zones }) => [
        file.slice(file.lastIndexOf("/") + 1),
        Object.keys(zones).filter((zone) => zones[zone]?.length),
      ])
    );
  }, CHILD_TEST_TIMEOUT_MS);

  afterAll(() => {
    rmSync(link, { force: true });
    rmSync(folder, { force: true, recursive: true });
  });

  for (const [code, zones] of DEPENDS) {
    test(`notes ${code}`, () => {
      expect(noted.get(fileOf(code))).toEqual(zones);
    });
  }

  for (const code of STEADY) {
    test(`passes over ${code}`, () => {
      expect(noted.get(fileOf(code))).toEqual([]);
    });
  }
});
