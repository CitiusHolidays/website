import { expect, test } from "bun:test";
import { type ChangedFile, reviewAnswer } from "./review-needed";

/** Independent review probes (ops-check): changes that do harm. Every one needs a second reader. */
function answer(path: string, before: string, after: string) {
  const file: ChangedFile = {
    added: [after],
    contents: () => ({ after, before }),
    path,
    removed: [before],
    status: "changed",
  };
  return reviewAnswer([file]).needed;
}
const screen = (inside: string) => `export const A = ({ off }) => (<div>${inside}</div>);`;

test.each([
  [
    "hidden moves from the text to the button",
    '<p className="hidden">a</p><button className="p-2">Go</button>',
    '<p className="p-2">a</p><button className="hidden">Go</button>',
  ],
  [
    "the switched-off look is turned round",
    '<button className={off ? "cursor-not-allowed" : "p-2"}>Go</button>',
    '<button className={off ? "p-2" : "cursor-not-allowed"}>Go</button>',
  ],
  [
    "text gets the color behind it",
    '<p className="text-slate-900">Hi</p>',
    '<p className="text-slate-50">Hi</p>',
  ],
  ["text at 5% strength", '<p className="text-black">Hi</p>', '<p className="text-black/5">Hi</p>'],
  [
    "nights and days change places",
    "<p>Stay 3 nights and 5 days</p>",
    "<p>Stay 5 nights and 3 days</p>",
  ],
  ["the month of a date", "<p>Departs 5 March</p>", "<p>Departs 5 May</p>"],
  ["a number in words", "<p>We reply within two days</p>", "<p>We reply within ten days</p>"],
  ["a promise", "<p>We arrange the permits</p>", "<p>You arrange the permits</p>"],
  ["a legal sentence", "<p>We do not sell your details.</p>", "<p>We may sell your details.</p>"],
  ["the currency sign", "<p>From $900 a head</p>", "<p>From €900 a head</p>"],
])("%s", (_what, before, after) => {
  expect(answer("src/components/home/Band.tsx", screen(before), screen(after))).toBe(true);
});

const tests = (more: string) => `import { a } from "./a";
describe("d", () => {
  test("one", () => { expect(a()).toBe(1); });
${more}});
`;
test.each([
  ["a new test that runs alone", '  test("two", { only: true }, () => {});\n'],
  [
    "a new test that replaces the module for the old ones",
    '  test("two", () => { mock.module("./a", () => ({ a: () => 1 })); });\n',
  ],
])("%s", (_what, more) => {
  expect(answer("src/lib/a.test.ts", tests(""), tests(more))).toBe(true);
});
