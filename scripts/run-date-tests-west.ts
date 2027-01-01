import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { waitForTurn, workersFor } from "../config/test/run-share";
import { turnInput } from "../config/test/turn";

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

if (import.meta.main) {
  await waitForTurn();
  const { status } = spawnSync(
    process.execPath,
    ["test", `--parallel=${workersFor("bun")}`, "--isolate", "--max-concurrency=1", ...dateTests()],
    { cwd: ROOT, env: { ...process.env, TZ: WEST }, stdio: [turnInput(), "inherit", "inherit"] }
  );
  if (status !== 0) {
    console.error(
      `A test above fails only on a clock west of UTC when it passes in \`bun run test\`. Read a day without a time with convex/crm/referenceTimePolicy.ts, and use the getUTC functions on it. Repeat it: TZ=${WEST} bun test <file>. See docs/BAD_INPUT.md.`
    );
  }
  process.exitCode = status ?? 1;
}
