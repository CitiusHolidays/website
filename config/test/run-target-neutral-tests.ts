import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { runBunSuite } from "./bun-suite";
import { takeShare, turnFor } from "./run-share";
import { turnInput } from "./turn";

const FULL_SPEED = "--full-speed";

/** `--lane bun` or `--lane convex` runs one lane whole. The release gates name both, so each can have its own runner. */
export function takeLane(args: string[]) {
  const [flag, lane, ...rest] = args;
  if (flag !== "--lane") {
    return null;
  }
  if ((lane !== "bun" && lane !== "convex") || rest.length > 0) {
    throw new Error("Use --lane bun or --lane convex, with nothing after it");
  }
  return { bun: lane === "bun", convex: lane === "convex" };
}

const CONVEX_INTEGRATION_PATTERN = /\.convex\.integration\.[cm]?[jt]sx?$/;

export function classifyTargetNeutralTestArgs(args: string[]) {
  const convexArgs = args.filter((arg) => CONVEX_INTEGRATION_PATTERN.test(arg));
  const otherArgs = args.filter((arg) => !CONVEX_INTEGRATION_PATTERN.test(arg));
  if (convexArgs.length > 0 && otherArgs.length > 0) {
    throw new Error(
      "Focused test arguments must select either Bun tests or Convex integration tests, not both"
    );
  }
  if (convexArgs.length > 0) {
    return { bun: false, convex: true } as const;
  }
  if (otherArgs.length > 0) {
    return { bun: true, convex: false } as const;
  }
  return { bun: true, convex: true } as const;
}

/**
 * Whether this run also reads every date on a clock west of UTC: once for each full run, by the first
 * part when the run is split, and never for chosen files.
 */
export const readsDatesInTheWest = (
  args: readonly string[],
  lanes: { bun: boolean },
  shard?: string
) => lanes.bun && args.length === 0 && (!shard || shard.startsWith("1/"));

/** The Convex integration tests, on the clock, with the kind of worker and the number of them that vitest.convex.config.mts sets. */
export function runConvexSuite(args: readonly string[]) {
  const vitestArgs = [
    "--no-install",
    "vitest",
    "run",
    "--config",
    "vitest.convex.config.mts",
    ...args,
  ];
  return spawnSync("bunx", vitestArgs, { stdio: [turnInput(), "inherit", "inherit"] }).status ?? 1;
}

if (import.meta.main) {
  try {
    const given = process.argv.slice(2);
    takeShare(given.includes(FULL_SPEED));
    const wanted = given.filter((argument) => argument !== FULL_SPEED);
    const lane = takeLane(wanted);
    const args = lane ? [] : wanted;
    const lanes = lane ?? classifyTargetNeutralTestArgs(args);
    await turnFor(args);
    // One lane after the other: each already uses every core it may take.
    const root = resolve(import.meta.dir, "../..");
    let status = lanes.bun
      ? runBunSuite({
          coverageDir: process.env.CITIUS_COVERAGE_DIR,
          root,
          selection: args,
          shard: process.env.CITIUS_BUN_SHARD,
        })
      : 0;
    if (status === 0 && lanes.convex) {
      status = runConvexSuite(args);
    }
    if (status === 0 && readsDatesInTheWest(args, lanes, process.env.CITIUS_BUN_SHARD)) {
      status = spawnSync("bun", ["run", "test:west"], { stdio: "inherit" }).status ?? 1;
    }
    process.exitCode = status;
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Target-neutral test runner failed");
    process.exitCode = 1;
  }
}
