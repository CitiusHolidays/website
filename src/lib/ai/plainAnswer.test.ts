import { expect, test } from "bun:test";
import { plainAnswer, withSignsAsText } from "./plainAnswer";

const ONE_LETTER_TAGS = ["a", "b", "i", "p", "s", "u"];

test.each(
  ONE_LETTER_TAGS.flatMap((name) => [
    [`Up to <${name} 500`],
    [`Below 1 <${name} 2`],
    [`Keep x<${name} and c>d, then Leh`],
    [`Under <${name} hundred kg. Day 2: Leh`],
  ])
)("Shows a sign before a letter that is also a tag: %s", (answer) => {
  expect(plainAnswer(answer)).toBe(answer);
  expect(withSignsAsText(answer)).toBe(answer.replace("<", "&lt;"));
});

test.each(
  ONE_LETTER_TAGS.flatMap((name) => [
    [`<${name}>Leh</${name}>`, "Leh"],
    [`<${name} >Leh</${name} >`, "Leh"],
    [`Leh<${name}/>`, "Leh"],
    [`<${name} title="5 > 3" hidden>Leh</${name}>`, "Leh"],
    [`<${name} onclick=x()>Leh</${name}>`, "Leh"],
    [`Leh <${name} title="5 > 3 an`, "Leh"],
  ])
)("Reads %s as a tag", (answer, words) => {
  expect(plainAnswer(answer)).toBe(words);
  expect(withSignsAsText(answer)).toBe(answer);
});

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
