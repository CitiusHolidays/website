import {
  createUIMessageStream,
  createUIMessageStreamResponse,
  type UIMessage,
  type UIMessageStreamWriter,
} from "ai";
import type { JsonValue } from "@/lib/jsonValue";
import { isJsonObject } from "@/lib/jsonValue";
import { isRuntimeNumber, isRuntimeString } from "../runtimeValues";
import {
  AllowanceUsedUpError,
  asAllowanceUsedUp,
  ModelAvailability,
  ModelSilentError,
} from "./modelAvailability";
import type { AiFeature, AiRuntimePolicy } from "./runtimePolicy";

/** The parts of an AI SDK `fullStream` that matter here. Anything else is passed over. */
interface ModelPart {
  error?: unknown;
  finishReason?: unknown;
  response?: unknown;
  text?: unknown;
  totalUsage?: unknown;
  type: string;
}

interface ModelRequest {
  model: string;
  signal: AbortSignal;
}

export interface ProviderStreamTelemetry {
  fallback: boolean;
  feature: AiFeature;
  finishReason?: string;
  inputTokens?: number;
  latencyMs: number;
  model: string;
  outputTokens?: number;
  terminalState: "completed" | "failed" | "interrupted";
}

/** Resolves after `ms`, or never once `signal` aborts. Tests hand in a pretend one. */
export type Wait = (ms: number, signal: AbortSignal) => Promise<void>;

interface ProviderStreamOptions {
  /** Said as the answer when the account has no free requests left. */
  allowanceUsedUpAnswer: string;
  availability?: ModelAvailability;
  feature: AiFeature;
  now?: () => number;
  onError?: (cause: unknown) => string;
  onTelemetry?: (event: ProviderStreamTelemetry) => JsonValue | Promise<JsonValue>;
  policy: AiRuntimePolicy;
  signal?: AbortSignal;
  startModel: (request: ModelRequest) => { stream: ReadableStream<ModelPart> };
  wait?: Wait;
}

/** The finish reason staff see in telemetry when the account's free requests ran out. */
export const ALLOWANCE_USED_UP_REASON = "free-allowance-used-up";
const SLOW_START_STATUS = "Taking a little longer than usual";
const DEFAULT_STREAM_ERROR = "The AI service could not complete that response. Please try again.";
const TEXT_ID = "answer";
const sharedAvailability = new ModelAvailability();

const waitOnTheClock: Wait = (ms, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  });

/** One model being asked. It reads ahead only as far as the first word. */
class ModelAttempt {
  finishReason?: string;
  inputTokens?: number;
  readonly model: string;
  outputTokens?: number;
  servedBy: string;
  private readonly controller = new AbortController();
  private readonly reader: ReadableStreamDefaultReader<ModelPart>;
  private readonly wait: Wait;

  constructor(
    model: string,
    startModel: ProviderStreamOptions["startModel"],
    wait: Wait,
    signal: AbortSignal
  ) {
    this.model = model;
    this.servedBy = model;
    this.wait = wait;
    const stop = () => this.stop();
    signal.addEventListener("abort", stop, { once: true });
    this.controller.signal.addEventListener("abort", () =>
      signal.removeEventListener("abort", stop)
    );
    this.reader = startModel({ model, signal: this.controller.signal }).stream.getReader();
  }

  /** Ends the request to the model, so nothing more is generated or counted. */
  stop(): void {
    this.controller.abort();
    this.reader.cancel().catch(() => undefined);
  }

  /** The next words, or null once the model is done. */
  async next(timeoutMs: number): Promise<string | null> {
    const timer = new AbortController();
    const silence = this.wait(timeoutMs, timer.signal).then(() => {
      throw new ModelSilentError();
    });
    try {
      return await Promise.race([this.readText(), silence]);
    } finally {
      timer.abort();
    }
  }

  private async readText(): Promise<string | null> {
    const { done, value: part } = await this.reader.read();
    // A stopped request also ends the stream, which must not pass for a finished answer.
    this.controller.signal.throwIfAborted();
    if (done) {
      return null;
    }
    if (part.type === "text-delta" && isRuntimeString(part.text) && part.text) {
      return part.text;
    }
    if (part.type === "error") {
      throw part.error;
    }
    if (part.type === "abort") {
      throw new DOMException("The model stopped early", "AbortError");
    }
    this.takeDetails(part);
    return this.readText();
  }

  private takeDetails({ finishReason, response, totalUsage, type }: ModelPart): void {
    if (type === "finish-step" && isJsonObject(response) && isRuntimeString(response.modelId)) {
      this.servedBy = response.modelId || this.model;
    }
    if (type === "finish") {
      this.finishReason = isRuntimeString(finishReason) ? finishReason : undefined;
      if (isJsonObject(totalUsage)) {
        const { inputTokens, outputTokens } = totalUsage;
        this.inputTokens = isRuntimeNumber(inputTokens) ? inputTokens : undefined;
        this.outputTokens = isRuntimeNumber(outputTokens) ? outputTokens : undefined;
      }
    }
  }
}

interface StartedAnswer {
  attempt: ModelAttempt;
  opening: string;
}

type RaceEvent =
  | { attempt: ModelAttempt; kind: "started"; opening: string }
  | { attempt: ModelAttempt; cause: unknown; kind: "failed" }
  | { kind: "slow" };

interface RaceOptions {
  availability: ModelAvailability;
  now: () => number;
  onSlow: () => void;
  policy: AiRuntimePolicy;
  signal: AbortSignal;
  startModel: ProviderStreamOptions["startModel"];
  wait: Wait;
}

/** Reads up to the first real word. White space alone is not a start. */
async function openAttempt(attempt: ModelAttempt, timeoutMs: number): Promise<RaceEvent> {
  try {
    let opening = "";
    while (!opening.trim()) {
      // biome-ignore lint/performance/noAwaitInLoops: One stream is read in order.
      const text = await attempt.next(timeoutMs);
      if (text === null) {
        throw new Error("AI provider returned no usable output");
      }
      opening += text;
    }
    return { attempt, kind: "started", opening };
  } catch (cause) {
    return { attempt, cause, kind: "failed" };
  }
}

/** Whoever was asked earlier and is still silent rests, so the next visitor does not wait too. */
function restTheSilent(
  asked: Iterable<ModelAttempt>,
  winner: ModelAttempt,
  availability: ModelAvailability
): void {
  for (const attempt of asked) {
    if (attempt === winner) {
      return;
    }
    availability.learnFrom(attempt.model, new ModelSilentError());
  }
}

/**
 * Asks the first model, and the next one as well only when the first stays silent. A refusal moves
 * straight on. Whoever speaks first gives the whole answer, and the other is stopped.
 */
async function firstToAnswer(options: RaceOptions): Promise<StartedAnswer> {
  const { availability, now, onSlow, policy, signal, startModel, wait } = options;
  const queue = [...availability.ready(policy.models)];
  const running = new Map<ModelAttempt, Promise<RaceEvent>>();
  let slow = new AbortController();
  let slowAlarm: Promise<RaceEvent> | undefined;

  const askNext = () => {
    const model = queue.shift();
    slow.abort();
    slowAlarm = undefined;
    if (model === undefined) {
      return;
    }
    const attempt = new ModelAttempt(model, startModel, wait, signal);
    running.set(attempt, openAttempt(attempt, policy.silenceTimeoutMs));
    if (queue.length > 0 && running.size < 2) {
      slow = new AbortController();
      slowAlarm = wait(policy.secondModelAfterMs, slow.signal).then(() => ({ kind: "slow" }));
    }
  };

  askNext();
  try {
    while (running.size > 0) {
      const events = slowAlarm ? [...running.values(), slowAlarm] : [...running.values()];
      // biome-ignore lint/performance/noAwaitInLoops: Each event decides whether another model is asked.
      const event = await Promise.race(events);
      if (event.kind === "started") {
        restTheSilent(running.keys(), event.attempt, availability);
        running.delete(event.attempt);
        return event;
      }
      if (event.kind === "slow") {
        onSlow();
        askNext();
        continue;
      }
      running.delete(event.attempt);
      event.attempt.stop();
      if (signal.aborted) {
        throw event.cause;
      }
      const cause = asAllowanceUsedUp(event.cause, now()) ?? event.cause;
      availability.learnFrom(event.attempt.model, cause);
      if (cause instanceof AllowanceUsedUpError) {
        throw cause;
      }
      if (running.size === 0) {
        askNext();
      }
      if (running.size === 0) {
        throw cause;
      }
    }
    throw new Error("No AI model was asked");
  } finally {
    slow.abort();
    for (const attempt of running.keys()) {
      attempt.stop();
    }
  }
}

type Writer = UIMessageStreamWriter<UIMessage>;

function writeWholeAnswer(writer: Writer, text: string): void {
  writer.write({ id: TEXT_ID, type: "text-start" });
  writer.write({ delta: text, id: TEXT_ID, type: "text-delta" });
  writer.write({ id: TEXT_ID, type: "text-end" });
  writer.write({ finishReason: "stop", type: "finish" });
}

async function passOn(
  writer: Writer,
  { attempt, opening }: StartedAnswer,
  gapTimeoutMs: number
): Promise<void> {
  writer.write({ id: TEXT_ID, type: "text-start" });
  let text: string | null = opening;
  while (text !== null) {
    writer.write({ delta: text, id: TEXT_ID, type: "text-delta" });
    // biome-ignore lint/performance/noAwaitInLoops: One stream is read in order.
    text = await attempt.next(gapTimeoutMs);
  }
  writer.write({ id: TEXT_ID, type: "text-end" });
  writer.write({ finishReason: "stop", type: "finish" });
}

type Outcome = Pick<
  ProviderStreamTelemetry,
  "finishReason" | "inputTokens" | "model" | "outputTokens" | "terminalState"
>;

export function createAiProviderUiStream(options: ProviderStreamOptions) {
  const {
    allowanceUsedUpAnswer,
    availability = sharedAvailability,
    feature,
    now = Date.now,
    onError = () => DEFAULT_STREAM_ERROR,
    onTelemetry,
    policy,
    signal,
    startModel,
    wait = waitOnTheClock,
  } = options;

  return createUIMessageStream({
    execute: async ({ writer }) => {
      const startedAt = now();
      const [firstModel = "unconfigured"] = policy.models;
      const route = new AbortController();
      const leave = () => route.abort(signal?.reason);
      if (signal?.aborted) {
        leave();
      }
      signal?.addEventListener("abort", leave, { once: true });
      let answer: StartedAnswer | undefined;

      const run = async (): Promise<Outcome> => {
        answer = await firstToAnswer({
          availability,
          now,
          onSlow: () =>
            writer.write({
              data: { text: SLOW_START_STATUS },
              transient: true,
              type: "data-status",
            }),
          policy,
          signal: route.signal,
          startModel,
          wait,
        });
        await passOn(writer, answer, policy.gapTimeoutMs);
        const { finishReason, inputTokens, outputTokens, servedBy } = answer.attempt;
        return {
          finishReason,
          inputTokens,
          model: servedBy,
          outputTokens,
          terminalState: "completed",
        };
      };

      const explain = (cause: unknown): Outcome => {
        const model = answer?.attempt.servedBy ?? firstModel;
        if (signal?.aborted) {
          writer.write({ reason: "cancelled", type: "abort" });
          return { model, terminalState: "interrupted" };
        }
        if (cause instanceof AllowanceUsedUpError) {
          writeWholeAnswer(writer, allowanceUsedUpAnswer);
          return { finishReason: ALLOWANCE_USED_UP_REASON, model, terminalState: "failed" };
        }
        if (route.signal.aborted || (answer && cause instanceof ModelSilentError)) {
          // The browser asks for the rest, which should come from a model that is still talking.
          if (answer) {
            availability.learnFrom(answer.attempt.model, cause);
          }
          writer.write({ reason: "timeout", type: "abort" });
          return { model, terminalState: "interrupted" };
        }
        writer.write({ errorText: onError(cause), type: "error" });
        return { model, terminalState: "failed" };
      };

      const deadline = new AbortController();
      const outOfTime = wait(policy.totalTimeoutMs, deadline.signal).then(() => {
        route.abort();
        throw new ModelSilentError();
      });
      let outcome: Outcome;
      try {
        outcome = await Promise.race([run(), outOfTime]);
      } catch (cause) {
        outcome = explain(cause);
      } finally {
        deadline.abort();
        signal?.removeEventListener("abort", leave);
        answer?.attempt.stop();
      }
      try {
        await onTelemetry?.({
          ...outcome,
          fallback: answer !== undefined && answer.attempt.model !== firstModel,
          feature,
          latencyMs: now() - startedAt,
        });
      } catch {
        // Operational telemetry must never break or replace a user response.
      }
    },
    onError,
  });
}

/** Words must reach the browser as they are written, so nothing on the way may hold or repack them. */
const STREAM_HEADERS = { "Cache-Control": "no-cache, no-transform" };

export function createAiProviderResponse(options: ProviderStreamOptions): Response {
  return createUIMessageStreamResponse({
    headers: STREAM_HEADERS,
    stream: createAiProviderUiStream(options),
  });
}

/** An answer the site gives itself, sent the way a model's answer is. */
export function createSiteAnswerResponse(text: string): Response {
  return createUIMessageStreamResponse({
    headers: STREAM_HEADERS,
    stream: createUIMessageStream({ execute: ({ writer }) => writeWholeAnswer(writer, text) }),
  });
}
