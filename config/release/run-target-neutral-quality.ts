import { spawnSync } from "node:child_process";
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

const QUALITY_CLI = {
  command: "bun run quality:target-neutral",
  description:
    "Run the required target-neutral quality gates in order, or only the named ones (hosted CI runs them as parallel shards).",
  options: [
    {
      description: "Comma-separated gate ids to run, for example lint-all,app-types",
      name: "only",
      type: "string",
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
      const result = runTargetNeutralQuality(
        (gate) =>
          spawnSync(gate.command, gate.args, {
            cwd: root,
            stdio: "inherit",
          }).status === 0
            ? 0
            : 1,
        console.log,
        gates
      );
      if (!result.ok) {
        process.exitCode = 1;
      }
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Target-neutral quality failed");
    process.exitCode = 1;
  }
}
