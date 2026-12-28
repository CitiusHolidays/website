import { spawn, spawnSync } from "node:child_process";
import { availableParallelism } from "node:os";
import { resolve } from "node:path";
import { isRuntimeString } from "../../src/lib/runtimeValues";
import { formatCliHelp, parseCliArguments } from "../commands/cli";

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
  { args: ["run", "test"], command: "bun", id: "all-tests", label: "Complete test suite" },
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

const HEAVY_TEST_GATE_IDS = new Set(["all-tests", "coverage"]);

const QUALITY_CLI = {
  command: "bun run quality:target-neutral",
  description:
    "Run the required target-neutral quality gates in parallel waves (fast static checks first, then test/coverage suites), or only the named ones.",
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

/** Split gates into Wave 1 (fast static/in-memory gates) and Wave 2 (full test/coverage suites). */
export function partitionQualityGateWaves(
  gates: readonly TargetNeutralQualityGate[]
): TargetNeutralQualityGate[][] {
  const fast = gates.filter((gate) => !HEAVY_TEST_GATE_IDS.has(gate.id));
  const heavy = gates.filter((gate) => HEAVY_TEST_GATE_IDS.has(gate.id));
  const waves: TargetNeutralQualityGate[][] = [];
  if (fast.length > 0) {
    waves.push(fast);
  }
  if (heavy.length > 0) {
    waves.push(heavy);
  }
  return waves;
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
      stdio: ["ignore", "pipe", "pipe"],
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

function runSingleGateStreaming(gate: TargetNeutralQualityGate, root: string) {
  console.log(`Running ${gate.label}...`);
  const started = performance.now();
  const status =
    spawnSync(gate.command, gate.args, {
      cwd: root,
      stdio: "inherit",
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
  cpus: number
) {
  if (wave.length === 1) {
    const [gate] = wave;
    return runSingleGateStreaming(gate, root);
  }

  const isHeavyWave = wave.every((gate) => HEAVY_TEST_GATE_IDS.has(gate.id));
  const perGateWorkers = isHeavyWave
    ? String(Math.max(2, Math.floor(cpus / wave.length)))
    : undefined;
  console.log(
    `Running ${wave.length} gates in parallel: ${wave.map((gate) => gate.label).join(", ")}...`
  );

  const results = await Promise.all(
    wave.map((gate) => {
      const env: NodeJS.ProcessEnv = perGateWorkers
        ? { ...process.env, BUN_TEST_PARALLEL: process.env.BUN_TEST_PARALLEL || perGateWorkers }
        : process.env;
      return runGateBuffered(gate, root, env);
    })
  );

  let failedGate: string | null = null;
  for (const result of results) {
    if (result.status === 0) {
      console.log(`Passed: ${result.gate.label} (${result.durationSec}s)`);
    } else {
      failedGate ??= result.gate.id;
      console.log(`Failed: ${result.gate.label} (${result.durationSec}s)`);
      if (result.output.trim().length > 0) {
        process.stderr.write(result.output);
      }
    }
  }
  return failedGate === null ? { failedGate: null, ok: true } : { failedGate, ok: false };
}

async function runTargetNeutralQualityParallel(
  gates: readonly TargetNeutralQualityGate[],
  root: string
) {
  const [firstWave, secondWave] = partitionQualityGateWaves(gates);
  const cpus = availableParallelism();

  if (firstWave) {
    const firstResult = await runQualityWave(firstWave, root, cpus);
    if (!firstResult.ok) {
      return firstResult;
    }
  }

  if (secondWave) {
    const secondResult = await runQualityWave(secondWave, root, cpus);
    if (!secondResult.ok) {
      return secondResult;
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
      const gates = selectTargetNeutralQualityGates(
        isRuntimeString(parsed.values.only) ? parsed.values.only : undefined
      );
      const root = resolve(import.meta.dir, "../..");
      const sequential = Boolean(parsed.values.sequential);
      const result = sequential
        ? runTargetNeutralQuality(
            (gate) =>
              spawnSync(gate.command, gate.args, {
                cwd: root,
                stdio: "inherit",
              }).status === 0
                ? 0
                : 1,
            console.log,
            gates
          )
        : await runTargetNeutralQualityParallel(gates, root);
      if (!result.ok) {
        process.exitCode = 1;
      }
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Target-neutral quality failed");
    process.exitCode = 1;
  }
}
