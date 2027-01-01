import { describe, expect, test } from "bun:test";
import { answerFigures, emailFailureWords, emailFigures } from "./healthWords";

const NONE = { failed: 0, finished: 0, slowMs: null, stopped: 0, typicalMs: null };
const values = (figures: { value: string }[]) => figures.map(({ value }) => value);

describe("health in words", () => {
  test("Nothing recorded reads Unknown, never 0", () => {
    expect(new Set(values(answerFigures(NONE)))).toEqual(new Set(["Unknown"]));
    expect(values(emailFigures({ failures: [], notSent: 0, sent: 0, waiting: 0 }))).toEqual([
      "Unknown",
      "Unknown",
      "Unknown",
    ]);
  });

  test("With records, a zero is a zero", () => {
    expect(values(emailFigures({ failures: [], notSent: 0, sent: 1200, waiting: 1 }))).toEqual([
      "1,200",
      "1",
      "0",
    ]);
  });

  test("Answers show five figures, and nothing about the facts", () => {
    expect(answerFigures(NONE).map(({ label }) => label)).toEqual([
      "Answered",
      "Failed",
      "Stopped early",
      "Usual time",
      "9 of 10 took under",
    ]);
  });

  test("Failed answers alone give a count and no time", () => {
    expect(values(answerFigures({ ...NONE, failed: 2 }))).toEqual([
      "0",
      "2",
      "0",
      "Unknown",
      "Unknown",
    ]);
  });

  test("A failure says what happened and what to do", () => {
    const failure = {
      count: 2,
      lastAt: 1,
      purpose: "password_reset",
      reason: "operator_suppressed",
    } as const;
    expect(emailFailureWords(failure)).toEqual({
      advice:
        "Switch this email on under Live controls first. Ask the person to request a new password link.",
      title: "Password link, 2 times",
      what: "This email is switched off, so it was not sent.",
    });
  });
});
