import { describe, expect, test } from "bun:test";
import type { JsonObject } from "@/lib/jsonValue";
import { type AnswerRequest, streamAnswer } from "./answerClient";
import { PretendClock } from "./pretendClock";
import { MODEL_REQUESTS_PER_QUESTION } from "./requestAllowance";
import { SecurityTokens } from "./securityTokens";
import { type ClientAiMessage, clientAiText } from "./uiMessageStream";

/**
 * Hundreds of made-up answers over a bad line. Every word of the true answer is different, so a word
 * that is said twice, lost or changed on the screen shows at once: what is drawn must always be the
 * beginning of the true answer.
 */
const RUNS = 600;
const TRUTH = Array.from({ length: 70 }, (_, index) => {
  const word = `${"abcdefgh"[index % 8]}${"xyz".repeat(index % 4)}${index}`;
  return index % 12 === 11 ? `${word}.\n\n-` : word;
}).join(" ");
const WORD_STARTS = [...TRUTH.matchAll(/(?:^|(?<=\s))\S/g)].map(({ index }) => index);
const LONGEST_RUN_MS = 10 * 60_000;

/** The same numbers for the same seed, so a failure can be run again. */
function dice(seed: number) {
  let state = seed + 1;
  const roll = () => {
    state = Math.imul(state ^ (state >>> 15), 1 | state);
    state ^= state + Math.imul(state ^ (state >>> 7), 61 | state);
    return ((state ^ (state >>> 14)) >>> 0) / 4_294_967_296;
  };
  // The first few follow the seed too closely.
  for (let turn = 0; turn < 5; turn += 1) {
    state += 0x6d_2b_79_f5 + seed;
    roll();
  }
  const upTo = (most: number) => {
    state += 0x6d_2b_79_f5;
    return Math.floor(roll() * (most + 1));
  };
  return { chance: (percent: number) => upTo(99) < percent, upTo };
}

const ENDINGS = ["finish", "finish", "abort", "close", "break", "silence", "error"] as const;
const encoder = new TextEncoder();
const event = (value: JsonObject) => encoder.encode(`data: ${JSON.stringify(value)}\n\n`);

function badLine(seed: number) {
  const { chance, upTo } = dice(seed);
  const clock = new PretendClock();
  const visitor = new AbortController();
  const seen: ClientAiMessage[] = [];
  let modelRequests = 0;
  let requests = 0;
  let widgetIsWorking = 0;

  // The window: closed for a while in some runs, which takes the security check away.
  const closesAt = chance(30) ? upTo(6000) : Number.POSITIVE_INFINITY;
  const opensAt = closesAt + upTo(30_000);
  const isOpen = () => clock.time < closesAt || clock.time >= opensAt;
  const checkAgain = () => {
    widgetIsWorking += 1;
    clock.wait(upTo(chance(20) ? 20_000 : 1500), new AbortController().signal).then(() => {
      widgetIsWorking -= 1;
      if (isOpen()) {
        tokens.put("token");
      }
    });
  };
  const tokens = new SecurityTokens(checkAgain, clock.now, clock.wait);
  if (chance(80)) {
    tokens.put("token");
  } else {
    checkAgain();
  }

  // The tab: hidden for a while in some runs, and a hidden tab gets no frames.
  const hiddenFrom = chance(20) ? upTo(5000) : Number.POSITIVE_INFINITY;
  const hiddenUntil = chance(50) ? Number.POSITIVE_INFINITY : hiddenFrom + upTo(8000);
  const isHidden = () => clock.time >= hiddenFrom && clock.time < hiddenUntil;
  const lessMotion = chance(15);
  const frames = new Map<number, AbortController>();
  const requestFrame = (callback: () => void) => {
    const id = frames.size + 1;
    const frame = new AbortController();
    frames.set(id, frame);
    const draw = () => {
      if (isHidden()) {
        if (hiddenUntil < Number.POSITIVE_INFINITY) {
          clock.wait(hiddenUntil - clock.time, frame.signal).then(draw);
        }
        return;
      }
      callback();
    };
    clock.wait(16, frame.signal).then(draw);
    return id;
  };

  const answer = (soFar: string, count: number, signal: AbortSignal) => {
    const ending = ENDINGS[upTo(ENDINGS.length - 1)];
    const goesOnAt = soFar.length;
    const starts = WORD_STARTS.filter((start) => start < goesOnAt);
    // Says nothing again, or its last few words, or starts over.
    const again = chance(40) ? 0 : upTo(chance(20) ? starts.length : 6);
    const from = again > 0 ? (starts.at(-again) ?? 0) : goesOnAt;
    const until = ending === "finish" ? TRUTH.length : from + upTo(TRUTH.length - from);
    const largest = 1 + upTo(60);
    return new ReadableStream<Uint8Array>({
      async start(controller) {
        signal.addEventListener("abort", () => {
          try {
            controller.error(new DOMException("aborted", "AbortError"));
          } catch {
            // Already closed.
          }
        });
        const pause = async (most: number) => await clock.wait(upTo(most), signal);
        await pause(2500);
        if (chance(10)) {
          controller.error(new TypeError("cut before the first word"));
          return;
        }
        controller.enqueue(event({ data: { count }, type: "data-requests" }));
        for (let at = from; at < until; ) {
          const size = 1 + upTo(largest - 1);
          const delta = TRUTH.slice(at, Math.min(at + size, until));
          controller.enqueue(event({ delta, type: "text-delta" }));
          at += size;
          // biome-ignore lint/performance/noAwaitInLoops: Words come one after another.
          await pause(chance(5) ? 3500 : 250);
        }
        if (ending === "finish" || ending === "abort" || ending === "error") {
          controller.enqueue(event({ errorText: "Broken.", type: ending }));
        }
        if (ending === "break") {
          controller.error(new TypeError("network error"));
        } else if (ending !== "silence") {
          controller.close();
        }
      },
    });
  };

  const request = async ({ requestsLeft, signal, soFar }: AnswerRequest) => {
    if (!(await tokens.take(visitor.signal))) {
      throw new Error("no token");
    }
    signal.throwIfAborted();
    requests += 1;
    expect(requestsLeft).toBeGreaterThan(0);
    expect(TRUTH).toStartWith(soFar);
    const count = 1 + upTo(requestsLeft - 1);
    modelRequests += count;
    if (chance(6)) {
      throw new TypeError("network error");
    }
    if (chance(4)) {
      return await new Promise<Response>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      });
    }
    return chance(5)
      ? new Response(null, { status: 503 })
      : new Response(answer(soFar, count, signal));
  };

  const stopsAt = chance(35) ? upTo(12_000) : Number.POSITIVE_INFINITY;
  const result = streamAnswer({
    canContinue: true,
    failureText: "It did not work.",
    id: "answer",
    knock: async (signal) => {
      await clock.wait(chance(20) ? 60_000 : upTo(400), signal);
      return chance(60);
    },
    onMessage: (message) => seen.push(message),
    request,
    responseErrorText: () => "Not now.",
    screen: {
      cancelFrame: (id) => frames.get(id)?.abort(),
      isHidden,
      now: clock.now,
      requestFrame,
      wait: clock.wait,
      wantsLessMotion: () => lessMotion,
    },
    signal: visitor.signal,
  });
  return {
    clock,
    counts: () => ({ modelRequests, requests, seen: seen.length }),
    result,
    seen,
    stopsAt,
    visitor,
    waits: () => clock.waiting - widgetIsWorking,
  };
}

const EMPTY: ClientAiMessage = {
  id: "",
  parts: [],
  role: "assistant",
  terminalState: "generating",
};

async function play(seed: number) {
  const run = badLine(seed);
  let last: ClientAiMessage | undefined;
  run.result.then((message) => {
    last = message;
  });
  let wasStopped = false;
  while (!last && run.clock.time < LONGEST_RUN_MS) {
    const stopsNow = run.stopsAt < run.clock.time + 500;
    // biome-ignore lint/performance/noAwaitInLoops: Time passes in steps.
    await run.clock.advance(stopsNow ? Math.max(0, run.stopsAt - run.clock.time) : 500);
    if (stopsNow && !last) {
      wasStopped = true;
      const before = run.counts();
      const shown = clientAiText(run.seen.at(-1) ?? EMPTY);
      run.visitor.abort("user-cancelled");
      // At once, not after something else has run.
      expect(run.seen.at(-1)).toMatchObject({ terminalState: "cancelled" });
      expect(clientAiText(run.seen.at(-1) ?? EMPTY)).toBe(shown);
      await run.clock.advance(0);
      expect(run.waits()).toBe(0);
      await run.clock.advance(60_000);
      expect(run.counts()).toEqual({ ...before, seen: before.seen + 1 });
    }
  }
  return { last, run, wasStopped };
}

describe("An answer over a bad line", () => {
  test("always ends, never shows a word twice, and never costs more than one question may", async () => {
    const ends = new Map<string, number>();
    let wentOn = 0;
    for (let seed = 0; seed < RUNS; seed += 1) {
      try {
        // biome-ignore lint/performance/noAwaitInLoops: Each run has its own clock.
        const { last, run, wasStopped } = await play(seed);
        if (!last) {
          throw new Error("It never ended");
        }
        let shown = "";
        for (const [index, message] of run.seen.entries()) {
          const text = clientAiText(message);
          expect(text).toStartWith(shown);
          expect(TRUTH).toStartWith(text);
          expect(message.terminalState === "generating").toBe(index < run.seen.length - 1);
          shown = text;
        }
        expect(last).toEqual(run.seen.at(-1) ?? EMPTY);
        expect(last.terminalState === "cancelled").toBe(wasStopped);
        if (last.terminalState === "complete") {
          expect(shown).toBe(TRUTH);
        }
        const { modelRequests, requests } = run.counts();
        expect(modelRequests).toBeLessThanOrEqual(MODEL_REQUESTS_PER_QUESTION);
        wentOn += requests > 1 && last.terminalState === "complete" ? 1 : 0;
        ends.set(last.terminalState, (ends.get(last.terminalState) ?? 0) + 1);
      } catch (cause) {
        throw new Error(`Seed ${seed}`, { cause });
      }
    }
    // The runs are worth something only if they get everywhere.
    expect([...ends.keys()].sort()).toEqual(["cancelled", "complete", "failed", "interrupted"]);
    expect(wentOn).toBeGreaterThan(20);
  }, 60_000);
});
