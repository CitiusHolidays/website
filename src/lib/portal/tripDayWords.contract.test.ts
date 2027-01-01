import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/*
 * To do once said "today" for work that Trips, one press away, put on 23 January. The day of a trip's
 * step is worked out and worded in `tripNeeds.ts` (`dueWords`) only: a screen shows what it says.
 */
const ROOT = join(import.meta.dir, "../../..");
const SCREENS = ["src/components/portal/operations", "src/components/portal/operations/panels"];
const WORDS_IN = "src/lib/portal";
const OWNER = "src/lib/portal/tripNeeds.ts";

const CODE = /\.tsx?$/;
const TEST = /\.(?:test|fixture|integration)\./;
const SENTENCE = /^[A-Z]/;
const DUE_DAY = /\b(?:dueDate|daysLate)\b/;

/** Where "today" stands in the text of a screen and no step is meant. */
const NO_STEP_MEANT = {
  'CalendarView.tsx: "Today"': "the button and the line of the day it is now",
  'ToDoView.tsx: "Nothing needs you here today."': "shown only when no step needs this person",
};

const sources = [
  ...SCREENS.flatMap((folder) =>
    readdirSync(join(ROOT, folder)).map((name) => `${folder}/${name}`)
  ),
  ...readdirSync(join(ROOT, WORDS_IN))
    .filter((name) => name.startsWith("trip"))
    .map((name) => `${WORDS_IN}/${name}`),
]
  .filter((path) => CODE.test(path) && !TEST.test(path))
  .map((path) => ({
    code: readFileSync(join(ROOT, path), "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ""),
    name: path.slice(path.lastIndexOf("/") + 1),
    path,
  }));

test("No screen of Operations writes that something is for today by itself", () => {
  const said = sources
    .filter(({ path }) => path.endsWith(".tsx"))
    .flatMap(({ code, name }) =>
      [...code.matchAll(/>\s*([^<>{}]*\btoday\b[^<>{}]*?)\s*<|"([^"\n]*\btoday\b[^"\n]*)"/gi)]
        .map(([, text, quoted]) => (text ?? quoted ?? "").trim())
        // A whole sentence or label; `today` alone in lower case is a name in the code.
        .filter((text) => SENTENCE.test(text))
        .map((text) => `${name}: "${text}"`)
    );
  expect([...new Set(said)].sort()).toEqual(Object.keys(NO_STEP_MEANT).sort());
});

test("Only tripNeeds.ts reads the day a step is due", () => {
  const readers = sources.filter(({ code }) => DUE_DAY.test(code)).map(({ path }) => path);
  expect(readers).toEqual([OWNER]);
});
