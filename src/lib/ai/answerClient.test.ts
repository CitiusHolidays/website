import { describe, expect, test } from "bun:test";
import type { JsonObject } from "@/lib/jsonValue";
import { streamAnswer } from "./answerClient";
import type { RevealScreen } from "./answerReveal";
import { PretendClock } from "./pretendClock";
import { AI_RUNTIME_POLICIES } from "./runtimePolicy";
import { type ClientAiMessage, clientAiText } from "./uiMessageStream";

/** A screen whose frames come as fast as they can, on a clock that moves 16 ms with each. */
function pretendScreen(changes: Partial<RevealScreen> = {}): RevealScreen {
  let time = 0;
  return {
    cancelFrame: (id) => clearTimeout(id),
    isHidden: () => false,
    now: () => time,
    requestFrame: (callback) =>
      Number(
        setTimeout(() => {
          time += 16;
          callback();
        }, 0)
      ),
    // Nothing in these answers has to be waited for, except where a test says so.
    wait: () => new Promise(() => undefined),
    wantsLessMotion: () => false,
    ...changes,
  };
}

type Step = "hang" | "lose" | JsonObject;
const words = (delta: string): Step => ({ delta, type: "text-delta" });
const finish: Step = { type: "finish" };

function reply(steps: readonly Step[], headers?: Record<string, string>) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const step of steps) {
        if (step === "lose") {
          setTimeout(() => controller.error(new TypeError("network error")), 5);
          return;
        }
        if (step === "hang") {
          return;
        }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(step)}\n\n`));
      }
      controller.close();
    },
  });
  return new Response(stream, { headers });
}

function run(respond: () => Response, options: Partial<Parameters<typeof streamAnswer>[0]> = {}) {
  const seen: ClientAiMessage[] = [];
  const controller = new AbortController();
  const signals: AbortSignal[] = [];
  const answer = streamAnswer({
    failureText: "It did not work.",
    id: "answer-1",
    onMessage: (message) => seen.push(message),
    request: (signal) => {
      signals.push(signal);
      return Promise.try(respond);
    },
    responseErrorText: ({ status }) => `Status ${status}.`,
    screen: pretendScreen(),
    signal: controller.signal,
    ...options,
  });
  return { answer, controller, seen, signals };
}

const LONG = "Ladakh is best from May to September, when the high passes are open and dry. ";

describe("An answer in the browser", () => {
  test("grows by whole words, keeps its id, and says complete only with the last one", async () => {
    const { answer, seen } = run(() => reply([words(LONG), words(LONG), finish]));
    const last = await answer;
    expect(clientAiText(last)).toBe(LONG + LONG);
    expect(last.terminalState).toBe("complete");
    const growing = seen.slice(0, -1);
    expect(growing.length).toBeGreaterThan(3);
    for (const message of growing) {
      expect(message.id).toBe("answer-1");
      expect(message.terminalState).toBe("generating");
      expect(`${LONG}${LONG} `).toStartWith(clientAiText(message));
    }
  });

  test("Stop ends it at once with the words on screen, and nothing comes after", async () => {
    const { answer, controller, seen } = run(() => reply([words(LONG), "hang"]));
    while (!seen.some(clientAiText)) {
      // biome-ignore lint/performance/noAwaitInLoops: Waits for the first words.
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    const latest = () => {
      const message = seen.at(-1);
      if (!message) {
        throw new Error("Nothing was drawn");
      }
      return message;
    };
    const shown = clientAiText(latest());
    controller.abort("user-cancelled");
    const count = seen.length;
    expect(seen.at(-1)).toMatchObject({ terminalState: "cancelled" });
    expect(clientAiText(latest())).toBe(shown);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toHaveLength(count);
    controller.abort();
    answer.catch(() => undefined);
  });

  test("cut off, it keeps its whole words and asks nobody again", async () => {
    const half = "Ladakh is best from May to Sep";
    for (const ending of ["lose", { type: "abort" }] as const) {
      const { answer, signals } = run(() => reply([words(half), ending]));
      // biome-ignore lint/performance/noAwaitInLoops: Each case has its own screen.
      expect(await answer).toEqual({
        id: "answer-1",
        parts: [{ id: "text", text: "Ladakh is best from May to", type: "text" }],
        role: "assistant",
        terminalState: "interrupted",
      });
      expect(signals).toHaveLength(1);
      // The server hears that nobody is listening any more.
      expect(signals[0]?.aborted).toBe(true);
    }
  });

  test("cut off before the first word, it says that it did not work", async () => {
    const lost = { parts: [{ text: "It did not work.", type: "error" }], terminalState: "failed" };
    expect(await run(() => reply(["lose"])).answer).toMatchObject(lost);
    const offline = () => {
      throw new TypeError("offline");
    };
    expect(await run(offline).answer).toMatchObject(lost);
  });

  test("a silent line counts as dead, but only after the server would have spoken", async () => {
    const { gapTimeoutMs, secondModelAfterMs, silenceTimeoutMs } = AI_RUNTIME_POLICIES.concierge;
    const cases = [
      { mostMs: 16_000, serverMs: gapTimeoutMs, state: "interrupted", steps: [words(LONG)] },
      {
        mostMs: 26_000,
        // The check may take 12 s, and the third model is asked after two waits.
        serverMs: 12_000 + 2 * secondModelAfterMs,
        state: "failed",
        steps: [],
      },
      {
        mostMs: 26_000,
        serverMs: secondModelAfterMs + silenceTimeoutMs,
        state: "failed",
        steps: [{ data: { text: "Taking longer" }, type: "data-status" }],
      },
    ];
    for (const { mostMs, serverMs, state, steps } of cases) {
      const clock = new PretendClock();
      let last: ClientAiMessage | undefined;
      run(() => reply([...steps, "hang"]), {
        screen: pretendScreen({ isHidden: () => true, wait: clock.wait }),
      }).answer.then((message) => {
        last = message;
      });
      // biome-ignore lint/performance/noAwaitInLoops: Each case has its own clock.
      await clock.advance(serverMs + 1000);
      expect(last).toBeUndefined();
      await clock.advance(mostMs - serverMs - 1000);
      expect(last).toMatchObject({ terminalState: state });
      expect(clock.waiting).toBe(0);
    }
  });

  test("shows a refusal with its reference, never the server's own words", async () => {
    const { answer } = run(
      () => new Response("provider secret", { headers: { "x-request-id": "req_1" }, status: 503 })
    );
    expect((await answer).parts).toEqual([
      { id: "error", text: "Status 503. Reference: req_1", type: "error" },
    ]);
    const unsafe = run(
      () => new Response(null, { headers: { "x-request-id": "<script>" }, status: 503 })
    );
    expect((await unsafe.answer).parts[0]?.text).toBe("Status 503.");
  });

  test("is drawn whole in a page nobody is looking at", async () => {
    const { answer, seen } = run(() => reply([words(LONG), finish]), {
      screen: pretendScreen({
        isHidden: () => true,
        requestFrame: () => {
          throw new Error("a hidden page gets no frames");
        },
      }),
    });
    expect(clientAiText(await answer)).toBe(LONG);
    expect(seen.length).toBeLessThan(5);
  });

  test("ends in a page that is hidden while its last words are drawn", async () => {
    const clock = new PretendClock();
    let last: ClientAiMessage | undefined;
    run(() => reply([words(LONG), finish]), {
      screen: pretendScreen({ requestFrame: () => 1, wait: clock.wait }),
    }).answer.then((message) => {
      last = message;
    });
    await clock.advance(2000);
    expect(last).toMatchObject({ parts: [{ text: LONG }], terminalState: "complete" });
  });

  test("comes by the sentence for a visitor who asked for less movement", async () => {
    const { answer, seen } = run(
      () => reply([words("Go in May. It is dry then. And wa"), words("rm."), finish]),
      { screen: pretendScreen({ wantsLessMotion: () => true }) }
    );
    await answer;
    for (const message of seen) {
      expect(clientAiText(message)).toEndWith(".");
    }
  });
});
