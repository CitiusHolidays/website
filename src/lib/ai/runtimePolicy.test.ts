import { describe, expect, test } from "bun:test";
import {
  AI_ROUTE_BUDGET_MS,
  AI_RUNTIME_POLICIES,
  assertRuntimePolicy,
  type ProviderAttempt,
  planProviderAttempt,
  runProviderFallback,
} from "./runtimePolicy";

describe("AI runtime policy", () => {
  test("Plans one bounded attempt from the shared route budget", () => {
    expect(
      planProviderAttempt({
        index: 1,
        minimumAttemptMs: 100,
        model: "fallback:free",
        now: 450,
        providerAttemptTimeoutMs: 300,
        startedAt: 100,
        totalTimeoutMs: 1000,
      })
    ).toEqual({
      attempt: 2,
      fallback: true,
      model: "fallback:free",
      remainingMs: 650,
      timeoutMs: 300,
    });
    expect(
      planProviderAttempt({
        index: 2,
        minimumAttemptMs: 100,
        model: "last:free",
        now: 1001,
        providerAttemptTimeoutMs: 300,
        startedAt: 0,
        totalTimeoutMs: 1000,
      })
    ).toBeNull();
  });

  test("Uses measured free tool-capable models and leaves route headroom", () => {
    for (const policy of Object.values(AI_RUNTIME_POLICIES)) {
      expect(policy.models.length).toBeGreaterThanOrEqual(2);
      expect(policy.models.every((model) => model.endsWith(":free"))).toBe(true);
      expect(policy.maxRetries).toBe(0);
      expect(policy.totalTimeoutMs + policy.routeHeadroomMs).toBeLessThanOrEqual(
        AI_ROUTE_BUDGET_MS
      );
      expect(() => assertRuntimePolicy(policy)).not.toThrow();
    }

    expect(AI_RUNTIME_POLICIES.concierge.maxSteps).toBeGreaterThan(1);
    expect(AI_RUNTIME_POLICIES.concierge.models).toEqual([
      "nvidia/nemotron-3.5-super-vl:free",
      "z-ai/glm-5.2:free",
      "nvidia/nemotron-3-ultra-550b-a55b:free",
      "google/gemma-4-31b-it:free",
      "google/gemma-4-26b-a4b-it:free",
      "nvidia/nemotron-3-super-120b-a12b:free",
      "nvidia/nemotron-3.5-lightning:free",
      "openai/gpt-oss-20b:free",
    ]);
    expect(AI_RUNTIME_POLICIES.journeyPlanner.models).toEqual(AI_RUNTIME_POLICIES.concierge.models);
  });

  test("Returns primary success without using fallback", async () => {
    const attempts: string[] = [];
    const result = await runProviderFallback({
      models: ["primary:free", "fallback:free"],
      now: () => 0,
      runAttempt: ({ model }) => {
        attempts.push(model);
        return Promise.resolve({ value: "primary answer" });
      },
      totalTimeoutMs: 1000,
    });

    expect(result).toEqual({
      attempts: 1,
      fallback: false,
      model: "primary:free",
      value: "primary answer",
    });
    expect(attempts).toEqual(["primary:free"]);
  });

  test("Falls back after a primary timeout", async () => {
    let now = 0;
    const runAttempt = ({ model }: ProviderAttempt) => {
      if (model === "primary:free") {
        now = 300;
        throw new DOMException("timed out", "TimeoutError");
      }
      return Promise.resolve({ value: "fallback answer" });
    };

    const result = await runProviderFallback({
      models: ["primary:free", "fallback:free"],
      now: () => now,
      runAttempt,
      totalTimeoutMs: 1000,
    });

    expect(result.fallback).toBe(true);
    expect(result.model).toBe("fallback:free");
    expect(result.value).toBe("fallback answer");
  });

  test("Reports all-provider failure and budget exhaustion", async () => {
    await expect(
      runProviderFallback({
        models: ["primary:free", "fallback:free"],
        now: () => 0,
        runAttempt: () => {
          throw new Error("provider unavailable");
        },
        totalTimeoutMs: 1000,
      })
    ).rejects.toThrow("All AI providers failed");

    let now = 0;
    const attempts: string[] = [];
    await expect(
      runProviderFallback({
        minimumAttemptMs: 100,
        models: ["primary:free", "fallback:free"],
        now: () => now,
        runAttempt: ({ model }) => {
          attempts.push(model);
          now = 950;
          throw new DOMException("timed out", "TimeoutError");
        },
        totalTimeoutMs: 1000,
      })
    ).rejects.toThrow("AI route budget exhausted");
    expect(attempts).toEqual(["primary:free"]);
  });
});
