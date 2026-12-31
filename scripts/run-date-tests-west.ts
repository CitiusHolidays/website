import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";

/**
 * Runs every test about dates again on a clock west of UTC. The normal runs use India's clock and
 * UTC, and on both a day read as midnight UTC still falls on the right day; in New York it is the day
 * before. Tests that draw screens are left out: they cost ten times as much and found nothing more.
 * See docs/BAD_INPUT.md.
 */
const ROOT = join(import.meta.dirname, "..");
const WEST = "America/New_York";
const BUN_TEST = /(?<!\.mounted)\.test\.[jt]sx?$/;
const ABOUT_DATES = /new Date\(|Date\.(?:parse|UTC)|toISOString|\d{4}-\d{2}-\d{2}/;
const DRAWS_SCREENS = /jsdom|happy-dom/;

/** Faults of the product that wait for their owner. The run fails once one is mended: take it out. */
const WAITING = [
  {
    file: "src/components/account/accountPresentation.test.js",
    why: "getDepartureLabel counts to noon of the first day, so before noon it says one day too many",
  },
];

/** Whether a test file reads or writes dates and needs no screen. */
export const isAboutDates = (file: string, text: string) =>
  BUN_TEST.test(file) && ABOUT_DATES.test(text) && !DRAWS_SCREENS.test(text);

function dateTests() {
  return ["config", "convex", "src"].flatMap((folder) =>
    readdirSync(join(ROOT, folder), { encoding: "utf8", recursive: true })
      .map((file) => `./${folder}/${file}`)
      .filter(
        (file) => BUN_TEST.test(file) && isAboutDates(file, readFileSync(join(ROOT, file), "utf8"))
      )
  );
}

function passesInTheWest(files: readonly string[], stdio: "ignore" | "inherit") {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const cores = Math.max(1, availableParallelism() - 1);
  spawn(
    process.execPath,
    ["test", `--parallel=${cores}`, "--isolate", "--max-concurrency=1", ...files],
    { cwd: ROOT, env: { ...process.env, TZ: WEST }, stdio }
  ).once("close", (status) => resolve(status === 0));
  return promise;
}

if (import.meta.main) {
  const waiting = new Set(WAITING.map(({ file }) => `./${file}`));
  const files = dateTests().filter((file) => !waiting.has(file));
  const passed = await passesInTheWest(files, "inherit");
  const answers = await Promise.all(
    WAITING.map(async (one) => ({
      ...one,
      mended: await passesInTheWest([`./${one.file}`], "ignore"),
    }))
  );
  for (const { file, mended, why } of answers) {
    console.info(
      mended
        ? `${file} passes in ${WEST} now. Take it out of WAITING in scripts/run-date-tests-west.ts.`
        : `Known, waiting for its owner: ${file}: ${why}.`
    );
  }
  if (!passed) {
    console.error(
      `A test above fails only on a clock west of UTC when it passes in \`bun run test\`. Read a day without a time with convex/crm/referenceTimePolicy.ts, and use the getUTC functions on it. Repeat it: TZ=${WEST} bun test <file>. See docs/BAD_INPUT.md.`
    );
  }
  process.exitCode = passed && !answers.some(({ mended }) => mended) ? 0 : 1;
}
