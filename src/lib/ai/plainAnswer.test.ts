import { expect, test } from "bun:test";
import { plainAnswer } from "./plainAnswer";

test.each([
  ["a heading and a list", "## Season\n\n- May\n* June", "Season\n\n• May\n• June"],
  ["numbers and indents", "1. Arrive\n   - Rest", "1. Arrive\n   • Rest"],
  ["bold, slanted and code", "**Day one**: *early* `start`", "Day one: early start"],
  ["a link", "See [our trails](https://example.test/a)", "See our trails"],
  ["HTML", '<p onclick="x()">Arrive<br>Rest</p>', "Arrive\nRest"],
  ["a tag still being written", "Arrive <stro", "Arrive"],
  ["a closing tag still being written", "<b>Arrive</", "Arrive"],
  ["a tag with its attributes still being written", 'Arrive <a href="https://exam', "Arrive"],
  [
    "a lone sign before a word",
    "Keep luggage <ten kg per person. Day 2: Leh",
    "Keep luggage <ten kg per person. Day 2: Leh",
  ],
  ["a lone sign before a word at the end", "Keep luggage <ten", "Keep luggage <ten"],
  [
    "a lone sign and a real tag",
    "Under <ten kg\n<p>Day 2: <b>Leh</b></p>",
    "Under <ten kg\nDay 2: Leh",
  ],
  ["signs that are no marks", "Below 5 < 10 km, 2 * 3 days", "Below 5 < 10 km, 2 * 3 days"],
])("Reads %s", (_what, markdown, words) => {
  expect(plainAnswer(markdown)).toBe(words);
});
