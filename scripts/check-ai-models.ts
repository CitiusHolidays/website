import { AI_MODELS } from "../src/lib/ai/runtimePolicy";

/**
 * Says which of our free models OpenRouter still offers. It reads the public catalogue, so it needs
 * no key and uses none of the account's daily free requests. A free model can disappear any day.
 */
const CATALOGUE_URL = "https://openrouter.ai/api/v1/models";

interface Catalogue {
  data: readonly { id: string }[];
}

export function missingModels(models: readonly string[], { data }: Catalogue): string[] {
  const offered = new Set(data.map(({ id }) => id));
  return models.filter((model) => !offered.has(model));
}

if (import.meta.main) {
  const response = await fetch(CATALOGUE_URL, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) {
    throw new Error(`OpenRouter's catalogue answered ${response.status}`);
  }
  const missing = missingModels(AI_MODELS, await response.json());
  for (const model of AI_MODELS) {
    console.log(`${missing.includes(model) ? "GONE   " : "offered"} ${model}`);
  }
  if (missing.length > 0) {
    console.error("Replace the models marked GONE in src/lib/ai/runtimePolicy.ts.");
    process.exitCode = 1;
  }
}
