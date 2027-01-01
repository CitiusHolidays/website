import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { problemWords } from "./problemWords";

const OTHER_WORDS = /series|batch/i;

test("Refusals about a travel series speak of groups here, and all others stay", () => {
  const ops = readFileSync("convex/crm/ops.ts", "utf8");
  const files = [ops, readFileSync("convex/crm/tripPassports.ts", "utf8")].join("");
  for (const said of [
    "Choose the travel series this external tour manager leads. This Job Card travels in series.",
    "This external tour manager is already linked to this Job Card and travel series. Update the existing assignment.",
    "Choose the travel batch this traveller is in.",
  ]) {
    // The server still says it this way, else the words here never come up.
    expect(files).toContain(said);
    const shown = problemWords(said);
    expect(shown).not.toMatch(OTHER_WORDS);
    expect(shown).not.toBe(said);
  }
  expect(problemWords("Add the hotel first.")).toBe("Add the hotel first.");
});
