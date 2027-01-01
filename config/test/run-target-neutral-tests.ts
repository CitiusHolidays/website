import { spawn, spawnSync } from "node:child_process";
import { availableParallelism } from "node:os";

/**
 * Citius staff work in India, so this lane runs on their clock. A date read on a UTC machine can
 * look right there and be a day early on theirs. The coverage gate runs the same tests in UTC, as
 * the hosted app does, so both clocks are covered. Set TZ to try another.
 */
export const STAFF_TIME_ZONE = "Asia/Kolkata";

/** Child environment for the Bun lane: keep an explicit TZ, otherwise use the staff clock. */
export function buildBunLaneEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...env, TZ: env.TZ || STAFF_TIME_ZONE };
}

const POSITIVE_INT_PATTERN = /^[1-9]\d*$/;

/** Resolve `--parallel` flag (optionally bounded via `BUN_TEST_PARALLEL` when sharing cores). */
export function buildBunParallelArg(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.BUN_TEST_PARALLEL?.trim();
  if (raw && POSITIVE_INT_PATTERN.test(raw)) {
    return `--parallel=${raw}`;
  }
  return "--parallel";
}

const CONCURRENT_LANE_MIN_CPUS = 8;

/**
 * Overlap Bun `--parallel` and Vitest `pool: "forks"` only on machines with enough cores; on
 * 4-vCPU CI runners, overlapping both saturates every core 2x and stretches long stress tests.
 */
export function shouldRunTestLanesConcurrently(cpus: number = availableParallelism()): boolean {
  return cpus >= CONCURRENT_LANE_MIN_CPUS;
}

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

/** Whether this run also reads every date on a clock west of UTC: once for each full run, never for chosen files. */
export const readsDatesInTheWest = (args: readonly string[], lanes: { bun: boolean }) =>
  lanes.bun && args.length === 0;

function runSync(command: string, args: string[], env: NodeJS.ProcessEnv = process.env) {
  return (
    spawnSync(command, args, {
      cwd: process.cwd(),
      env,
      stdio: "inherit",
    }).status ?? 1
  );
}

function runBufferedAsync(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env
): Promise<{ output: string; status: number }> {
  return new Promise((resolvePromise) => {
    const chunks: Buffer[] = [];
    const child = spawn(command, args, {
      cwd: process.cwd(),
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("close", (code) => {
      resolvePromise({ output: Buffer.concat(chunks).toString("utf8"), status: code ?? 1 });
    });
    child.on("error", (error) => {
      resolvePromise({ output: `${error.message}\n`, status: 1 });
    });
  });
}

function runStreamingAsync(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env
): Promise<number> {
  return new Promise((resolvePromise) => {
    const child = spawn(command, args, {
      cwd: process.cwd(),
      env,
      stdio: "inherit",
    });
    child.on("close", (code) => resolvePromise(code ?? 1));
    child.on("error", () => resolvePromise(1));
  });
}

if (import.meta.main) {
  try {
    const given = process.argv.slice(2);
    const lane = takeLane(given);
    const args = lane ? [] : given;
    const lanes = lane ?? classifyTargetNeutralTestArgs(args);
    const bunArgs = [
      "test",
      buildBunParallelArg(process.env),
      "--isolate",
      "--max-concurrency=1",
      "--path-ignore-patterns=e2e/specs/**",
      "--path-ignore-patterns=e2e/public/**",
      ...args,
    ];
    const vitestArgs = [
      "--no-install",
      "vitest",
      "run",
      "--config",
      "vitest.convex.config.mts",
      ...args,
    ];
    if (lanes.bun && lanes.convex && shouldRunTestLanesConcurrently()) {
      const [bunStatus, convexResult] = await Promise.all([
        runStreamingAsync("bun", bunArgs, buildBunLaneEnv(process.env)),
        runBufferedAsync("bunx", vitestArgs, process.env),
      ]);
      if (convexResult.output.length > 0) {
        process.stdout.write(convexResult.output);
      }
      if (bunStatus !== 0) {
        process.exitCode = bunStatus;
      } else if (convexResult.status !== 0) {
        process.exitCode = convexResult.status;
      }
    } else if (lanes.bun && lanes.convex) {
      const bunStatus = runSync("bun", bunArgs, buildBunLaneEnv(process.env));
      if (bunStatus === 0) {
        const convexStatus = runSync("bunx", vitestArgs);
        if (convexStatus !== 0) {
          process.exitCode = convexStatus;
        }
      } else {
        process.exitCode = bunStatus;
      }
    } else if (lanes.bun) {
      const status = runSync("bun", bunArgs, buildBunLaneEnv(process.env));
      if (status !== 0) {
        process.exitCode = status;
      }
    } else if (lanes.convex) {
      const status = runSync("bunx", vitestArgs);
      if (status !== 0) {
        process.exitCode = status;
      }
    }
    if (!process.exitCode && readsDatesInTheWest(args, lanes)) {
      process.exitCode = runSync("bun", ["run", "test:west"]);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Target-neutral test runner failed");
    process.exitCode = 1;
  }
}
