import { describe, expect, test } from "bun:test";
import { queryListTotal, type StageTotals, stageCount, unavailableTotalsNote } from "./stageTotals";

const count = (value: number) => ({ count: value, status: "available" as const });
const missing = (
  reason:
    | "countsCatchingUp"
    | "countsNotReady"
    | "notCountedForScope"
    | "notTracked"
    | "tooManyRows"
) => ({ reason, status: "notAvailable" as const });

const all: StageTotals = {
  scope: "all",
  stages: [
    { stage: "Inquiry", total: count(88) },
    { stage: "Proposal", total: count(142) },
    { stage: "Negotiation", total: count(0) },
    { stage: "Confirmation", total: count(104) },
    { stage: "Lost", total: count(94) },
  ],
};
const own: StageTotals = {
  scope: "own",
  stages: all.stages.map((entry) =>
    entry.stage === "Confirmation" || entry.stage === "Lost"
      ? { stage: entry.stage, total: missing("notCountedForScope") }
      : entry
  ),
};

describe("Stage totals on screen", () => {
  test("A counted stage shows its number, zero included", () => {
    expect(stageCount(all, "Proposal")).toEqual({
      spoken: "142 queries",
      text: "142",
      weight: 142,
    });
    expect(stageCount(all, "Negotiation")).toEqual({ spoken: "0 queries", text: "0", weight: 0 });
  });

  test("A missing total is never zero", () => {
    const shown = (
      reason: Parameters<typeof missing>[0],
      scope: StageTotals["scope"],
      stage: string
    ) => stageCount({ scope, stages: [{ stage, total: missing(reason) }] }, stage);
    expect(shown("countsCatchingUp", "all", "Lost")).toEqual({ spoken: "updating", text: "…" });
    expect(shown("countsNotReady", "all", "Lost")).toEqual({
      spoken: "total not available",
      text: "–",
    });
    expect(shown("notCountedForScope", "own", "Lost")).toEqual({ spoken: "", text: "" });
    expect(shown("notTracked", "all", "Order Lost")).toEqual({ spoken: "", text: "" });
    expect(shown("tooManyRows", "all", "Proposal")?.text).toBe("500+");
    expect(shown("tooManyRows", "own", "Proposal")?.text).toBe("–");
    expect(shown("tooManyRows", "all", "Confirmation")?.text).toBe("–");
    expect(stageCount(undefined, "Lost")).toEqual({ spoken: "loading", text: "" });
  });

  test("Stages without a total are named in words", () => {
    expect(unavailableTotalsNote(all)).toBe("");
    expect(unavailableTotalsNote(own)).toBe("");
    expect(
      unavailableTotalsNote({
        scope: "all",
        stages: [
          { stage: "Inquiry", total: missing("tooManyRows") },
          { stage: "Confirmation", total: missing("countsNotReady") },
          { stage: "Lost", total: missing("countsNotReady") },
        ],
      })
    ).toBe("Total not available: Confirmation, Lost");
  });

  test("The list's own total is the picked stage, or the four stages of the active list", () => {
    expect(queryListTotal(all, "Lost")).toBe(94);
    expect(queryListTotal(all, "")).toBe(334);
    expect(queryListTotal(own, "")).toBeNull();
    expect(queryListTotal(own, "Inquiry")).toBe(88);
    expect(queryListTotal(undefined, "")).toBeNull();
  });
});
