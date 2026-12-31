import { expect, test } from "bun:test";
import { array, assert as assertRule, constantFrom, integer, property, record } from "fast-check";
import { extractPassportName, mrzCheckDigit } from "./passportNameExtraction";

/**
 * The two lines at the foot of a passport, with their check digits, for every made-up holder. All "<"
 * and all "0" once passed the check digits, and ticked a person's row on their own. See
 * docs/BAD_INPUT.md; FC_SEED repeats a failure.
 */
const settings = {
  numRuns: Number(process.env.FC_RUNS ?? 500),
  seed: Number(process.env.FC_SEED ?? 20_261_231),
};
const LETTERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const EVERY_CHARACTER = [...LETTERS, ..."0123456789<"];
const DIGITS = [..."0123456789"];

const word = array(constantFrom(...LETTERS), { maxLength: 9, minLength: 2 }).map((letters) =>
  letters.join("")
);
const two = (value: number) => String(value).padStart(2, "0");
const day = record({
  day: integer({ max: 28, min: 1 }),
  month: integer({ max: 12, min: 1 }),
  year: integer({ max: 99, min: 0 }),
}).map((date) => two(date.year) + two(date.month) + two(date.day));
const holder = record({
  birth: day,
  expiry: day,
  given: word,
  number: integer({ max: 9_999_999, min: 1 }).map((value) => `Z${String(value).padStart(7, "0")}<`),
  surname: word,
});

const lineOne = ({ given, surname }: { given: string; surname: string }) =>
  `P<IND${surname}<<${given}`.padEnd(44, "<");

function lineTwo({ birth, expiry, number }: { birth: string; expiry: string; number: string }) {
  const checked = (field: string) => `${field}${mrzCheckDigit(field)}`;
  const start = `${checked(number)}IND${checked(birth)}F${checked(expiry)}${"<".repeat(14)}0`;
  const whole = start.slice(0, 10) + start.slice(13, 20) + start.slice(21, 43);
  return start + mrzCheckDigit(whole);
}

function isChecked(one: string, other: string) {
  const answer = extractPassportName(`${one}\n${other}`);
  return answer.ok && answer.mrzChecksumValid;
}

test("A right passport is read and its check digits hold", () => {
  assertRule(
    property(holder, (person) => {
      const answer = extractPassportName(`${lineOne(person)}\n${lineTwo(person)}`);
      expect(answer).toMatchObject({ mrzChecksumValid: true, ok: true });
    }),
    settings
  );
});

test("A second line of one character never counts as checked", () => {
  const person = { given: "ASHA", surname: "VERMA" };
  const taken = EVERY_CHARACTER.filter((character) =>
    isChecked(lineOne(person), character.repeat(44))
  );
  expect(taken).toEqual([]);
});

/** Where the number, the birth date and the expiry date hold a digit in line two. */
const DIGIT_PLACES = [1, 2, 3, 4, 5, 6, 7, 13, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 26];

test("One digit read wrong is noticed, wherever it is", () => {
  assertRule(
    property(
      holder,
      constantFrom(...DIGIT_PLACES),
      constantFrom(...DIGITS),
      (person, place, digit) => {
        const right = lineTwo(person);
        const wrong = right.slice(0, place) + digit + right.slice(place + 1);
        return wrong === right || !isChecked(lineOne(person), wrong);
      }
    ),
    settings
  );
});
