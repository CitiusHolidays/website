import { formatCliHelp, parseCliArguments } from "../config/commands/cli";
import { systemPrompt } from "../src/lib/ai/citiusTravelAssistant";
import { AI_MODELS, AI_RUNTIME_POLICIES } from "../src/lib/ai/runtimePolicy";
import {
  buildDefaultPlannerUserMessage,
  buildSacredBharatPlannerContext,
  sacredBharatJourneyPlannerSystemPrompt,
} from "../src/lib/ai/sacredBharatJourneyPlanner";
import { isJsonObject, type JsonObject, type JsonValue } from "../src/lib/jsonValue";
import { isRuntimeNumber, isRuntimeString } from "../src/lib/runtimeValues";

export const AI_BENCHMARK_VERSION = "2026-12-31";
export const AI_BENCHMARK_CONTRACT_VERSION = 3;

const COST_AND_PRIVACY_DECISION =
  "Only OpenRouter free model identifiers are enabled; no paid inference or application-side prompt retention was introduced. Free endpoints use the workspace OpenRouter account data policy, so both public UIs tell users not to submit sensitive personal, passport, or payment data.";

const AI_BENCHMARK_CLI = {
  command: "bun run ai:benchmark --",
  description:
    "Run the live OpenRouter benchmark. This contacts an external provider and requires OPENROUTER_API_KEY.",
  options: [
    { name: "all-models", type: "boolean" },
    { name: "compact", type: "boolean" },
    { choices: ["concierge", "journeyPlanner"], name: "feature", type: "string" },
  ],
} as const;

interface BenchmarkSample {
  expectedHeadings?: string[];
  expectedWords?: string[];
  feature: "concierge" | "journeyPlanner";
  name: string;
  prompt: string;
  system: string;
}

const kashiContext = buildSacredBharatPlannerContext({
  focusTempleId: "kashi-vishwanath",
  visitedTempleIds: ["kedarnath", "somnath"],
});
const southernTrailContext = buildSacredBharatPlannerContext({
  trailSlug: "divine-south-trail",
  visitedTempleIds: ["tirupati"],
});

export const AI_BENCHMARK_PROMPTS: BenchmarkSample[] = [
  {
    expectedWords: ["Citius"],
    feature: "concierge",
    name: "mice-destination",
    prompt: "Shortlist two premium destinations near India for an 80-person Q4 leadership retreat.",
    system: systemPrompt,
  },
  {
    expectedWords: ["Citius"],
    feature: "concierge",
    name: "domestic-offsite",
    prompt: "What should Citius handle for a 120-person three-night corporate offsite in Goa?",
    system: systemPrompt,
  },
  {
    expectedHeadings: [
      "## Recommended journey",
      "## Best season & duration",
      "## Suggested itinerary (day-by-day)",
      "## Passport points",
    ],
    feature: "journeyPlanner",
    name: "kashi-itinerary",
    prompt: buildDefaultPlannerUserMessage(kashiContext),
    system: sacredBharatJourneyPlannerSystemPrompt(kashiContext),
  },
  {
    expectedHeadings: [
      "## Recommended journey",
      "## Best season & duration",
      "## Suggested itinerary (day-by-day)",
      "## Passport points",
    ],
    feature: "journeyPlanner",
    name: "southern-trail-itinerary",
    prompt: buildDefaultPlannerUserMessage(southernTrailContext),
    system: sacredBharatJourneyPlannerSystemPrompt(southernTrailContext),
  },
];

function record(value: JsonValue): JsonObject | null {
  return isJsonObject(value) ? value : null;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The benchmark keeps one streaming probe self-contained so timing and quality state share one clock.
async function probeModel(
  openRouterApiKey: string,
  model: string,
  sample: BenchmarkSample,
  timeoutMs: number
) {
  const startedAt = performance.now();
  let firstPartAt: number | undefined;
  let content = "";
  let finishReason: string | undefined;
  let outputTokens: number | undefined;
  let status = 0;
  let error: string | undefined;

  try {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      body: JSON.stringify({
        max_tokens: 900,
        messages: [
          { content: sample.system, role: "system" },
          { content: sample.prompt, role: "user" },
        ],
        model,
        provider: { require_parameters: true },
        reasoning: { effort: "none", exclude: true },
        stream: true,
        stream_options: { include_usage: true },
        temperature: 0.2,
      }),
      headers: {
        Authorization: `Bearer ${openRouterApiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://citiusholidays.com",
        "X-Title": "Citius AI Runtime Benchmark",
      },
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const { status: responseStatus } = response;
    status = responseStatus;
    if (!(response.ok && response.body)) {
      throw new Error((await response.text()).slice(0, 300));
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      // biome-ignore lint/performance/noAwaitInLoops: A ReadableStream must be consumed in sequence.
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!(line.startsWith("data: ") && line !== "data: [DONE]")) {
          continue;
        }
        const payload = record(JSON.parse(line.slice(6)));
        const choices = Array.isArray(payload?.choices) ? payload.choices : [];
        const choice = record(choices[0]);
        const delta = record(choice?.delta);
        const nextText = isRuntimeString(delta?.content) ? delta.content : "";
        if (nextText && firstPartAt === undefined) {
          firstPartAt = performance.now();
        }
        content += nextText;
        if (isRuntimeString(choice?.finish_reason)) {
          finishReason = choice.finish_reason;
        }
        const usage = record(payload?.usage);
        if (isRuntimeNumber(usage?.completion_tokens)) {
          outputTokens = usage.completion_tokens;
        }
      }
    }
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }

  const endedAt = performance.now();
  const totalDurationMs = Math.round(endedAt - startedAt);
  const generationDurationMs = firstPartAt === undefined ? undefined : endedAt - firstPartAt;
  const headingsPresent = sample.expectedHeadings?.every((heading) => content.includes(heading));
  const wordsPresent = sample.expectedWords?.every((words) => content.includes(words));

  return {
    answerQualityPassed:
      error === undefined &&
      (headingsPresent ?? true) &&
      (wordsPresent ?? true) &&
      content.trim().length > 0,
    case: sample.name,
    error,
    feature: sample.feature,
    finishReason,
    headingsPresent,
    model,
    outputChars: content.length,
    outputCharsPerSecond:
      generationDurationMs && generationDurationMs > 0
        ? Math.round((content.length / generationDurationMs) * 1000)
        : undefined,
    outputTokens,
    status,
    timeToFirstPartMs: firstPartAt === undefined ? undefined : Math.round(firstPartAt - startedAt),
    totalDurationMs,
    wordsPresent,
  };
}

export function selectBenchmarkPrompts(feature?: string) {
  if (feature === undefined) {
    return AI_BENCHMARK_PROMPTS;
  }
  if (feature !== "concierge" && feature !== "journeyPlanner") {
    throw new Error(
      `Invalid benchmark feature filter: ${feature}. Use concierge or journeyPlanner.`
    );
  }
  const selected = AI_BENCHMARK_PROMPTS.filter((sample) => sample.feature === feature);
  if (selected.length === 0) {
    throw new Error(`Benchmark feature has no configured cases: ${feature}`);
  }
  return selected;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Benchmark execution keeps the production fallback order and compact report assembly in one auditable entrypoint.
export async function runBenchmark({
  allModels = false,
  feature,
  openRouterApiKey = process.env.OPENROUTER_API_KEY,
}: {
  allModels?: boolean;
  feature?: string;
  openRouterApiKey?: string;
} = {}) {
  const selectedPrompts = selectBenchmarkPrompts(feature);
  if (!openRouterApiKey) {
    throw new Error("OPENROUTER_API_KEY is required to run the AI benchmark");
  }

  const results: Awaited<ReturnType<typeof probeModel>>[] = [];
  if (allModels) {
    for (const model of AI_MODELS) {
      for (const sample of selectedPrompts) {
        // biome-ignore lint/performance/noAwaitInLoops: Live provider probes are intentionally serialized to avoid rate-limit distortion.
        results.push(await probeModel(openRouterApiKey, model, sample, 18_000));
      }
    }
  } else {
    for (const sample of selectedPrompts) {
      const policy = AI_RUNTIME_POLICIES[sample.feature];
      for (const model of policy.models) {
        // biome-ignore lint/performance/noAwaitInLoops: Fallback order must be measured sequentially exactly as production executes it.
        const result = await probeModel(openRouterApiKey, model, sample, policy.silenceTimeoutMs);
        results.push(result);
        process.stderr.write(
          `${sample.name}: ${model} ${result.answerQualityPassed ? "passed" : "failed"}\n`
        );
        if (result.answerQualityPassed) {
          break;
        }
      }
    }
  }

  const fallbackSelections = selectedPrompts.map((sample) => {
    const policy = AI_RUNTIME_POLICIES[sample.feature];
    const attempts = policy.models.map((model) =>
      results.find((result) => result.model === model && result.case === sample.name)
    );
    const selectedIndex = attempts.findIndex((attempt) => attempt?.answerQualityPassed);
    return {
      attempts: attempts
        .slice(0, selectedIndex < 0 ? attempts.length : selectedIndex + 1)
        .map((attempt) => ({
          error: attempt?.error,
          model: attempt?.model,
          passed: attempt?.answerQualityPassed ?? false,
          status: attempt?.status,
        })),
      case: sample.name,
      fallback: selectedIndex > 0,
      selectedModel: selectedIndex < 0 ? undefined : attempts[selectedIndex]?.model,
    };
  });

  return {
    benchmarkContractVersion: AI_BENCHMARK_CONTRACT_VERSION,
    benchmarkVersion: AI_BENCHMARK_VERSION,
    costAndPrivacyDecision: COST_AND_PRIVACY_DECISION,
    fallbackSelections,
    measuredAt: new Date().toISOString(),
    results,
  };
}

if (import.meta.main) {
  try {
    const parsed = parseCliArguments(process.argv.slice(2), AI_BENCHMARK_CLI);
    if (parsed.help) {
      console.log(formatCliHelp(AI_BENCHMARK_CLI));
    } else {
      const feature = isRuntimeString(parsed.values.feature) ? parsed.values.feature : undefined;
      runBenchmark({
        allModels: parsed.values["all-models"] === true,
        feature,
      })
        .then((report) => {
          const output = parsed.values.compact
            ? {
                ...report,
                results: report.results.map((result) => ({
                  ...result,
                  error: result.error?.slice(0, 160),
                })),
              }
            : report;
          process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
        })
        .catch((error) => {
          console.error(error instanceof Error ? error.message : String(error));
          process.exitCode = 1;
        });
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "AI benchmark failed");
    process.exitCode = 1;
  }
}
