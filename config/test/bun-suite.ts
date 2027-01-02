import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { workersFor } from "./run-share";
import { turnInput } from "./turn";

/** The clock of the hosted app and of Convex. Every Bun test runs on it. */
export const HOSTED_TIME_ZONE = "UTC";

/**
 * Citius staff work in India. A date read on a UTC machine can look right there and be a day early on theirs, so
 * every test whose result can depend on the clock runs on theirs too.
 */
export const STAFF_TIME_ZONE = "Asia/Kolkata";

/** The clocks beside the hosted one. Another zone added here is watched and run in the same way. */
export const OTHER_TIME_ZONES: readonly string[] = [STAFF_TIME_ZONE];

export const BUN_PATH_IGNORES = [
  "--path-ignore-patterns=e2e/specs/**",
  "--path-ignore-patterns=e2e/public/**",
] as const;

/**
 * Bun gives a test five seconds. One that needs two on a quiet laptop then fails on a busy one, which says nothing about
 * the code. A test that hangs still fails here.
 */
const TEST_TIME_LIMIT = "--timeout=30000";

const CLOCK_WATCH = "./config/test/clock-watch.ts";
/** Where a checkout keeps how long each file took. */
export const BUN_TIMINGS = "node_modules/.cache/citius-tests/bun-timings.json";
/**
 * The clock's own variable, and the one built-in whose functions a test can hold without the watcher's knowing. In a list
 * of countries TZ is Tanzania: there it names an entry, which no setting of the clock ever holds.
 */
const NAMES_THE_ZONE = /\bTZ\b(?!\s*:\s*\{)|["']bun:jsc["']/;
const CODE = /\.[cm]?[jt]sx?$/;
const CODE_FOLDERS = ["config", "convex", "scripts", "src", "test-helpers"];
/** The runner and the watcher name TZ to set it, and tests load them to check them. */
const SETS_THE_ZONE = new Set(["config/test/bun-suite.ts", "config/test/clock-watch.ts"]);

/** Every file of ours, tests aside, that can read the zone out of the watcher's sight. */
export function filesOutOfSight(root: string) {
  return CODE_FOLDERS.flatMap((folder) =>
    existsSync(join(root, folder))
      ? readdirSync(join(root, folder), { encoding: "utf8", recursive: true })
          .map((file) => join(folder, file))
          .filter((file) => CODE.test(file) && !SETS_THE_ZONE.has(file))
          .map((file) => realpathSync(join(root, file)))
          .filter((file) => NAMES_THE_ZONE.test(readFileSync(file, "utf8")))
      : []
  );
}

export interface ClockRecord {
  file: string;
  zones: Record<string, string[]>;
}

export function parseClockReport(report: string): ClockRecord[] {
  return report
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

/**
 * The files to repeat on another clock: those the watcher noted for it, those that name TZ themselves, and,
 * to be safe, any that ran without leaving a record.
 */
export function filesForZone({
  ran,
  readSource,
  records,
  zone,
}: {
  ran: readonly string[];
  readSource: (file: string) => string;
  records: readonly ClockRecord[];
  zone: string;
}) {
  const noted = new Map(records.map((record) => [record.file, record.zones[zone]]));
  return ran.filter((file) => {
    const reasons = noted.get(file);
    return reasons === undefined || reasons.length > 0 || NAMES_THE_ZONE.test(readSource(file));
  });
}

function bun(args: readonly string[], root: string, env: NodeJS.ProcessEnv) {
  return (
    spawnSync("bun", ["test", ...args], {
      cwd: root,
      env,
      stdio: [turnInput(), "inherit", "inherit"],
    }).status ?? 1
  );
}

/** What the slower files took once, for a checkout that has measured nothing yet, such as CI's. */
export const FIRST_TIMINGS = join(import.meta.dir, "bun-timings.json");

function holdsTimings(path: string) {
  try {
    const { files, version } = JSON.parse(readFileSync(path, "utf8"));
    return version === 1 && Object.values(files).every(Number.isFinite);
  } catch {
    return false;
  }
}

/**
 * Runs the slowest files first, by what this checkout measured last time, so that none is left alone at the end. Parts of a
 * split run all go by the first timings, or two parts could divide the files in two ways and miss some.
 */
export function timingArgs(root: string, shard?: string) {
  if (shard) {
    return [`--timings=${FIRST_TIMINGS}`, `--shard=${shard}`];
  }
  const path = join(root, BUN_TIMINGS);
  if (!holdsTimings(path)) {
    // Bun refuses a file it cannot read, and a run that was stopped can leave half of one.
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, readFileSync(FIRST_TIMINGS));
  }
  return [`--timings=${path}`, "--update-timings"];
}

/** Every file with a result in Bun's JUnit report. */
export function filesInReport(xml: string) {
  return [
    ...new Set([...xml.matchAll(/<testsuite [^>]*?\bfile="([^"]+)"/g)].map(([, file]) => file)),
  ]
    .filter((file) => file !== undefined)
    .map((file) =>
      file
        .replaceAll("&quot;", '"')
        .replaceAll("&apos;", "'")
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&amp;", "&")
    );
}

/**
 * Runs the Bun tests once on the hosted clock, then repeats on each other clock the files whose result can depend on
 * it (see clock-watch.ts). A TZ that is already set runs them once, on that clock.
 */
export function runBunSuite({
  coverageDir,
  env = process.env,
  root,
  selection = [],
  shard,
  zones = OTHER_TIME_ZONES,
}: {
  coverageDir?: string;
  env?: NodeJS.ProcessEnv;
  root: string;
  selection?: readonly string[];
  /** One part of the whole, as `2/3`. The parts take about the same time. */
  shard?: string;
  zones?: readonly string[];
}) {
  // Counted again before the second run, since the memory left can have changed.
  const shared = () => [
    `--parallel=${workersFor("bun", { env })}`,
    "--isolate",
    TEST_TIME_LIMIT,
    ...BUN_PATH_IGNORES,
  ];
  const serial = "--max-concurrency=1";
  if (env.TZ && env.TZ !== HOSTED_TIME_ZONE && !coverageDir) {
    return bun([...shared(), serial, ...selection], root, env);
  }

  if (coverageDir) {
    // What an earlier run measured must never pass for this one.
    rmSync(resolve(root, coverageDir, "lcov.info"), { force: true });
  }
  const folder = mkdtempSync(join(tmpdir(), "citius-bun-suite-"));
  try {
    const clocks = join(folder, "clocks.jsonl");
    const junit = join(folder, "junit.xml");
    writeFileSync(clocks, "");
    const status = bun(
      [
        ...shared(),
        ...(zones.length > 0 ? [`--preload=${CLOCK_WATCH}`] : []),
        "--reporter=junit",
        `--reporter-outfile=${junit}`,
        // Bun can hang while it finishes a coverage run that also limits concurrency.
        ...(coverageDir
          ? ["--coverage", "--coverage-reporter=lcov", `--coverage-dir=${coverageDir}`]
          : [serial]),
        ...(selection.length === 0 ? timingArgs(root, shard) : []),
        ...selection,
      ],
      root,
      {
        ...env,
        CLOCK_WATCH_OUT_OF_SIGHT: JSON.stringify(filesOutOfSight(root)),
        CLOCK_WATCH_REPORT: clocks,
        CLOCK_WATCH_ZONES: zones.join(","),
        TZ: HOSTED_TIME_ZONE,
      }
    );
    if (status !== 0) {
      return status;
    }
    const ran = filesInReport(readFileSync(junit, "utf8"));
    const records = parseClockReport(readFileSync(clocks, "utf8")).map((record) => ({
      ...record,
      file: relative(realpathSync(root), realpathSync(record.file)),
    }));
    for (const zone of zones) {
      const files = filesForZone({
        ran,
        readSource: (file) => readFileSync(join(root, file), "utf8"),
        records,
        zone,
      });
      console.log(
        `${files.length} of ${ran.length} test files can depend on the clock. Running them in ${zone}.`
      );
      if (files.length > 0) {
        const again = bun([...shared(), serial, ...files.map((file) => `./${file}`)], root, {
          ...env,
          TZ: zone,
        });
        if (again !== 0) {
          return again;
        }
      }
    }
    return 0;
  } finally {
    rmSync(folder, { force: true, recursive: true });
  }
}
