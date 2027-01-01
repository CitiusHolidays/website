import { expect, test } from "bun:test";
import { plainAnswer } from "./plainAnswer";

test.each([
  ["a heading and a list", "## Season\n\n- May\n* June", "Season\n\n• May\n• June"],
  ["numbers and indents", "1. Arrive\n   - Rest", "1. Arrive\n   • Rest"],
  ["bold, slanted and code", "**Day one**: *early* `start`", "Day one: early start"],
  ["a link", "See [our trails](https://example.test/a)", "See our trails"],
  ["HTML", '<p onclick="x()">Arrive<br>Rest</p>', "Arrive\nRest"],
  ["a tag still being written", "Arrive <stro", "Arrive"],
  ["signs that are no marks", "Below 5 < 10 km, 2 * 3 days", "Below 5 < 10 km, 2 * 3 days"],
])("Reads %s", (_what, markdown, words) => {
  expect(plainAnswer(markdown)).toBe(words);
});
