import { beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  array,
  assert as assertProperty,
  constantFrom,
  integer,
  oneof,
  property,
  record,
  string,
} from "fast-check";
import { JUNK_TEXT, NASTY_TEXT } from "../../../test-helpers/nastyText";
import { isRuntimeObject, isRuntimeString } from "../runtimeValues";
import { discoverReaders, REPOSITORY, readersIn, type TextReader } from "./discoverReaders";
import {
  ASKS_SOMETHING_ELSE,
  HAS_A_DEFAULT,
  OTHER_ARGUMENTS,
  TAKES_JUNK,
  THROWS,
  TIDIES,
} from "./readerRules";

/**
 * Every reader of outside text, found in the code, against one table of what people and services
 * really send, and against text made up by fast-check. A new reader is tried without a word here.
 */
const HELP = "See docs/BAD_INPUT.md.";
/** Far above what an honest reader takes for 100,000 characters, far below one that backtracks. */
const SLOW_MS = 1500;
const CODE_FAULTS = new Set(["RangeError", "ReferenceError", "SyntaxError", "TypeError"]);
const NOT_A_NUMBER = /\bNaN\b|Invalid Date|Infinity/;

interface Fields {
  readonly [field: string]: Answer;
}
type Answer = boolean | number | string | null | undefined | Fields | readonly Answer[];
type Read = (text: string, ...more: (typeof OTHER_ARGUMENTS)[string]) => Answer;

const readers = discoverReaders();
const textReaders = readers.filter(({ reads }) => reads === "text");
const loadedReaders = new Map<string, Read>();

const keyOf = ({ file, name }: TextReader) => `${file} ${name}`;

beforeAll(async () => {
  await Promise.all(
    textReaders.map(async (reader) => {
      const loaded: Record<string, Read> = await import(join(REPOSITORY, reader.file));
      loadedReaders.set(keyOf(reader), loaded[reader.name]);
    })
  );
});

const EMPTY_WORDS = new Set(["failure", "kind", "matched", "message", "ok"]);

/** An answer without a value: nothing at all, or only the words that say why there is nothing. */
function saysNothing(answer: Answer): boolean {
  if (Array.isArray(answer)) {
    return answer.every(saysNothing);
  }
  if (isRuntimeObject(answer)) {
    return Object.entries(answer).every(
      ([field, value]) => EMPTY_WORDS.has(field) || saysNothing(value)
    );
  }
  return !answer;
}

/** The text handed back as a key, in parts: what it names is looked up afterwards, and may not exist. */
const isOnlyAKey = (answer: Answer, text: string) =>
  isRuntimeObject(answer) && !Array.isArray(answer) && "key" in answer && answer.key === text;

/** The answer, or what is wrong with the way it came. */
function ask(reader: TextReader, text: string): { answer?: Answer; fault?: string } {
  const read = loadedReaders.get(keyOf(reader));
  const started = performance.now();
  try {
    const answer = read?.(text, ...(OTHER_ARGUMENTS[reader.name] ?? []));
    const took = performance.now() - started;
    return took > SLOW_MS
      ? { fault: `took ${Math.round(took)} ms: bound the length first, or mend the pattern` }
      : { answer };
  } catch (error) {
    const name = error instanceof Error ? error.name : "an unknown error";
    return CODE_FAULTS.has(name) && THROWS[reader.name] !== name
      ? { fault: `threw ${name}: ${error instanceof Error ? error.message : ""}` }
      : {};
  }
}

const mayAnswer = (name: string) =>
  name in TIDIES || name in HAS_A_DEFAULT || name in ASKS_SOMETHING_ELSE;

describe("Readers of outside text", () => {
  test("Are found in the code, and each can be tried", () => {
    expect(textReaders.length).toBeGreaterThan(70);
    const untried = textReaders
      .filter(({ moreArguments, name }) => moreArguments > (OTHER_ARGUMENTS[name]?.length ?? 0))
      .map(keyOf);
    expect(
      untried,
      `These readers need more than the text. Say what else to give them in OTHER_ARGUMENTS (src/lib/textReaders/readerRules.ts). ${HELP}`
    ).toEqual([]);
  });

  test("Nothing in the rules is about a reader that is gone", () => {
    const names = new Set(textReaders.map(({ name }) => name));
    const listed = [
      ASKS_SOMETHING_ELSE,
      HAS_A_DEFAULT,
      OTHER_ARGUMENTS,
      TAKES_JUNK,
      THROWS,
      TIDIES,
    ].flatMap(Object.keys);
    expect(listed.filter((name) => !names.has(name))).toEqual([]);
  });

  test.each(textReaders.map((reader) => [keyOf(reader), reader] as const))("%s", (_, reader) => {
    const problems = Object.entries(NASTY_TEXT).flatMap(([what, text]) => {
      const { answer, fault } = ask(reader, text);
      if (fault) {
        return [`${what}: ${fault}`];
      }
      const said = isRuntimeString(answer) ? "" : String(JSON.stringify(answer));
      if (NOT_A_NUMBER.test(said)) {
        return [`${what}: answered ${said}, which is no value`];
      }
      const known = TAKES_JUNK[reader.name]?.junk.includes(what);
      return what in JUNK_TEXT &&
        !(known || mayAnswer(reader.name) || saysNothing(answer) || isOnlyAKey(answer, text))
        ? [`${what}: took it for the value ${JSON.stringify(answer)?.slice(0, 80)}`]
        : [];
    });
    expect(
      problems,
      `Read dates with calendarDayMs or instantMs (convex/crm/referenceTimePolicy.ts) and phone numbers with convex/lib/phoneNumber.ts, and answer null for the rest. A reader that only tidies text belongs in TIDIES (src/lib/textReaders/readerRules.ts). ${HELP}`
    ).toEqual([]);
  });

  test("A known fault that is mended leaves the list", () => {
    const mended = textReaders.flatMap((reader) =>
      (TAKES_JUNK[reader.name]?.junk ?? []).flatMap((what) => {
        const text = Object.entries(JUNK_TEXT).find(([name]) => name === what)?.[1] ?? "";
        return saysNothing(ask(reader, text).answer) ? [`${reader.name}: ${what}`] : [];
      })
    );
    expect(mended, "Well done. Take these out of TAKES_JUNK in readerRules.ts.").toEqual([]);
  });

  test("Text that was tidied once stays as it is", () => {
    const tidiers = textReaders.filter(({ name }) => name in TIDIES);
    const changed = tidiers.flatMap((reader) =>
      Object.entries(NASTY_TEXT).flatMap(([what, text]) => {
        const once = ask(reader, text).answer;
        return isRuntimeString(once) && ask(reader, once).answer !== once
          ? [`${keyOf(reader)}: ${what}`]
          : [];
      })
    );
    expect(changed).toEqual([]);
  });
});

/** Pieces of real values, so that made-up text comes close to a date, a number or a passport line. */
const PIECES = [
  "<",
  "-",
  "/",
  ".",
  " ",
  "\u00a0",
  "0",
  "9",
  "31",
  "02",
  "2030",
  "IND",
  "P<",
  "+91",
];
const nearlyRight = array(
  oneof(constantFrom(...PIECES), string({ maxLength: 3, unit: "binary" })),
  {
    maxLength: 24,
  }
).map((pieces) => pieces.join(""));

/** The same text on every run: FC_SEED tries others. A failure prints the seed and the path. */
const SEED = Number(process.env.FC_SEED ?? 20_261_231);
const RUNS = Number(process.env.FC_RUNS ?? 60);

test("No reader breaks on made-up text that is nearly right", () => {
  assertProperty(
    property(constantFrom(...textReaders), nearlyRight, (reader, text) => {
      const { fault } = ask(reader, text);
      if (fault) {
        throw new Error(`${keyOf(reader)} ${fault}`);
      }
    }),
    { numRuns: RUNS * 50, seed: SEED }
  );
});

const two = (value: number) => String(value).padStart(2, "0");
const DATE_READER = /Date/;
const ISO_DAY = /\d{4}-\d\d-\d\d/g;
const dateReaders = textReaders.filter(
  ({ name }) => DATE_READER.test(name) && !(name in TAKES_JUNK)
);

test("A reader of dates gives the day that is written, or none, and never another", () => {
  assertProperty(
    property(
      constantFrom(...dateReaders),
      record({
        day: integer({ max: 31, min: 1 }),
        month: integer({ max: 12, min: 1 }),
        year: integer({ max: 2060, min: 1940 }),
      }),
      constantFrom("iso", "day first", "dots", "with a time"),
      (reader, { day, month, year }, form) => {
        const iso = `${year}-${two(month)}-${two(day)}`;
        const text = {
          "day first": `${two(day)}/${two(month)}/${year}`,
          dots: `${two(day)}.${two(month)}.${year}`,
          iso,
          "with a time": `${iso}T12:00:00Z`,
        }[form];
        const days = JSON.stringify(ask(reader, text).answer ?? null).match(ISO_DAY) ?? [];
        const other = days.find((found) => found !== iso);
        if (other) {
          throw new Error(`${keyOf(reader)} read ${text} as ${other}. ${HELP}`);
        }
      }
    ),
    { numRuns: RUNS * 20, seed: SEED }
  );
});

test("Discovery sees a new reader, and what it needs", () => {
  const source = `
    export function parseThing(raw: string, now: number) { return raw; }
    export const readOther = (text: string | null) => text;
    export function formatThing(value: string) { return value; }
    export async function readLater(text: string) { return text; }
    function parseHidden(raw: string) { return raw; }`;
  expect(readersIn("made-up.ts", source)).toEqual([
    { file: "made-up.ts", moreArguments: 1, name: "parseThing", reads: "text" },
    { file: "made-up.ts", moreArguments: 0, name: "readOther", reads: "text" },
  ]);
});
