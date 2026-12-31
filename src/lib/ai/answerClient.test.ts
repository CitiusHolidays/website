import { describe, expect, test } from "bun:test";
import { joinContinuation, streamAnswer } from "./answerClient";
import type { RevealScreen } from "./answerReveal";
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
    wantsLessMotion: () => false,
    ...changes,
  };
}

type Step = "hang" | "lose" | { [key: string]: string; type: string };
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
  const asked: string[] = [];
  const controller = new AbortController();
  const answer = streamAnswer({
    canContinue: true,
    failureText: "It did not work.",
    id: "answer-1",
    onMessage: (message) => seen.push(message),
    request: (soFar) => {
      const next = replies[asked.length];
      asked.push(soFar);
      return next ? Promise.resolve(next()) : Promise.reject(new TypeError("offline"));
    },
    responseErrorText: ({ status }) => `Status ${status}.`,
    screen: pretendScreen(),
    signal: controller.signal,
    waitForNetwork: () => Promise.resolve(true),
    ...options,
  });
  return { answer, asked, controller, seen };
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
    const { answer, asked, seen } = run([
      () => reply([words("Ladakh is best from May to Sep"), "lose"]),
      () => reply([words("to September, when"), words(" the passes are open."), finish]),
    ]);
    const last = await answer;
    expect(asked).toEqual(["", "Ladakh is best from May to"]);
    expect(clientAiText(last)).toBe(
      "Ladakh is best from May to September, when the passes are open."
    );
    expect(last.terminalState).toBe("complete");
    expect(seen.some(({ parts }) => parts.some(({ text }) => text === "Reconnecting"))).toBe(true);
    expect(last.parts).toHaveLength(1);
  });

  test("keeps the words when the network stays away, and leaves Retry to the visitor", async () => {
    const { answer, asked } = run([() => reply([words(LONG), "lose"])], {
      waitForNetwork: () => Promise.resolve(false),
    });
    const last = await answer;
    expect(asked).toHaveLength(1);
    expect(clientAiText(last)).toContain("Ladakh is best");
    expect(last.terminalState).toBe("interrupted");
  });

  test("tries again while the line stays dead, but asks for the rest only once", async () => {
    const dead = (): Response => {
      throw new TypeError("no network");
    };
    const first = () => reply([words("Ladakh is best in "), "lose"]);
    const back = run([first, dead, dead, () => reply([words("June."), finish])]);
    expect(clientAiText(await back.answer)).toBe("Ladakh is best in June.");
    const cutTwice = run([first, () => reply([words("June, when"), "lose"]), first]);
    expect(await cutTwice.answer).toMatchObject({ terminalState: "interrupted" });
    expect(cutTwice.asked).toHaveLength(2);
  });

  test("gives up after three tries, and says so plainly when nothing came at all", async () => {
    const { answer, asked } = run([]);
    expect(await answer).toMatchObject({
      parts: [{ text: "It did not work.", type: "error" }],
      terminalState: "failed",
    });
    expect(asked).toHaveLength(4);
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

describe("Joining the two halves", () => {
  test.each([
    ["Goa is warm", "and dry.", "Goa is warm and dry."],
    ["Goa is warm", ", and dry.", "Goa is warm, and dry."],
    ["Goa is warm and", "is warm and dry.", "Goa is warm and dry."],
    ["Goa.", "\n\n- Beaches", "Goa.\n\n- Beaches"],
  ])("%s + %s", (before, rest, whole) => {
    expect(joinContinuation(before, rest)).toBe(whole);
  });
});
