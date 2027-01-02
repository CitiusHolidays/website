import { spawn, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { isRuntimeString } from "../../src/lib/runtimeValues";
import { formatCliHelp, parseCliArguments } from "../commands/cli";
import {
  coreShare,
  FULL_SPEED_OPTION,
  needOf,
  SHORT_OF_MEMORY,
  splitShare,
  takeShare,
  type Work,
  waitForTurn,
  workersFor,
} from "../test/run-share";
import { turnInput } from "../test/turn";

export interface TargetNeutralQualityGate {
  args: string[];
  command: string;
  id: string;
  label: string;
}

export const PINNED_BUN_VERSION = "1.5.0";

export const TARGET_NEUTRAL_QUALITY_GATES: readonly TargetNeutralQualityGate[] = [
  { args: ["run", "lint:all"], command: "bun", id: "lint-all", label: "Zero-warning lint" },
  { args: ["run", "typecheck"], command: "bun", id: "app-types", label: "Application types" },
  {
    args: ["run", "convex:typecheck"],
    command: "bun",
    id: "convex-types",
    label: "Convex types",
  },
  {
    args: ["run", "test", "--lane", "bun"],
    command: "bun",
    id: "bun-tests",
    label: "Complete Bun test suite",
  },
  {
    args: ["run", "test", "--lane", "convex"],
    command: "bun",
    id: "convex-tests",
    label: "Complete Convex integration suite",
  },
  {
    args: ["run", "coverage:check"],
    command: "bun",
    id: "coverage",
    label: "High-risk coverage contract",
  },
  {
    args: ["run", "test:flows"],
    command: "bun",
    id: "flows",
    label: "In-memory Staff screen flows",
  },
  {
    args: ["run", "deadcode:ratchet"],
    command: "bun",
    id: "deadcode",
    label: "Dead-code ratchet",
  },
  {
    args: [
      "run",
      "doctor",
      "--",
      "--no-score",
      "--no-supply-chain",
      "--blocking",
      "warning",
      "--scope",
      "full",
      "--no-cache",
    ],
    command: "bun",
    id: "doctor",
    label: "React Doctor zero-warning scan",
  },
] as const;

/** These fill every core they may take, so they run one after the other, in this order. */
const TEST_GATE_IDS = ["bun-tests", "coverage", "convex-tests"];

/** What each static gate does, for its part of the memory and the cores. */
const WORK_OF_GATE = new Map<string, Work>([
  ["app-types", "types"],
  ["convex-types", "types"],
  ["deadcode", "deadcode"],
  ["doctor", "doctor"],
  ["flows", "flows"],
  ["lint-all", "lint"],
]);

/** Two share the cores and the memory of the check between them. With too little for both they take turns. */
const STATIC_GATES_AT_ONCE = 2;
/** The longest starts first, so that the other lane is done with all the rest when it ends. */
const LONGEST_FIRST = ["flows", "doctor", "lint-all"];

const COVERAGE_DIR = "coverage";

const QUALITY_CLI = {
  command: "bun run quality:target-neutral",
  description:
    "Run the required target-neutral quality gates in waves (static checks first, then the test suites), or only the named ones.",
  options: [
    {
      description: "Comma-separated gate ids to run, for example lint-all,app-types",
      name: "only",
      type: "string",
    },
    {
      description: "Run selected gates strictly one at a time instead of parallel waves",
      name: "sequential",
      type: "boolean",
    },
    {
      description: "Run one part of the Bun tests, as 2/3. Their coverage is then judged by itself",
      name: "bun-shard",
      type: "string",
    },
    FULL_SPEED_OPTION,
  ],
} as const;

/** The named gates in their stable order; every gate when `only` is absent. Unknown ids fail. */
export function selectTargetNeutralQualityGates(only?: string) {
  if (only === undefined) {
    return TARGET_NEUTRAL_QUALITY_GATES;
  }
  const ids = only.split(",").map((id) => id.trim());
  const known = new Set(TARGET_NEUTRAL_QUALITY_GATES.map((gate) => gate.id));
  const unknown = ids.filter((id) => !known.has(id));
  if (ids.length === 0 || unknown.length > 0) {
    throw new Error(`Unknown quality gate: ${unknown.join(", ") || "(none)"}`);
  }
  return TARGET_NEUTRAL_QUALITY_GATES.filter((gate) => ids.includes(gate.id));
}

export function assertPinnedBunVersion(version: string | undefined) {
  if (version !== PINNED_BUN_VERSION) {
    throw new Error(
      `Target-neutral quality requires Bun ${PINNED_BUN_VERSION}; received ${version || "unknown"}.`
    );
  }
}

/** The static gates together, the longest first, then each test suite by itself. */
export function partitionQualityGateWaves(
  gates: readonly TargetNeutralQualityGate[]
): TargetNeutralQualityGate[][] {
  const place = ({ id }: TargetNeutralQualityGate) => {
    const found = LONGEST_FIRST.indexOf(id);
    return found < 0 ? LONGEST_FIRST.length : found;
  };
  return [
    gates
      .filter((gate) => !TEST_GATE_IDS.includes(gate.id))
      .toSorted((one, other) => place(one) - place(other)),
    ...TEST_GATE_IDS.map((id) => gates.filter((gate) => gate.id === id)),
  ].filter((wave) => wave.length > 0);
}

/** Does all the work, so many pieces at once. The next piece starts as soon as any one ends. */
export async function inLanes<Piece>(
  pieces: readonly Piece[],
  lanes: number,
  work: (piece: Piece, lane: number) => Promise<void>
) {
  const line = pieces.entries();
  const workOn = async (lane: number): Promise<void> => {
    const { done, value } = line.next();
    if (!done) {
      await work(value[1], lane);
      await workOn(lane);
    }
  };
  await Promise.all(Array.from({ length: lanes }, (_, lane) => workOn(lane)));
}

/**
 * The Bun tests can measure coverage while they run. When both gates are asked for, the coverage gate then only judges
 * what that run measured. By itself it runs the tests, as `bun run coverage:check` does.
 */
export function shareCoverageRun(
  gates: readonly TargetNeutralQualityGate[],
  env: NodeJS.ProcessEnv = process.env,
  bunShard?: string
) {
  if (bunShard) {
    // One part cannot be judged. It leaves its report for `coverage:check --lcov`, which joins the parts.
    const partOf = { CITIUS_BUN_SHARD: bunShard, CITIUS_COVERAGE_DIR: COVERAGE_DIR };
    return { env: { ...env, ...partOf }, gates };
  }
  const ids = new Set(gates.map((gate) => gate.id));
  if (!(ids.has("bun-tests") && ids.has("coverage"))) {
    return { env, gates };
  }
  return {
    env: { ...env, CITIUS_COVERAGE_DIR: COVERAGE_DIR },
    gates: gates.map((gate) =>
      gate.id === "coverage"
        ? { ...gate, args: [...gate.args, "--", "--lcov", `${COVERAGE_DIR}/lcov.info`] }
        : gate
    ),
  };
}

export function runTargetNeutralQuality(
  runGate: (gate: TargetNeutralQualityGate) => number,
  write: (line: string) => void = console.log,
  gates: readonly TargetNeutralQualityGate[] = TARGET_NEUTRAL_QUALITY_GATES
) {
  for (const gate of gates) {
    write(`Running ${gate.label}...`);
    if (runGate(gate) !== 0) {
      write(`Failed: ${gate.label}`);
      return { failedGate: gate.id, ok: false };
    }
    write(`Passed: ${gate.label}`);
  }
  write(
    gates.length === TARGET_NEUTRAL_QUALITY_GATES.length
      ? "All required target-neutral quality gates passed."
      : `Selected target-neutral quality gates passed: ${gates.map((gate) => gate.id).join(", ")}.`
  );
  return { failedGate: null, ok: true };
}

function runGateBuffered(
  gate: TargetNeutralQualityGate,
  cwd: string,
  env: NodeJS.ProcessEnv
): Promise<{
  durationSec: string;
  gate: TargetNeutralQualityGate;
  output: string;
  status: number;
}> {
  return new Promise((resolvePromise) => {
    const started = performance.now();
    const chunks: Buffer[] = [];
    const child = spawn(gate.command, gate.args, {
      cwd,
      env,
      stdio: [turnInput(), "pipe", "pipe"],
    });
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("close", (code) => {
      resolvePromise({
        durationSec: ((performance.now() - started) / 1000).toFixed(1),
        gate,
        output: Buffer.concat(chunks).toString("utf8"),
        status: code ?? 1,
      });
    });
    child.on("error", (error) => {
      resolvePromise({
        durationSec: ((performance.now() - started) / 1000).toFixed(1),
        gate,
        output: `${error.message}\n`,
        status: 1,
      });
    });
  });
}

function runSingleGateStreaming(
  gate: TargetNeutralQualityGate,
  root: string,
  env: NodeJS.ProcessEnv
) {
  console.log(`Running ${gate.label}...`);
  const started = performance.now();
  const status =
    spawnSync(gate.command, gate.args, {
      cwd: root,
      env,
      stdio: [turnInput(), "inherit", "inherit"],
    }).status ?? 1;
  const durationSec = ((performance.now() - started) / 1000).toFixed(1);
  if (status !== 0) {
    console.log(`Failed: ${gate.label} (${durationSec}s)`);
    return { failedGate: gate.id, ok: false };
  }
  console.log(`Passed: ${gate.label} (${durationSec}s)`);
  return { failedGate: null, ok: true };
}

async function runQualityWave(
  wave: readonly TargetNeutralQualityGate[],
  root: string,
  env: NodeJS.ProcessEnv
) {
  if (wave.length === 1) {
    const [gate] = wave;
    return runSingleGateStreaming(gate, root, withThreadLimits(gate, env));
  }

  const works = wave.map((gate) => WORK_OF_GATE.get(gate.id) ?? "types");
  // Any two can meet, so each lane gets what the largest of them needs.
  const largest = works.reduce((most, work) => (needOf(work, 1) > needOf(most, 1) ? work : most));
  const shares = splitShare(
    Array.from({ length: STATIC_GATES_AT_ONCE }, () => largest),
    { env }
  );
  if (!shares) {
    console.log(
      `Too little memory or too few cores for ${STATIC_GATES_AT_ONCE} gates at once. They take turns, which takes longer.`
    );
  }
  console.log(
    `Running ${wave.length} gates, ${shares ? STATIC_GATES_AT_ONCE : 1} at a time: ${wave.map((gate) => gate.label).join(", ")}...`
  );

  // Each says what it found, also after another has failed.
  let failedGate: string | null = null;
  await inLanes(wave, shares ? STATIC_GATES_AT_ONCE : 1, async (gate, lane) => {
    const result = await runGateBuffered(
      gate,
      root,
      withThreadLimits(gate, { ...env, ...shares?.[lane] })
    );
    for (const line of result.output.split("\n")) {
      if (line.startsWith(SHORT_OF_MEMORY)) {
        console.log(line);
      }
    }
    if (result.status === 0) {
      console.log(`Passed: ${gate.label} (${result.durationSec}s)`);
    } else {
      failedGate ??= gate.id;
      console.log(`Failed: ${gate.label} (${result.durationSec}s)`);
      if (result.output.trim().length > 0) {
        process.stderr.write(result.output);
      }
    }
  });
  return failedGate === null ? { failedGate: null, ok: true } : { failedGate, ok: false };
}

/** Tells each static tool how many threads it may start: Biome and oxlint, the type checker, React Doctor. */
function withThreadLimits(gate: TargetNeutralQualityGate, env: NodeJS.ProcessEnv) {
  const threads = String(coreShare(env));
  return {
    ...env,
    GOMAXPROCS: threads,
    RAYON_NUM_THREADS: threads,
    ...(gate.id === "doctor" && { REACT_DOCTOR_PARALLEL: String(workersFor("doctor", { env })) }),
  };
}

async function runTargetNeutralQualityParallel(
  gates: readonly TargetNeutralQualityGate[],
  root: string,
  env: NodeJS.ProcessEnv
) {
  for (const wave of partitionQualityGateWaves(gates)) {
    // biome-ignore lint/performance/noAwaitInLoops: each wave starts only when the one before it passed
    const result = await runQualityWave(wave, root, env);
    if (!result.ok) {
      return result;
    }
  }

  console.log(
    gates.length === TARGET_NEUTRAL_QUALITY_GATES.length
      ? "All required target-neutral quality gates passed."
      : `Selected target-neutral quality gates passed: ${gates.map((gate) => gate.id).join(", ")}.`
  );
  return { failedGate: null, ok: true };
}

if (import.meta.main) {
  try {
    const parsed = parseCliArguments(process.argv.slice(2), QUALITY_CLI);
    if (parsed.help) {
      console.log(formatCliHelp(QUALITY_CLI));
    } else {
      assertPinnedBunVersion(process.versions.bun);
      const selected = selectTargetNeutralQualityGates(
        isRuntimeString(parsed.values.only) ? parsed.values.only : undefined
      );
      takeShare(Boolean(parsed.values["full-speed"]));
      await waitForTurn();
      const { env, gates } = shareCoverageRun(
        selected,
        process.env,
        isRuntimeString(parsed.values["bun-shard"]) ? parsed.values["bun-shard"] : undefined
      );
      const root = resolve(import.meta.dir, "../..");
      const sequential = Boolean(parsed.values.sequential);
      const result = sequential
        ? runTargetNeutralQuality(
            (gate) =>
              spawnSync(gate.command, gate.args, {
                cwd: root,
                env: withThreadLimits(gate, env),
                stdio: [turnInput(), "inherit", "inherit"],
              }).status === 0
                ? 0
                : 1,
            console.log,
            gates
          )
        : await runTargetNeutralQualityParallel(gates, root, env);
      if (!result.ok) {
        process.exitCode = 1;
      }
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Target-neutral quality failed");
    process.exitCode = 1;
  }
}
