import { describe, expect, test } from "bun:test";
import { AI_MODELS, AI_RUNTIME_POLICIES, assertRuntimePolicy } from "./runtimePolicy";

describe("AI runtime policy", () => {
  const policy = AI_RUNTIME_POLICIES.concierge;

  test("asks free models only, the owner's choice first, for both features", () => {
    expect(AI_MODELS[0]).toBe("nvidia/nemotron-3.5-super-vl:free");
    expect(AI_RUNTIME_POLICIES.concierge.models).toBe(AI_MODELS);
    expect(AI_RUNTIME_POLICIES.journeyPlanner.models).toBe(AI_MODELS);
    expect(AI_MODELS.every((model) => model.endsWith(":free"))).toBe(true);
  });

  test("gives a model that pauses more time where the answer cannot go on after a loss", () => {
    expect(AI_RUNTIME_POLICIES.concierge.gapTimeoutMs).toBe(4000);
    expect(AI_RUNTIME_POLICIES.journeyPlanner.gapTimeoutMs).toBe(12_000);
  });

  test.each([
    ["Paid AI", { models: ["a:free", "b"] }],
    ["duplicate", { models: ["a:free", "a:free"] }],
    ["fallback", { models: ["a:free"] }],
    ["budget", { totalTimeoutMs: 45_001 }],
    ["second model early", { secondModelAfterMs: 12_000 }],
  ])("refuses a policy with a wrong %s rule", (message, change) => {
    expect(() => assertRuntimePolicy({ ...policy, ...change })).toThrow(message);
  });
});
