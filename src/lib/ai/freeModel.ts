import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { type ModelMessage, streamText } from "ai";

interface FreeModelRequest {
  instructions: string;
  maxOutputTokens: number;
  messages: ModelMessage[];
  model: string;
  signal: AbortSignal;
  temperature: number;
}

/** One request to one free model. Falling back and timing out belong to `providerStream.ts`. */
export function askFreeModel({
  instructions,
  maxOutputTokens,
  messages,
  model,
  signal,
  temperature,
}: FreeModelRequest) {
  const openrouter = createOpenRouter({ apiKey: process.env.OPENROUTER_API_KEY });
  return streamText({
    abortSignal: signal,
    maxOutputTokens,
    maxRetries: 0,
    messages,
    model: openrouter.chat(model, { extraBody: { provider: { require_parameters: true } } }),
    onError: () => undefined,
    providerOptions: {
      openrouter: { reasoning: { effort: "none", exclude: true }, usage: { include: true } },
    },
    system: instructions,
    temperature,
  });
}
