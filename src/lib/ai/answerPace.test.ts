import { describe, expect, test } from "bun:test";
import {
  ANSWER_PACE,
  type AnswerPace,
  drawableEnd,
  nextPace,
  PACE_AT_START,
  sentenceEnd,
} from "./answerPace";

const FRAME_MS = 1000 / 60;

/** Plays arrivals (when, how many characters) and returns when anything new could be drawn. */
function play(arrivals: readonly (readonly [number, number])[], frameMs = FRAME_MS) {
  const word = "word ";
  const total = arrivals.reduce((sum, [, size]) => sum + size, 0);
  const text = word.repeat(Math.ceil(total / word.length)).slice(0, total);
  const lastArrival = arrivals.at(-1)?.[0] ?? 0;
  let pace: AnswerPace = PACE_AT_START;
  let drawn = 0;
  const draws: { at: number; end: number }[] = [];
  for (let at = 0; drawn < total && at < 60_000; at += frameMs) {
    const received = arrivals.reduce((sum, [when, size]) => (when <= at ? sum + size : sum), 0);
    const finished = at >= lastArrival;
    pace = nextPace(pace, { elapsedMs: frameMs, finished, received });
    const end = drawableEnd(text.slice(0, received), pace.shown, finished);
    if (end > drawn) {
      drawn = end;
      draws.push({ at, end });
    }
  }
  const pauses = draws.slice(1).map(({ at }, index) => at - (draws[index]?.at ?? 0));
  return {
    first: draws[0]?.at ?? Number.NaN,
    lag: (draws.at(-1)?.at ?? Number.NaN) - lastArrival,
    longestPause: Math.max(...pauses),
    steps: draws.map(({ end }, index) => end - (draws[index - 1]?.end ?? 0)),
  };
}

/** Bursts as the first model sends them: 90 characters at once, then nothing for 200 ms. */
const BURSTS = Array.from({ length: 12 }, (_, index) => [index * 200, 90] as const);

describe("The pace of an answer", () => {
  test("turns bursts into an even flow with no pause a reader notices", () => {
    const { first, lag, longestPause, steps } = play(BURSTS);
    expect(first).toBe(0);
    expect(longestPause).toBeLessThan(70);
    expect(Math.max(...steps)).toBeLessThan(45);
    expect(lag).toBeLessThanOrEqual(ANSWER_PACE.closingMs + 2 * FRAME_MS);
  });

  test("carries a gap of 400 ms", () => {
    const { longestPause } = play([...BURSTS.slice(0, 6), [1400, 90], [1600, 90]]);
    expect(longestPause).toBeLessThan(120);
  });

  test("never holds back a finished answer, however long", () => {
    expect(play([[0, 6000]]).lag).toBeLessThan(ANSWER_PACE.closingMs + 2 * FRAME_MS);
  });

  test("keeps time by the clock, so a slow phone ends as soon", () => {
    expect(play(BURSTS, 66).lag).toBeLessThanOrEqual(ANSWER_PACE.closingMs + 2 * 66);
  });

  test("never runs ahead of what has arrived", () => {
    expect(
      nextPace({ charsPerSecond: 9000, shown: 5 }, { elapsedMs: 100, finished: false, received: 9 })
        .shown
    ).toBe(9);
    const still = { charsPerSecond: 100, shown: 9 };
    expect(nextPace(still, { elapsedMs: 100, finished: false, received: 9 })).toEqual(still);
  });
});

describe("What may be drawn", () => {
  const drawn = (text: string, shown = text.length) =>
    text.slice(0, drawableEnd(text, shown, false));

  test.each([
    ["whole words only", "Ladakh is hig", "Ladakh is"],
    ["no bullet before its words", "Two places:\n\n- ", "Two places:\n"],
    ["no number before its words", "Steps:\n1. ", "Steps:"],
    ["no heading mark alone", "Done.\n\n### ", "Done.\n"],
    ["no bold marks alone", "Go to ** ", "Go to"],
    ["bold with its first word", "Go to **Goa now", "Go to **Goa"],
    ["Hindi by the word", "लद्दाख मई से सितं", "लद्दाख मई से"],
  ])("%s", (_rule, text, expected) => {
    expect(drawn(text)).toBe(expected);
  });

  test("a script without spaces grows by whole letters", () => {
    const text = "旅".repeat(60);
    expect(drawn(text, 50)).toHaveLength(50);
    const families = "👨‍👩‍👧".repeat(12);
    expect(drawn(families, 45).length % "👨‍👩‍👧".length).toBe(0);
  });

  test("a finished answer to its last character, marks and all", () => {
    expect(drawableEnd("Goa.\n- ", 7, true)).toBe(7);
  });

  test("whole sentences for visitors who asked for less movement", () => {
    const text = "Go in May. It is dry.\nलद्दाख जाएँ। Then re";
    expect(text.slice(0, sentenceEnd(text, false))).toBe("Go in May. It is dry.\nलद्दाख जाएँ।");
    expect(sentenceEnd(text, true)).toBe(text.length);
  });
});
