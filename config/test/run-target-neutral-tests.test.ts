import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { classifyTargetNeutralTestArgs, STAFF_TIME_ZONE } from "./run-target-neutral-tests";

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

  test("Keeps Playwright specs out of the Bun lane", () => {
    const runner = readFileSync("config/test/run-target-neutral-tests.ts", "utf8");
    const coverage = readFileSync("config/release/coverage-ratchet.ts", "utf8");

    for (const source of [runner, coverage]) {
      expect(source).toContain("--path-ignore-patterns=e2e/specs/**");
      expect(source).toContain("--path-ignore-patterns=e2e/public/**");
    }
  });

  test("Runs the tests on the staff clock and measures coverage on the hosted app's", () => {
    const runner = readFileSync("config/test/run-target-neutral-tests.ts", "utf8");
    const coverage = readFileSync("config/release/coverage-ratchet.ts", "utf8");
    const workflow = readFileSync(".github/workflows/hosted-quality.yml", "utf8");

    expect(STAFF_TIME_ZONE).toBe("Asia/Kolkata");
    expect(runner).toContain("TZ: process.env.TZ || STAFF_TIME_ZONE");
    expect(coverage).toContain('TZ: "UTC"');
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
  });
});
