import { describe, expect, test } from "bun:test";
import type { JsonObject } from "@/lib/jsonValue";
import { streamAnswer } from "./answerClient";
import type { RevealScreen } from "./answerReveal";
import { PretendClock } from "./pretendClock";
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
const asked = (count: number): Step => ({ data: { count }, type: "data-requests" });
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

function run(
  replies: readonly (() => Response)[],
  options: Partial<Parameters<typeof streamAnswer>[0]> = {}
) {
  const seen: ClientAiMessage[] = [];
  const questions: { requestsLeft: number; soFar: string }[] = [];
  const controller = new AbortController();
  const answer = streamAnswer({
    canContinue: true,
    failureText: "It did not work.",
    id: "answer-1",
    knock: () => Promise.resolve(true),
    onMessage: (message) => seen.push(message),
    request: ({ requestsLeft, soFar }) => {
      const next = replies[questions.length];
      questions.push({ requestsLeft, soFar });
      return next ? Promise.resolve(next()) : Promise.reject(new TypeError("offline"));
    },
    responseErrorText: ({ status }) => `Status ${status}.`,
    screen: pretendScreen(),
    signal: controller.signal,
    ...options,
  });
  return { answer, controller, questions, seen };
}

const LONG = "Ladakh is best from May to September, when the high passes are open and dry. ";

describe("An answer in the browser", () => {
  test("grows by whole words, keeps its id, and says complete only with the last one", async () => {
    const { answer, seen } = run([() => reply([words(LONG), words(LONG), finish])]);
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
    const { answer, controller, seen } = run([() => reply([words(LONG), "hang"])]);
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

  test("goes on after a lost connection from the last whole word", async () => {
    const { answer, questions, seen } = run([
      () => reply([asked(1), words("Ladakh is best from May to Sep"), "lose"]),
      () => reply([asked(1), words("to September, when"), words(" the passes are open."), finish]),
    ]);
    const last = await answer;
    expect(questions).toEqual([
      { requestsLeft: 3, soFar: "" },
      { requestsLeft: 2, soFar: "Ladakh is best from May to" },
    ]);
    expect(clientAiText(last)).toBe(
      "Ladakh is best from May to September, when the passes are open."
    );
    expect(last.terminalState).toBe("complete");
    expect(seen.some(({ parts }) => parts.some(({ text }) => text === "Reconnecting"))).toBe(true);
    expect(last.parts).toHaveLength(1);
  });

  test("goes on a second time, and ends calmly with its words when nothing is left to spend", async () => {
    const half = (text: string) => () => reply([asked(1), words(text), "lose"]);
    const { answer, questions } = run([
      half("Ladakh is best "),
      half("in June, when "),
      half("the passes are "),
      half("never asked for"),
    ]);
    expect(await answer).toMatchObject({
      parts: [{ text: "Ladakh is best in June, when the passes are " }],
      terminalState: "interrupted",
    });
    expect(questions.map(({ requestsLeft }) => requestsLeft)).toEqual([3, 2, 1]);
  });

  test("does not ask again when it cannot know what the lost request cost", async () => {
    const refused = run([]);
    expect(await refused.answer).toMatchObject({
      parts: [{ text: "It did not work.", type: "error" }],
      terminalState: "failed",
    });
    expect(refused.questions).toHaveLength(1);
    const cutEarly = run([
      () => reply([asked(1), words("Ladakh is best "), "lose"]),
      () => reply(["lose"]),
      () => reply([asked(1), words("in June."), finish]),
    ]);
    expect(await cutEarly.answer).toMatchObject({ terminalState: "interrupted" });
    expect(cutEarly.questions).toHaveLength(2);
  });

  test("waits for the line without asking a model, for half a minute at most", async () => {
    const first = () => reply([asked(1), words("Ladakh is best "), "lose"]);
    const rest = () => reply([asked(1), words("in June."), finish]);
    for (const backAfter of [12_000, Number.POSITIVE_INFINITY]) {
      const clock = new PretendClock();
      let last: ClientAiMessage | undefined;
      const { answer, questions } = run([first, rest], {
        knock: () => Promise.resolve(clock.time >= backAfter),
        screen: pretendScreen({ now: clock.now, wait: clock.wait }),
      });
      answer.then((message) => {
        last = message;
      });
      for (let turn = 0; turn < 100 && !last; turn += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: Time passes in steps, between real frames.
        await new Promise((resolve) => setTimeout(resolve, 1));
        await clock.advance(500);
      }
      const isBack = backAfter < 30_000;
      expect(questions).toHaveLength(isBack ? 2 : 1);
      expect(last).toMatchObject({ terminalState: isBack ? "complete" : "interrupted" });
      expect(clock.time).toBeLessThan(40_000);
    }
  });

  test("shows a refusal with its reference, never the server's own words", async () => {
    const { answer } = run([
      () => new Response("provider secret", { headers: { "x-request-id": "req_1" }, status: 503 }),
    ]);
    expect((await answer).parts).toEqual([
      { id: "error", text: "Status 503. Reference: req_1", type: "error" },
    ]);
    const unsafe = run([
      () => new Response(null, { headers: { "x-request-id": "<script>" }, status: 503 }),
    ]);
    expect((await unsafe.answer).parts[0]?.text).toBe("Status 503.");
  });

  test("is drawn whole in a page nobody is looking at", async () => {
    const { answer, seen } = run([() => reply([words(LONG), finish])], {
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

  test("comes by the sentence for a visitor who asked for less movement", async () => {
    const { answer, seen } = run(
      [() => reply([words("Go in May. It is dry then. And wa"), words("rm."), finish])],
      { screen: pretendScreen({ wantsLessMotion: () => true }) }
    );
    await answer;
    for (const message of seen) {
      expect(clientAiText(message)).toEndWith(".");
    }
  });
});
