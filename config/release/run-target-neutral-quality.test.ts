import { describe, expect, test } from "bun:test";
import {
  assertPinnedBunVersion,
  PINNED_BUN_VERSION,
  partitionQualityGateWaves,
  runTargetNeutralQuality,
  selectTargetNeutralQualityGates,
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
    const fast = ["lint-all", "app-types", "convex-types", "flows", "deadcode", "doctor"];
    const wavesOf = (lanesTogether: boolean) =>
      partitionQualityGateWaves(TARGET_NEUTRAL_QUALITY_GATES, lanesTogether).map((wave) =>
        wave.map((gate) => gate.id)
      );
    expect(wavesOf(true)).toEqual([fast, ["bun-tests", "convex-tests", "coverage"]]);
    expect(wavesOf(false)).toEqual([fast, ["bun-tests", "coverage"], ["convex-tests"]]);
    expect(
      partitionQualityGateWaves(selectTargetNeutralQualityGates("coverage")).map((wave) =>
        wave.map((gate) => gate.id)
      )
    ).toEqual([["coverage"]]);
  });
});
