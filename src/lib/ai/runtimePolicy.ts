const AI_ROUTE_BUDGET_MS = 60_000;
/** For the checks before the model and the telemetry after it. */
const AI_ROUTE_HEADROOM_MS = 15_000;

/**
 * The first is the owner's choice. The others stand in for it. All of them answered on 2026-12-31
 * with these instructions and kept to the limits; the first words came after 0.2 s, 0.3 s and 0.5 s,
 * and the last one pauses for over a second. All are NVIDIA's, because the privacy policy names the
 * companies that receive what visitors type. `bun run ai:models-check` says when one is no longer
 * free.
 */
export const AI_MODELS = [
  "nvidia/nemotron-3.5-super-vl:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  "nvidia/nemotron-3.5-lightning:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
] as const;

export type AiFeature = "concierge" | "journeyPlanner";

/** Every server-side timing rule for an AI answer. The browser's are in `answerPace.ts`. */
export interface AiRuntimePolicy {
  /**
   * A model that has started and then says nothing for this long has stopped. No other takes over, so
   * it gets time to start talking again.
   */
  gapTimeoutMs: number;
  /**
   * How many models one question may ask, whatever happens. The account has few free requests a day.
   * It is a rule of the server; nothing in a request can change it.
   */
  maxModelRequests: number;
  maxOutputTokens: number;
  models: readonly string[];
  /** A model still silent after this gets company: the next one is asked as well, and so on. */
  secondModelAfterMs: number;
  /** A model with no word by now is given up on. */
  silenceTimeoutMs: number;
  totalTimeoutMs: number;
}

const COMMON_POLICY = {
  gapTimeoutMs: 12_000,
  maxModelRequests: 3,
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
  if (policy.totalTimeoutMs + AI_ROUTE_HEADROOM_MS > AI_ROUTE_BUDGET_MS) {
    throw new Error("AI runtime policy exceeds the route execution budget");
  }
  if (policy.secondModelAfterMs >= policy.silenceTimeoutMs) {
    throw new Error("AI runtime policy never asks a second model early");
  }
}

for (const policy of Object.values(AI_RUNTIME_POLICIES)) {
  assertRuntimePolicy(policy);
}
