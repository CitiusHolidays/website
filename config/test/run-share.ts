import { existsSync, readdirSync } from "node:fs";
import { availableParallelism, constants, setPriority } from "node:os";
import { join, resolve } from "node:path";
import { availableMemoryMb } from "./memory";
import { isTurnTaken, TURN_VARIABLE, takeTurn } from "./turn";

/**
 * How much of the computer a check may take. Someone is usually working on the same laptop, so by default a check
 * uses a third of the cores, steps aside for other programs, and waits while another full check runs. CI has
 * the machine to itself, and `--full-speed` asks for all cores here. Neither may take more memory than there is.
 */

export const FULL_SPEED_OPTION = {
  description: "Use every core at normal priority instead of a third of them at low priority",
  name: "full-speed",
  type: "boolean",
} as const;

/**
 * What each kind of work holds at its peak, in MB: `base` whatever its size, and `worker` for each worker or thread.
 *
 * Measured on Linux x64 with Bun 1.5.0 and Node 22, as the peak of all its processes together, and rounded up:
 *   Bun tests      660 with one worker on the 28 slowest files with coverage; 2,060 with four on all files
 *   Convex tests   381 with one worker, 1,165 with four
 *   flows          1,000 with one worker, 1,850 with two, 3,160 with four, each process for at most 100 walks
 *   CRM flows      1,440 with one worker, 1,937 with two, 3,361 with four, the layout engine among them
 *   React Doctor   1,265 with one thread, 1,855 with four
 *   Biome 712, then oxlint 892: the same with one thread as with four
 *   TypeScript 1,684 and bloody-tsc 1,197, the same with one thread as with four
 *   dead code 259
 *   signed-in      3,141 to 5,056 with four browsers, beside the backend and the app's build
 */
const NEEDS = {
  browser: { base: 2500, worker: 700 },
  bun: { base: 200, worker: 700 },
  convex: { base: 200, worker: 350 },
  crm: { base: 800, worker: 650 },
  deadcode: { base: 300, worker: 0 },
  doctor: { base: 1100, worker: 250 },
  flows: { base: 300, worker: 800 },
  lint: { base: 950, worker: 0 },
  types: { base: 1700, worker: 0 },
} as const;
export type Work = keyof typeof NEEDS;

/** Nobody has measured one worker on a Mac yet. Pages are four times as large there, so this allows for half as much again. */
const MAC_FACTOR = 1.5;
/** Left alone for the person at the computer, whose programs also grow while a check runs. */
const KEPT_FOR_A_PERSON_MB = 3072;
const KEPT_IN_CI_MB = 1024;

const POSITIVE_INT_PATTERN = /^[1-9]\d*$/;
const FEWEST_WORKERS = 2;
const LAPTOP_SHARE = 3;
const FULL_SPEED_VARIABLE = "CITIUS_FULL_SPEED";
/** What a full check lets one of its steps take, when another step runs beside it. */
const WORKERS_VARIABLE = "CITIUS_WORKERS_GRANTED";
const MEMORY_VARIABLE = "CITIUS_MEMORY_GRANTED_MB";

export function isFullSpeed(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(env.CI) || env[FULL_SPEED_VARIABLE] === "1";
}

const positiveInt = (text: string | undefined) =>
  text && POSITIVE_INT_PATTERN.test(text.trim()) ? Number(text) : null;

/** The cores a check may keep busy: all of them at full speed, otherwise a third. */
export function coreShare(env: NodeJS.ProcessEnv = process.env, cpus = availableParallelism()) {
  const share = isFullSpeed(env) ? cpus : Math.floor(cpus / LAPTOP_SHARE);
  return Math.min(
    Math.max(FEWEST_WORKERS, share),
    positiveInt(env[WORKERS_VARIABLE]) ?? Number.POSITIVE_INFINITY
  );
}

/** The memory a check may fill now: what the computer can give, less what stays for the person. */
export function memoryShare(env: NodeJS.ProcessEnv = process.env, availableMb?: number) {
  const left =
    (availableMb ?? availableMemoryMb()) - (env.CI ? KEPT_IN_CI_MB : KEPT_FOR_A_PERSON_MB);
  return Math.max(0, Math.min(left, positiveInt(env[MEMORY_VARIABLE]) ?? Number.POSITIVE_INFINITY));
}

/** What some work holds at its peak with this many workers. */
export function needOf(work: Work, workers: number, platform: string = process.platform) {
  const { base, worker } = NEEDS[work];
  return (base + worker * workers) * (platform === "darwin" ? MAC_FACTOR : 1);
}

/** How the line starts that says why a check is slower. */
export const SHORT_OF_MEMORY = "Short of memory";
const inGb = (megabytes: number) => `${(megabytes / 1024).toFixed(1)} GB`;

/**
 * How many workers some work gets: the share of the cores, or what BUN_TEST_PARALLEL or `asked` names, but never more than
 * there are cores or than fit in the memory there is. One always runs, so a full computer makes a check slower and does not stop it.
 */
export function workersFor(
  work: Work,
  {
    asked,
    availableMb,
    cpus,
    env = process.env,
    platform = process.platform,
    write = console.error,
  }: {
    asked?: number;
    availableMb?: number;
    cpus?: number;
    env?: NodeJS.ProcessEnv;
    platform?: string;
    write?: (line: string) => void;
  } = {}
) {
  const share = coreShare(env, cpus);
  const cores = cpus ?? availableParallelism();
  // Beside another step, or a check of someone else, what was granted is the most.
  const granted = positiveInt(env[WORKERS_VARIABLE]) ?? Number.POSITIVE_INFINITY;
  const named = asked ?? positiveInt(env.BUN_TEST_PARALLEL) ?? share;
  // More workers than cores only wait for each other, until a test runs out of time.
  const wanted = Math.min(named, granted, Math.max(cores, share));
  const memory = memoryShare(env, availableMb);
  const each = needOf(work, 1, platform) - needOf(work, 0, platform);
  const fitting = Math.max(1, Math.floor((memory - needOf(work, 0, platform)) / each));
  if (fitting < wanted) {
    write(
      `${SHORT_OF_MEMORY}: ${fitting} of ${wanted} ${work} workers, because this check may fill ${inGb(memory)} now. It takes longer.`
    );
    return fitting;
  }
  if (wanted > share) {
    write(
      `${wanted} ${work} workers were asked for, more than the ${share} this check would take.`
    );
  }
  return wanted;
}

/**
 * What each of some steps may take when they run side by side; null when there is not enough for that. In CI, where nobody
 * else needs a core, each may start as many workers as if it were alone, and only the memory is split.
 */
export function splitShare(
  works: readonly Work[],
  {
    availableMb,
    cpus,
    env = process.env,
    platform = process.platform,
  }: {
    availableMb?: number;
    cpus?: number;
    env?: NodeJS.ProcessEnv;
    platform?: string;
  } = {}
) {
  const share = coreShare(env, cpus);
  const workers = env.CI ? share : Math.floor(share / works.length);
  const memory = memoryShare(env, availableMb);
  const needs = works.map((work) => needOf(work, Math.max(1, workers), platform));
  const spare = memory - needs.reduce((sum, need) => sum + need, 0);
  if (workers < 1 || spare < 0) {
    return null;
  }
  return needs.map((need) => ({
    [MEMORY_VARIABLE]: String(Math.floor(need + spare / works.length)),
    [WORKERS_VARIABLE]: String(workers),
  }));
}

/** Tells this process and the ones it starts how much they may take. */
export function takeShare(fullSpeed: boolean) {
  if (fullSpeed) {
    process.env[FULL_SPEED_VARIABLE] = "1";
  }
  if (!isFullSpeed()) {
    setPriority(constants.priority.PRIORITY_BELOW_NORMAL);
  }
}

/**
 * Waits until no other full check runs on this computer, in any checkout, then holds the turn until this process and all
 * it started have ended. The checks that this one starts are part of the same turn.
 */
export async function waitForTurn({
  env = process.env,
  path,
  write = console.log,
}: {
  env?: NodeJS.ProcessEnv;
  path?: string;
  write?: (line: string) => void;
} = {}) {
  if (env.CI || env[TURN_VARIABLE]) {
    return () => undefined;
  }
  const giveBack = await takeTurn({ path, write });
  if (!giveBack) {
    write("The file to take turns with cannot be opened, so this check takes one worker.");
    env[WORKERS_VARIABLE] = "1";
    return () => undefined;
  }
  env[TURN_VARIABLE] = "1";
  return () => {
    env[TURN_VARIABLE] = "";
    giveBack();
  };
}

const TEST_FOLDERS = ["config", "convex", "scripts", "src", "test-helpers"];
const TEST_FILE = /\.(?:test|convex\.integration)\.[cm]?[jt]sx?$/;
const MOST_CHOSEN_FILES = 40;

/** Whether these arguments pick a few test files, and not a whole suite or a large part of one. */
export function isFewTests(
  chosen: readonly string[],
  root = resolve(import.meta.dirname, "../..")
) {
  const parts = chosen
    .filter((argument) => !argument.startsWith("-"))
    .map((argument) => (argument.startsWith("./") ? argument.slice(2) : argument))
    .map((argument) =>
      argument.startsWith(`${root}/`) ? argument.slice(root.length + 1) : argument
    );
  const files = TEST_FOLDERS.filter((folder) => existsSync(join(root, folder))).flatMap((folder) =>
    readdirSync(join(root, folder), { encoding: "utf8", recursive: true }).map((file) =>
      join(folder, file)
    )
  );
  const picked = files.filter(
    (file) => TEST_FILE.test(file) && parts.some((part) => file.includes(part))
  );
  return picked.length > 0 && picked.length <= MOST_CHOSEN_FILES;
}

/** Whether this run writes the kept records anew. Another check would read them half written, so it never goes beside one. */
export const writesRecords = (env: NodeJS.ProcessEnv = process.env) =>
  env.ACCEPT_BACKEND_RECORDS === "1";

/** The turn for these tests: a few of them go on beside another check, and everything larger waits. */
export async function turnFor(chosen: readonly string[]) {
  await (isFewTests(chosen) && !writesRecords() ? stepAside() : waitForTurn());
}

/** For a few chosen tests, which do not wait: beside a full check of someone else they take one worker. */
export async function stepAside({
  env = process.env,
  path,
  write = console.error,
}: {
  env?: NodeJS.ProcessEnv;
  path?: string;
  write?: (line: string) => void;
} = {}) {
  if (!(env.CI || env[TURN_VARIABLE]) && (await isTurnTaken(path))) {
    write("A full check is running, so these tests take one worker.");
    env[WORKERS_VARIABLE] = "1";
  }
}
