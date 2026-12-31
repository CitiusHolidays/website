import { describe, expect, test } from "bun:test";
import { answerFigures, emailFailureWords, emailFigures, type Health } from "./healthWords";

type Answers = Health["answers"][number];
const NONE: Answers = {
  failed: 0,
  feature: "concierge",
  finished: 0,
  lastAt: null,
  slowMs: null,
  stopped: 0,
  typicalMs: null,
  withFacts: 0,
  withoutFacts: 0,
};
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

  test("Answers without a record of the facts are told apart from those that did not use them", () => {
    const facts = (over: Partial<Answers>) => answerFigures({ ...NONE, ...over }).at(-1)?.value;
    expect(facts({ finished: 5 })).toBe("Unknown");
    expect(facts({ finished: 5, withFacts: 3, withoutFacts: 1 })).toBe("3 of 4, 1 unknown");
    expect(facts({ finished: 4, withFacts: 3, withoutFacts: 1 })).toBe("3 of 4");
  });

  test("Failed answers alone give a count and no time", () => {
    expect(values(answerFigures({ ...NONE, failed: 2 }))).toEqual([
      "0",
      "2",
      "0",
      "Unknown",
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
