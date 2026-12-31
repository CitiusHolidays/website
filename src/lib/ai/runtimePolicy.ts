export const AI_ROUTE_BUDGET_MS = 60_000;

/** The first is the owner's choice. The others stand in for it, quickest first. */
export const AI_MODELS = [
  "nvidia/nemotron-3.5-super-vl:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
] as const;

export type AiFeature = "concierge" | "journeyPlanner";

/** Every server-side timing rule for an AI answer. The browser's are in `answerPace.ts`. */
export interface AiRuntimePolicy {
  /** A model that has started and then says nothing for this long has stopped. */
  gapTimeoutMs: number;
  maxOutputTokens: number;
  models: readonly string[];
  /** A model still silent after this gets company: the next one is asked as well. */
  secondModelAfterMs: number;
  /** A model with no word by now is given up on. */
  silenceTimeoutMs: number;
  totalTimeoutMs: number;
}

const COMMON_POLICY = {
  gapTimeoutMs: 8000,
  models: AI_MODELS,
  secondModelAfterMs: 1800,
  silenceTimeoutMs: 12_000,
  totalTimeoutMs: 45_000,
} as const;

export const AI_RUNTIME_POLICIES = {
  concierge: { ...COMMON_POLICY, maxOutputTokens: 800 },
  journeyPlanner: { ...COMMON_POLICY, maxOutputTokens: 900 },
} as const satisfies Record<AiFeature, AiRuntimePolicy>;

export function assertRuntimePolicy(policy: AiRuntimePolicy): void {
  if (policy.models.length < 2) {
    throw new Error("AI runtime policy requires a task-compatible fallback");
  }
  if (!policy.models.every((model) => model.endsWith(":free"))) {
    throw new Error("Paid AI inference requires an explicit reviewed policy change");
  }
  if (new Set(policy.models).size !== policy.models.length) {
    throw new Error("AI runtime policy contains duplicate models");
  }
  if (policy.totalTimeoutMs >= AI_ROUTE_BUDGET_MS) {
    throw new Error("AI runtime policy exceeds the route execution budget");
  }
  if (policy.secondModelAfterMs >= policy.silenceTimeoutMs) {
    throw new Error("AI runtime policy never asks a second model early");
  }
}

for (const policy of Object.values(AI_RUNTIME_POLICIES)) {
  assertRuntimePolicy(policy);
}
