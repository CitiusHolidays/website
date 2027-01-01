import { describe, expect, test } from "bun:test";
import type { JsonObject } from "@/lib/jsonValue";
import { streamAnswer } from "./answerClient";
import { PretendClock } from "./pretendClock";
import { SecurityTokens } from "./securityTokens";
import { type ClientAiMessage, clientAiText } from "./uiMessageStream";
import type { Wait } from "./wait";

/**
 * Hundreds of made-up visits over a bad line, with answers shaped as real ones are. What is drawn
 * must always be the beginning of the true answer, so a word that is said twice, dropped or changed
 * shows at once, also where the answer itself repeats a word.
 */
const RUNS = 600;
const LONGEST_RUN_MS = 10 * 60_000;
const LOOK_EVERY_MS = 10_000;
const ANSWERS = [
  "### Kailash Mansarovar\n\nKailash Mansarovar is best visited from June to September. **Fitness certificate:** needed. **Insurance:** needed.\n\n- **Clothing**: warm layers, warm layers for the night\n- **Group**: 25 people, 25 people at least\n\nThe Citius team confirms the dates.",
  "ऊंचाई पर धीरे धीरे चलना चाहिए। अलग अलग मौसम में अलग अलग कपड़े चाहिए।\n\n- **लद्दाख**: मई से सितंबर तक\n- **केरल**: सितंबर से मार्च तक\n\nक्षत्रिय, स्त्री, श्रद्धा। हर हर महादेव।",
  "Day 1\n1. Arrive in Kathmandu. Rest.\n2. Drive to the border.\n10. Fly home.\n\nThey promise \"calm\" \"Comfort\" comes first. I know that that matters; very, very much.",
  "Goa is warm. 🏖️ Goa is warm.\nKerala is calm 👨‍👩‍👧‍👦 for families 👍🏽, and **Kerala** **Kerala** is green! *Really* ***green***.\n\n---\n\nA_word_with_marks * a star, `code`, 5 * 3 = 15.",
  `${"x".repeat(90)} ${"旅行は五月から九月が一番です。".repeat(6)} ends here.`,
  "Yes.",
  " \n\n  Consider **Ladakh**\n\n**Kerala** is also calm.  \n\n",
] as const;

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
const SPACES = /\s+/u;
const never = new AbortController().signal;

function visit(seed: number) {
  const { chance, upTo } = dice(seed);
  const truth = ANSWERS[seed % ANSWERS.length] ?? "";
  const clock = new PretendClock();
  const visitor = new AbortController();
  const seen: ClientAiMessage[] = [];
  const sentTokens: string[] = [];

  // The visitor may read for up to ten minutes first. The computer may sleep, and the window may be
  // closed for a while, which takes the security check away.
  const asksAt = chance(50) ? upTo(5000) : upTo(600_000);
  const sleepsFor = chance(15) ? upTo(3_600_000) : 0;
  const sinceAsked = () => clock.time - asksAt - sleepsFor;
  const closesAt = chance(30) ? upTo(6000) : Number.POSITIVE_INFINITY;
  const opensAt = closesAt + upTo(30_000);
  const isOpen = () => sinceAsked() < closesAt || sinceAsked() >= opensAt;
  // What goes on beside the answer: the check at work, and the looks at how old its token is.
  let beside = 0;
  const waitBeside: Wait = async (ms, signal) => {
    if (signal.aborted) {
      return await clock.wait(ms, signal);
    }
    let isOver = false;
    const over = () => {
      beside -= isOver ? 0 : 1;
      isOver = true;
    };
    beside += 1;
    signal.addEventListener("abort", over);
    await clock.wait(ms, signal);
    over();
  };
  // On a bad line a check may fail, or say nothing at all, until the line is good again.
  let isLineGood = chance(60);
  const isBadCheck = !isLineGood;
  const isSlowCheck = isBadCheck && chance(35);
  let newestCheck = 0;
  const makeToken = async () => {
    if (!isOpen()) {
      return;
    }
    newestCheck += 1;
    const mine = newestCheck;
    const comes = isLineGood || chance(40);
    const says = chance(50);
    tokens.started();
    await waitBeside(upTo(isSlowCheck && !isLineGood ? 20_000 : 1500), never);
    if (!isOpen() || mine !== newestCheck) {
      return;
    }
    if (comes) {
      tokens.put(String(clock.time));
    } else if (says) {
      tokens.failed();
    }
  };
  const tokens = new SecurityTokens(makeToken, clock.now, (ms, signal) =>
    ms === LOOK_EVERY_MS ? waitBeside(ms, signal) : clock.wait(ms, signal)
  );
  makeToken();

  // The tab: hidden for a while in some runs, and a hidden tab gets no frames.
  const hiddenFrom = chance(20) ? upTo(5000) : Number.POSITIVE_INFINITY;
  const hiddenUntil = chance(50) ? Number.POSITIVE_INFINITY : hiddenFrom + upTo(8000);
  const isHidden = () => sinceAsked() >= hiddenFrom && sinceAsked() < hiddenUntil;
  const lessMotion = chance(30);
  const frames = new Map<number, AbortController>();
  const requestFrame = (callback: () => void) => {
    const id = frames.size + 1;
    const frame = new AbortController();
    frames.set(id, frame);
    const draw = () => {
      if (isHidden()) {
        if (hiddenUntil < Number.POSITIVE_INFINITY) {
          clock.wait(hiddenUntil - sinceAsked(), frame.signal).then(draw);
        }
        return;
      }
      callback();
    };
    clock.wait(16, frame.signal).then(draw);
    return id;
  };

  const ending = ENDINGS[upTo(ENDINGS.length - 1)] ?? "finish";
  const until = ending === "finish" ? truth.length : upTo(truth.length);
  const answer = (signal: AbortSignal) =>
    new ReadableStream<Uint8Array>({
      async start(controller) {
        signal.addEventListener("abort", () => {
          try {
            controller.error(new DOMException("aborted", "AbortError"));
          } catch {
            // Already closed.
          }
        });
        // The network cuts the bytes anywhere, also inside a letter.
        const send = (value: JsonObject) => {
          const bytes = encoder.encode(`data: ${JSON.stringify(value)}\n\n`);
          const at = upTo(bytes.length);
          controller.enqueue(bytes.slice(0, at));
          controller.enqueue(bytes.slice(at));
        };
        const pause = async (most: number) => await clock.wait(upTo(most), signal);
        await pause(2500);
        if (chance(20)) {
          send({ data: { text: "Taking longer" }, type: "data-status" });
          await pause(12_000);
        }
        const largest = 1 + upTo(60);
        for (let at = 0; at < until; ) {
          const size = 1 + upTo(largest - 1);
          send({ delta: truth.slice(at, Math.min(at + size, until)), type: "text-delta" });
          at += size;
          // biome-ignore lint/performance/noAwaitInLoops: Words come one after another.
          await pause(chance(3) ? 12_000 : 250);
        }
        if (ending === "finish" || ending === "abort" || ending === "error") {
          send({ errorText: "Broken.", type: ending });
        }
        if (ending === "break") {
          controller.error(new TypeError("network error"));
        } else if (ending !== "silence") {
          controller.close();
        }
      },
    });

  const requestFor = (asker: AbortController) => async (signal: AbortSignal) => {
    const token = await tokens.take(asker.signal);
    if (!token) {
      throw new Error("no token");
    }
    signal.throwIfAborted();
    // Cloudflare refuses a token after five minutes, and one that it has seen before.
    expect(clock.time - Number(token)).toBeLessThan(300_000);
    expect(sentTokens).not.toContain(token);
    sentTokens.push(token);
    if (chance(4)) {
      throw new TypeError("network error");
    }
    if (chance(4)) {
      return await new Promise<Response>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      });
    }
    return chance(4) ? new Response(null, { status: 503 }) : new Response(answer(signal));
  };

  const arrive = async () => {
    await clock.advance(asksAt);
    // Asleep, nothing runs, but the clock on the wall goes on.
    clock.time += sleepsFor;
    if (opensAt < Number.POSITIVE_INFINITY) {
      waitBeside(opensAt, never).then(makeToken);
    }
  };
  const ask = (asker: AbortController, drawn: ClientAiMessage[]) =>
    streamAnswer({
      failureText: "It did not work.",
      id: "answer",
      onMessage: (message) => drawn.push(message),
      request: requestFor(asker),
      responseErrorText: () => "Not now.",
      screen: {
        cancelFrame: (id) => frames.get(id)?.abort(),
        isHidden,
        now: clock.now,
        requestFrame,
        wait: clock.wait,
        wantsLessMotion: () => lessMotion,
      },
      signal: asker.signal,
    });
  return {
    arrive,
    ask: () => ask(visitor, seen),
    /** Later, with the window open and a good line, whatever became of the first question. */
    askAgain: async () => {
      isLineGood = true;
      await clock.advance(40_000);
      const sentBefore = sentTokens.length;
      const asker = new AbortController();
      ask(asker, []).catch(() => undefined);
      await clock.advance(1500);
      asker.abort("user-cancelled");
      await clock.advance(0);
      return sentTokens.length - sentBefore;
    },
    clock,
    counts: () => ({ requests: sentTokens.length, seen: seen.length }),
    ending,
    /** With the check working and the window open, a question must always go out. */
    mustGoOut: !isBadCheck && closesAt === Number.POSITIVE_INFINITY,
    received: truth.slice(0, until),
    seen,
    stopsAfter: chance(35) ? upTo(12_000) : Number.POSITIVE_INFINITY,
    truth,
    visitor,
    /** What still waits for this answer. */
    waits: () => clock.waiting - beside,
  };
}

const EMPTY: ClientAiMessage = {
  id: "",
  parts: [],
  role: "assistant",
  terminalState: "generating",
};

async function play(seed: number) {
  const run = visit(seed);
  await run.arrive();
  const startedAt = run.clock.time;
  const passed = () => run.clock.time - startedAt;
  let last: ClientAiMessage | undefined;
  run.ask().then((message) => {
    last = message;
  });
  let wasStopped = false;
  while (!last && passed() < LONGEST_RUN_MS) {
    const stopsNow = run.stopsAfter < passed() + 500;
    // biome-ignore lint/performance/noAwaitInLoops: Time passes in steps.
    await run.clock.advance(stopsNow ? Math.max(0, run.stopsAfter - passed()) : 500);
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
  const counts = run.counts();
  // A check that failed or never answered must not be in the way of the next question.
  expect(await run.askAgain()).toBe(1);
  return { counts, last, run, wasStopped };
}

type Played = Awaited<ReturnType<typeof play>>;

/** Every picture on the way, and the last one, against the true answer. */
function check({ counts, last, run, wasStopped }: Played): ClientAiMessage {
  if (!last) {
    throw new Error("It never ended");
  }
  let shown = "";
  for (const [index, message] of run.seen.entries()) {
    const text = clientAiText(message);
    expect(text).toStartWith(shown);
    expect(run.truth).toStartWith(text);
    expect(message.terminalState === "generating").toBe(index < run.seen.length - 1);
    shown = text;
  }
  expect(last).toEqual(run.seen.at(-1) ?? EMPTY);
  expect(last.terminalState === "cancelled").toBe(wasStopped);
  if (last.terminalState === "complete") {
    expect(shown).toBe(run.truth);
  }
  if (last.terminalState === "interrupted") {
    if (run.ending !== "break") {
      // Nothing that arrived is dropped, but for half a word and the marks before it.
      expect(run.received.slice(shown.length).trim().split(SPACES).length).toBeLessThan(4);
    }
    // It ends between two words. Japanese has no spaces to end at.
    const around = run.truth.slice(shown.length - 1, shown.length + 1);
    expect(around.length < 2 || SPACES.test(around) || run.truth.includes("旅行")).toBe(true);
  }
  // One question is one request, and it goes out unless the check itself does not come.
  const { requests } = counts;
  expect(requests).toBeLessThanOrEqual(1);
  expect(requests === 1 || wasStopped || !run.mustGoOut).toBe(true);
  return last;
}

describe("An answer over a bad line", () => {
  test("always ends, is never drawn wrong, and is asked for once", async () => {
    const ends = new Map<string, number>();
    for (let seed = 0; seed < RUNS; seed += 1) {
      try {
        // biome-ignore lint/performance/noAwaitInLoops: Each run has its own clock.
        const { terminalState } = check(await play(seed));
        ends.set(terminalState, (ends.get(terminalState) ?? 0) + 1);
      } catch (cause) {
        throw new Error(`Seed ${seed}`, { cause });
      }
    }
    // The runs are worth something only if they get everywhere, and often.
    expect([...ends.keys()].sort()).toEqual(["cancelled", "complete", "failed", "interrupted"]);
    expect(Math.min(...ends.values())).toBeGreaterThan(RUNS / 20);
  }, 60_000);
});
