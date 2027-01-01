import { describe, expect, test } from "bun:test";
import {
  assertPinnedBunVersion,
  inLanes,
  PINNED_BUN_VERSION,
  partitionQualityGateWaves,
  runTargetNeutralQuality,
  selectTargetNeutralQualityGates,
  shareCoverageRun,
  TARGET_NEUTRAL_QUALITY_GATES,
} from "./run-target-neutral-quality";

describe("Required target-neutral quality suite", () => {
  test("runs only the required checks in one stable order", () => {
    const visited: string[] = [];
    const result = runTargetNeutralQuality((gate) => {
      visited.push(gate.id);
      return 0;
    });

    expect(result).toEqual({ failedGate: null, ok: true });
    expect(visited).toEqual([
      "lint-all",
      "app-types",
      "convex-types",
      "bun-tests",
      "convex-tests",
      "coverage",
      "flows",
      "deadcode",
      "doctor",
    ]);
    expect(visited).toEqual(TARGET_NEUTRAL_QUALITY_GATES.map((gate) => gate.id));
  });

  test("rejects local runtime drift from the hosted Bun version", () => {
    expect(PINNED_BUN_VERSION).toBe("1.5.0");
    expect(() => assertPinnedBunVersion("1.5.0")).not.toThrow();
    expect(() => assertPinnedBunVersion("1.4.4")).toThrow("requires Bun 1.5.0");
    expect(() => assertPinnedBunVersion(undefined)).toThrow("received unknown");
  });

  test("stops immediately after the first failed gate", () => {
    const visited: string[] = [];
    const result = runTargetNeutralQuality(
      (gate) => {
        visited.push(gate.id);
        return gate.id === "bun-tests" ? 1 : 0;
      },
      () => undefined
    );

    expect(result).toEqual({ failedGate: "bun-tests", ok: false });
    expect(visited.at(-1)).toBe("bun-tests");
    expect(visited).not.toContain("coverage");
  });

  test("runs only the named gates, in the stable order, and rejects unknown names", () => {
    expect(selectTargetNeutralQualityGates()).toBe(TARGET_NEUTRAL_QUALITY_GATES);
    expect(selectTargetNeutralQualityGates("convex-types,lint-all").map((gate) => gate.id)).toEqual(
      ["lint-all", "convex-types"]
    );
    expect(() => selectTargetNeutralQualityGates("lint-all,lint")).toThrow(
      "Unknown quality gate: lint"
    );
    expect(() => selectTargetNeutralQualityGates("")).toThrow("Unknown quality gate");

    const visited: string[] = [];
    const lines: string[] = [];
    const result = runTargetNeutralQuality(
      (gate) => {
        visited.push(gate.id);
        return 0;
      },
      (line) => lines.push(line),
      selectTargetNeutralQualityGates("coverage")
    );
    expect(result).toEqual({ failedGate: null, ok: true });
    expect(visited).toEqual(["coverage"]);
    expect(lines.at(-1)).toBe("Selected target-neutral quality gates passed: coverage.");
  });

  test("partitions fast static/flow gates before heavy test/coverage suites", () => {
    const waves = partitionQualityGateWaves(TARGET_NEUTRAL_QUALITY_GATES).map((wave) =>
      wave.map((gate) => gate.id)
    );
    // The static ones together, the longest first. Each suite fills the cores it may take, and coverage judges what the
    // Bun tests measured.
    expect(waves).toEqual([
      ["flows", "doctor", "lint-all", "app-types", "convex-types", "deadcode"],
      ["bun-tests"],
      ["coverage"],
      ["convex-tests"],
    ]);
    expect(waves.flat().toSorted()).toEqual(
      TARGET_NEUTRAL_QUALITY_GATES.map((gate) => gate.id).toSorted()
    );
    expect(
      partitionQualityGateWaves(selectTargetNeutralQualityGates("coverage")).map((wave) =>
        wave.map((gate) => gate.id)
      )
    ).toEqual([["coverage"]]);
  });

  test("starts the next gate as soon as a lane is free, and never more than the lanes there are", async () => {
    const ends = new Map<string, () => void>();
    const started: string[] = [];
    const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
    const all = inLanes(["long", "a", "b", "c"], 2, async (piece, lane) => {
      started.push(`${piece} in ${lane}`);
      await new Promise<void>((resolve) => ends.set(piece, resolve));
    });
    expect(started).toEqual(["long in 0", "a in 1"]);
    for (const [piece, next] of [
      ["a", "b in 1"],
      ["b", "c in 1"],
    ] as const) {
      ends.get(piece)?.();
      // biome-ignore lint/performance/noAwaitInLoops: one ends after the other.
      await turn();
      expect(started.at(-1)).toBe(next);
    }
    ends.get("c")?.();
    ends.get("long")?.();
    await all;
    expect(started).toHaveLength(4);
  });

  test("measures coverage in the Bun tests when both gates run, and by itself when one does", () => {
    const argsOf = (only?: string) => {
      const { env, gates } = shareCoverageRun(selectTargetNeutralQualityGates(only), {});
      const args = gates.find((gate) => gate.id === "coverage")?.args;
      return { args, measuredIn: env.CITIUS_COVERAGE_DIR };
    };
    expect(argsOf()).toEqual({
      args: ["run", "coverage:check", "--", "--lcov", "coverage/lcov.info"],
      measuredIn: "coverage",
    });
    expect(argsOf("coverage")).toEqual({
      args: ["run", "coverage:check"],
      measuredIn: undefined,
    });
    expect(argsOf("bun-tests")).toEqual({ args: undefined, measuredIn: undefined });
  });
});
