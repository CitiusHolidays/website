import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildCoverageEnv } from "../release/coverage-ratchet";
import {
  buildBunLaneEnv,
  buildBunParallelArg,
  classifyTargetNeutralTestArgs,
  readsDatesInTheWest,
  STAFF_TIME_ZONE,
  shouldRunTestLanesConcurrently,
  takeLane,
} from "./run-target-neutral-tests";

describe("Target-neutral test runner selection", () => {
  test("Composes both lanes only for the unfiltered broad command", () => {
    expect(classifyTargetNeutralTestArgs([])).toEqual({ bun: true, convex: true });
  });

  test("Preserves focused Bun and Convex integration commands without double discovery", () => {
    expect(classifyTargetNeutralTestArgs(["src/example.test.ts"])).toEqual({
      bun: true,
      convex: false,
    });
    expect(classifyTargetNeutralTestArgs(["convex/example.convex.integration.ts"])).toEqual({
      bun: false,
      convex: true,
    });
    expect(() =>
      classifyTargetNeutralTestArgs(["src/example.test.ts", "convex/example.convex.integration.ts"])
    ).toThrow("either Bun tests or Convex integration tests");
  });

  test("Reads dates on a western clock once for each full run, and not for chosen files", () => {
    expect(readsDatesInTheWest([], classifyTargetNeutralTestArgs([]))).toBe(true);
    expect(readsDatesInTheWest([], { bun: true })).toBe(true);
    expect(readsDatesInTheWest([], { bun: false })).toBe(false);
    expect(readsDatesInTheWest(["src/example.test.ts"], { bun: true })).toBe(false);
  });

  test("Runs one whole lane when the release gates name it", () => {
    expect(takeLane([])).toBeNull();
    expect(takeLane(["src/example.test.ts"])).toBeNull();
    expect(takeLane(["--lane", "bun"])).toEqual({ bun: true, convex: false });
    expect(takeLane(["--lane", "convex"])).toEqual({ bun: false, convex: true });
    for (const wrong of [["--lane"], ["--lane", "vitest"], ["--lane", "bun", "src/a.test.ts"]]) {
      expect(() => takeLane(wrong)).toThrow("--lane bun or --lane convex");
    }
  });

  test("Keeps Playwright specs out of the Bun lane", () => {
    const runner = readFileSync("config/test/run-target-neutral-tests.ts", "utf8");
    const coverage = readFileSync("config/release/coverage-ratchet.ts", "utf8");

    for (const source of [runner, coverage]) {
      expect(source).toContain("--path-ignore-patterns=e2e/specs/**");
      expect(source).toContain("--path-ignore-patterns=e2e/public/**");
    }
  });

  test("Runs the tests on the staff clock and measures coverage on the hosted app's", () => {
    const workflow = readFileSync(".github/workflows/hosted-quality.yml", "utf8");
    const inherited = { CI: "1", PATH: "/usr/bin" };

    expect(STAFF_TIME_ZONE).toBe("Asia/Kolkata");
    expect(buildBunLaneEnv(inherited)).toEqual({ ...inherited, TZ: "Asia/Kolkata" });
    expect(buildBunLaneEnv({ ...inherited, TZ: "" })).toEqual({
      ...inherited,
      TZ: "Asia/Kolkata",
    });
    for (const zone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
      expect(buildBunLaneEnv({ ...inherited, TZ: zone })).toEqual({ ...inherited, TZ: zone });
      expect(buildCoverageEnv({ ...inherited, TZ: zone })).toEqual({ ...inherited, TZ: "UTC" });
    }
    // A TZ set for the whole workflow would put both runs on the same clock.
    expect(workflow).not.toContain(" TZ:");
  });

  test("Serializes shared-process tests without triggering Bun's coverage finalizer hang", () => {
    const runner = readFileSync("config/test/run-target-neutral-tests.ts", "utf8");
    const coverage = readFileSync("config/release/coverage-ratchet.ts", "utf8");
    // SAFETY: This test reads the repository-owned package JSON fixture.
    const packageJson = JSON.parse(readFileSync("package.json", "utf8"));

    expect(runner).toContain('"--max-concurrency=1"');
    expect(packageJson.scripts["test:bun"]).toContain("--max-concurrency=1");
    expect(coverage).not.toContain('"--max-concurrency=1"');
    expect(buildBunParallelArg({})).toBe("--parallel");
    expect(buildBunParallelArg({ BUN_TEST_PARALLEL: "8" })).toBe("--parallel=8");
    expect(buildBunParallelArg({ BUN_TEST_PARALLEL: "0" })).toBe("--parallel");
    expect(shouldRunTestLanesConcurrently(4)).toBe(false);
    expect(shouldRunTestLanesConcurrently(7)).toBe(false);
    expect(shouldRunTestLanesConcurrently(8)).toBe(true);
    expect(shouldRunTestLanesConcurrently(18)).toBe(true);
  });
});
