import { describe, expect, test } from "bun:test";
import { RestOfAnswer } from "./answerJoin";

/** What each piece of the rest adds to the screen, then what the end of the answer adds. */
function pieces(before: string, deltas: readonly string[]) {
  const rest = new RestOfAnswer(before);
  return [...deltas.map((delta) => rest.take(delta)), rest.release()];
}

describe("The rest of an answer that was cut off", () => {
  test.each([
    ["new words", "Goa is warm", ["and dry."], [" and dry.", ""]],
    ["punctuation", "Goa is warm", [", and dry."], [", and dry.", ""]],
    ["a new paragraph", "Goa.", ["\n\n- Beaches"], ["\n\n- Beaches", ""]],
    ["a bullet after a blank line", "Goa.\n\n", ["- Beaches"], ["- Beaches", ""]],
    ["the last words again", "Goa is warm and", ["is warm", " and dry."], ["", " dry.", ""]],
    ["a word that only starts the same", "when the", ["the", "re is"], ["", " there is", ""]],
    [
      "the last words again, cut in the middle",
      "Kerala has houseboats, tea hills",
      ["tea ", "hills and serene backwaters."],
      ["", " and serene backwaters.", ""],
    ],
    ["nothing but the same words", "Kerala is calm", ["Kerala ", "is calm"], ["", "", ""]],
    [
      "everything from the start",
      "Go in May. It",
      ["Go in", " May. It is dry."],
      ["", " is dry.", ""],
    ],
    [
      "a long repeat that starts inside a word",
      "Citius plans calm trips across India.",
      ["ans calm trips across India. Ask us."],
      [" Ask us.", ""],
    ],
    ["an end that was said before", "The team knows. Ask the", ["team"], ["", " team"]],
  ])("%s", (_name, before, deltas, added) => {
    expect(pieces(before, deltas)).toEqual(added);
  });
});
