import { describe, expect, test } from "bun:test";
import { APICallError } from "ai";
import { ModelAvailability } from "./modelAvailability";
import { PretendClock } from "./pretendClock";
import {
  ALLOWANCE_USED_UP_REASON,
  createAiProviderResponse,
  createAiProviderUiStream,
  createSiteAnswerResponse,
  type ProviderStreamTelemetry,
} from "./providerStream";
import type { AiRuntimePolicy } from "./runtimePolicy";

const FIRST = "first:free";
const SECOND = "second:free";
const THIRD = "third:free";
const POLICY: AiRuntimePolicy = {
  gapTimeoutMs: 8000,
  maxOutputTokens: 100,
  models: [FIRST, SECOND, THIRD],
  secondModelAfterMs: 1800,
  silenceTimeoutMs: 12_000,
  totalTimeoutMs: 45_000,
};

interface Reply {
  after?: number;
  error?: unknown;
  hang?: boolean;
  /** The model that says it answered. */
  servedBy?: string;
  text?: readonly string[];
}

const finish = {
  finishReason: "stop",
  totalUsage: { inputTokens: 12, outputTokens: 7 },
  type: "finish",
};

function refusal(statusCode: number, message: string, responseHeaders?: Record<string, string>) {
  return new APICallError({
    message,
    requestBodyValues: {},
    responseBody: JSON.stringify({ error: { code: statusCode, message } }),
    responseHeaders,
    statusCode,
    url: "https://provider.invalid",
  });
}

function scenario(
  replies: Record<string, Reply>,
  {
    availability,
    maxRequests,
    policy = POLICY,
    hasLeft = false,
    telemetryFails = false,
  }: {
    availability?: ModelAvailability;
    maxRequests?: number;
    policy?: AiRuntimePolicy;
    hasLeft?: boolean;
    telemetryFails?: boolean;
  } = {}
) {
  const clock = new PretendClock();
  const visitor = new AbortController();
  if (hasLeft) {
    visitor.abort();
  }
  const asked: { at: number; model: string }[] = [];
  const stopped: string[] = [];
  const telemetry: ProviderStreamTelemetry[] = [];
  const chunks: any[] = [];
  const stream = createAiProviderUiStream({
    allowanceUsedUpAnswer: "Please call the team.",
    availability: availability ?? new ModelAvailability(clock.now),
    feature: "concierge",
    maxRequests,
    now: clock.now,
    onError: () => "Concierge unavailable.",
    onTelemetry: (event) => {
      telemetry.push(event);
      return telemetryFails ? Promise.reject(new Error("no storage")) : null;
    },
    policy,
    signal: visitor.signal,
    startModel: ({ model, signal }) => {
      asked.push({ at: clock.time, model });
      signal.addEventListener("abort", () => stopped.push(model));
      const reply = replies[model] ?? {};
      return {
        stream: new ReadableStream({
          async start(controller) {
            await clock.wait(reply.after ?? 0, signal);
            controller.enqueue({ type: "start" });
            for (const text of reply.text ?? []) {
              controller.enqueue({ text, type: "text-delta" });
            }
            if (reply.error) {
              controller.enqueue({ error: reply.error, type: "error" });
            }
            if (reply.servedBy) {
              controller.enqueue({ response: { modelId: reply.servedBy }, type: "finish-step" });
            }
            if (!reply.hang) {
              controller.enqueue(finish);
              controller.close();
            }
          },
        }),
      };
    },
    wait: clock.wait,
  });
  const done = (async () => {
    for await (const chunk of stream) {
      chunks.push(chunk);
    }
  })();
  const text = () =>
    chunks.flatMap((chunk) => (chunk.type === "text-delta" ? [chunk.delta] : [])).join("");
  return { asked, chunks, clock, done, stopped, telemetry, text, visitor };
}

const models = ({ asked }: { asked: { model: string }[] }) => asked.map(({ model }) => model);

describe("Asking the models", () => {
  test("one quick model costs one request and reports what it used", async () => {
    const run = scenario({ [FIRST]: { after: 500, text: ["Hello ", "there"] } });
    await run.clock.advance(500);
    await run.done;

    expect(models(run)).toEqual([FIRST]);
    expect(run.text()).toBe("Hello there");
    expect(run.chunks.at(-1)).toEqual({ finishReason: "stop", type: "finish" });
    expect(run.telemetry).toEqual([
      {
        fallback: false,
        feature: "concierge",
        finishReason: "stop",
        inputTokens: 12,
        latencyMs: 500,
        model: FIRST,
        outputTokens: 7,
        terminalState: "completed",
      },
    ]);
  });

  test("a model that is gone or busy is passed over at once, and not asked again soon", async () => {
    const clock = new PretendClock();
    const availability = new ModelAvailability(clock.now);
    const replies = {
      [FIRST]: { after: 120, error: refusal(404, "unavailable for free") },
      [SECOND]: { after: 120, error: refusal(429, "Provider returned error") },
      [THIRD]: { text: ["Answer"] },
    };
    const run = scenario(replies, { availability });
    await run.clock.advance(240);
    await run.done;
    expect(run.asked).toEqual([
      { at: 0, model: FIRST },
      { at: 120, model: SECOND },
      { at: 240, model: THIRD },
    ]);
    expect(run.text()).toBe("Answer");
    expect(run.telemetry.at(-1)).toMatchObject({ fallback: true, model: THIRD });
    expect(run.chunks.some(({ type }) => type === "error")).toBe(false);

    const next = scenario(replies, { availability });
    await next.clock.advance(0);
    await next.done;
    expect(models(next)).toEqual([THIRD]);

    clock.time = 61_000;
    expect(availability.ready([FIRST, SECOND, THIRD])).toEqual([SECOND, THIRD]);
    clock.time = 61 * 60_000;
    expect(availability.ready([FIRST, SECOND, THIRD])).toEqual([FIRST, SECOND, THIRD]);
  });

  test("a silent model gets company after 1.8 s, and only one answers", async () => {
    const run = scenario({
      [FIRST]: { after: 9000, text: ["Too late"] },
      [SECOND]: { after: 700, text: ["Here"] },
    });
    await run.clock.advance(1799);
    expect(models(run)).toEqual([FIRST]);
    await run.clock.advance(1);
    expect(models(run)).toEqual([FIRST, SECOND]);
    expect(run.chunks.at(-1)).toMatchObject({
      data: { text: "Taking a little longer than usual" },
      type: "data-status",
    });
    await run.clock.advance(700);
    await run.done;
    expect(run.text()).toBe("Here");
    expect(run.telemetry.at(-1)?.latencyMs).toBe(2500);
    expect(run.stopped).toContain(FIRST);
    expect(run.asked).toHaveLength(2);
  });

  test("a slow first model still wins when it speaks first, and the second is stopped", async () => {
    const run = scenario({
      [FIRST]: { after: 2000, text: ["Mine"] },
      [SECOND]: { after: 5000, text: ["Other"] },
    });
    await run.clock.advance(2000);
    await run.done;
    expect(run.text()).toBe("Mine");
    expect(run.stopped).toContain(SECOND);
    expect(run.telemetry.at(-1)).toMatchObject({ fallback: false, model: FIRST });
  });

  test("a silent model and then a dead one: the third is asked at once", async () => {
    const run = scenario({
      [FIRST]: { hang: true },
      [SECOND]: { after: 80, error: refusal(404, "unavailable for free") },
      [THIRD]: { after: 700, text: ["Here"] },
    });
    await run.clock.advance(2580);
    await run.done;
    expect(run.asked).toEqual([
      { at: 0, model: FIRST },
      { at: 1800, model: SECOND },
      { at: 1880, model: THIRD },
    ]);
    expect(run.text()).toBe("Here");
    expect(run.telemetry.at(-1)?.latencyMs).toBe(2580);
  });

  test("a dead model and then a silent one: the third is asked after the usual wait", async () => {
    const run = scenario({
      [FIRST]: { after: 1900, error: new Error("down") },
      [SECOND]: { hang: true },
      [THIRD]: { text: ["Here"] },
    });
    await run.clock.advance(3600);
    await run.done;
    expect(run.asked.map(({ at }) => at)).toEqual([0, 1800, 3600]);
    expect(run.text()).toBe("Here");
  });

  test("never asks more models than the request may, however they fail", async () => {
    const FOUR = { ...POLICY, models: [FIRST, SECOND, THIRD, "fourth:free"] };
    const replies: Reply[] = [
      { error: new Error("down") },
      { error: refusal(429, "Provider returned error") },
      { hang: true },
      { text: [" "] },
    ];
    for (const maxRequests of [undefined, 1, 2]) {
      for (const reply of replies) {
        const run = scenario(
          { [FIRST]: reply, "fourth:free": { text: ["No"] }, [SECOND]: reply, [THIRD]: reply },
          { maxRequests, policy: FOUR }
        );
        // biome-ignore lint/performance/noAwaitInLoops: Each case has its own clock.
        await run.clock.advance(45_000);
        await run.done;
        expect(run.asked).toHaveLength(maxRequests ?? 3);
        expect(run.chunks.at(-1)).toMatchObject({ type: "error" });
      }
    }
  });

  test("says how many were asked before the first word, so the browser can count", async () => {
    const run = scenario({
      [FIRST]: { error: new Error("down") },
      [SECOND]: { text: ["Here"] },
    });
    await run.clock.advance(0);
    await run.done;
    const counted = run.chunks.findIndex(({ type }) => type === "data-requests");
    expect(run.chunks[counted]).toMatchObject({ data: { count: 2 } });
    expect(counted).toBeLessThan(run.chunks.findIndex(({ type }) => type === "text-delta"));
  });

  test("a model that breaks in the middle leaves its words, and the rest is for another", async () => {
    const availability = new ModelAvailability(() => 0);
    const run = scenario(
      { [FIRST]: { error: new Error("broken"), text: ["Half"] } },
      { availability }
    );
    await run.clock.advance(0);
    await run.done;
    expect(run.text()).toBe("Half");
    expect(run.chunks.at(-1)).toEqual({ reason: "timeout", type: "abort" });
    expect(availability.ready(POLICY.models)).toEqual([SECOND, THIRD]);
  });

  test("telemetry names the model that really answered, and cannot break the answer", async () => {
    const run = scenario(
      { [FIRST]: { servedBy: "first-2026:free", text: ["Hello"] } },
      { telemetryFails: true }
    );
    await run.clock.advance(0);
    await run.done;
    expect(run.telemetry.at(-1)).toMatchObject({ fallback: false, model: "first-2026:free" });
    expect(run.text()).toBe("Hello");
    expect(run.chunks.at(-1)).toMatchObject({ type: "finish" });
  });

  test("a visitor who had already left costs no request", async () => {
    const run = scenario({ [FIRST]: { text: ["Hello"] } }, { hasLeft: true });
    await run.clock.advance(0);
    await run.done;
    expect(run.text()).toBe("");
    expect(run.telemetry).toEqual([expect.objectContaining({ terminalState: "interrupted" })]);
    expect(run.asked).toEqual([]);
  });

  test("a used-up account is not walked model by model, and the visitor is told how to go on", async () => {
    const clock = new PretendClock();
    const availability = new ModelAvailability(clock.now);
    const replies = {
      [FIRST]: {
        after: 100,
        error: refusal(429, "Rate limit exceeded: free-models-per-day", {
          "x-ratelimit-reset": String(5 * 60 * 60_000),
        }),
      },
    };
    const run = scenario(replies, { availability });
    await run.clock.advance(100);
    await run.done;
    expect(models(run)).toEqual([FIRST]);
    expect(run.text()).toBe("Please call the team.");
    expect(run.chunks.at(-1)).toMatchObject({ type: "finish" });
    expect(run.telemetry).toEqual([
      expect.objectContaining({
        finishReason: ALLOWANCE_USED_UP_REASON,
        terminalState: "failed",
      }),
    ]);

    const next = scenario(replies, { availability });
    await next.clock.advance(0);
    await next.done;
    expect(next.asked).toEqual([]);
    expect(next.text()).toBe("Please call the team.");

    // Asked about again within ten minutes, in case credits were added.
    clock.time = 11 * 60_000;
    expect(availability.ready([FIRST])).toEqual([FIRST]);
  });

  test("with every model down there is one calm error", async () => {
    const down = { error: new Error("unavailable") };
    const run = scenario({ [FIRST]: down, [SECOND]: down, [THIRD]: { text: ["  "] } });
    await run.clock.advance(0);
    await run.done;
    expect(models(run)).toEqual([FIRST, SECOND, THIRD]);
    expect(run.chunks.filter(({ type }) => type === "error")).toEqual([
      { errorText: "Concierge unavailable.", type: "error" },
    ]);
    expect(run.telemetry.at(-1)).toMatchObject({ terminalState: "failed" });
  });

  test("a model that stops half way keeps its words and no other takes over", async () => {
    const availability = new ModelAvailability(() => 0);
    const run = scenario({ [FIRST]: { hang: true, text: ["Partial answer"] } }, { availability });
    await run.clock.advance(8000);
    await run.done;
    // The browser asks for the rest, and must not get the same stuck model.
    expect(availability.ready(POLICY.models)).toEqual([SECOND, THIRD]);
    expect(run.text()).toBe("Partial answer");
    expect(run.chunks.at(-1)).toEqual({ reason: "timeout", type: "abort" });
    expect(models(run)).toEqual([FIRST]);
    expect(run.stopped).toEqual([FIRST]);
    expect(run.telemetry.at(-1)).toMatchObject({ terminalState: "interrupted" });
  });

  test("a visitor who leaves stops the model, before the first word and after it", async () => {
    for (const reply of [{ after: 5000 }, { hang: true, text: ["Partial"] }]) {
      const run = scenario({ [FIRST]: reply });
      // biome-ignore lint/performance/noAwaitInLoops: Each case has its own clock.
      await run.clock.advance(1000);
      run.visitor.abort("gone");
      await run.clock.advance(0);
      await run.done;
      expect(run.stopped).toEqual([FIRST]);
      expect(models(run)).toEqual([FIRST]);
      expect(run.telemetry).toEqual([expect.objectContaining({ terminalState: "interrupted" })]);
    }
  });

  test("the whole answer has a deadline", async () => {
    const run = scenario(
      { [FIRST]: { hang: true } },
      { policy: { ...POLICY, models: [FIRST], silenceTimeoutMs: 90_000 } }
    );
    await run.clock.advance(45_000);
    await run.done;
    expect(run.chunks.at(-1)).toEqual({ reason: "timeout", type: "abort" });
    expect(run.stopped).toEqual([FIRST]);
  });
});

describe("What is sent to the browser", () => {
  test("is an event stream nothing on the way may hold back or repack", async () => {
    const response = createAiProviderResponse({
      allowanceUsedUpAnswer: "",
      feature: "journeyPlanner",
      policy: POLICY,
      startModel: () => ({
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ text: "Safe markdown", type: "text-delta" });
            controller.close();
          },
        }),
      }),
    });
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(response.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect(await response.text()).toContain("Safe markdown");
  });

  test("is the same for an answer the site gives itself", async () => {
    const body = await createSiteAnswerResponse("Call Mumbai.").text();
    expect(body).toContain('"delta":"Call Mumbai."');
    expect(body).toContain('"type":"finish"');
  });
});
