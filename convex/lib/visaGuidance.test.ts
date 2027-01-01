import { expect, test } from "bun:test";
import {
  cleanVisa,
  linkPieces,
  sameVisaWords,
  visaCheckAge,
  visaForTravellers,
  visaProblems,
  visaPublishProblems,
  visaSource,
  withChecker,
} from "./visaGuidance";

// Made-up words throughout. None of it is about a real country or its rules.

const VISA = {
  checkedOn: "2026-06-01",
  documents: ["Paper one", "Paper two"],
  forTravellersWith: "A Sampleland passport",
  howLong: "Three sample days",
  whereToApply: "At https://visa.example.test/apply.",
};
const fields = (change: Partial<typeof VISA>) =>
  visaProblems({ ...VISA, ...change }).map(({ field }) => field);

test("is trimmed, without blank lines, and is nothing when nothing is written", () => {
  expect(
    cleanVisa({ ...VISA, documents: [" Paper  one ", "", " "], howLong: " Three\nsample days " })
  ).toEqual({ ...VISA, documents: ["Paper one"], howLong: "Three sample days" });
  const blank = { checkedOn: "", documents: [" "], forTravellersWith: "", howLong: "" };
  expect(cleanVisa({ ...blank, whereToApply: " " })).toBeUndefined();
  expect(cleanVisa(null)).toBeUndefined();
});

test("the day is a real one, not to come, and stands for something written", () => {
  expect(fields({})).toEqual([]);
  expect(fields({ checkedOn: "" })).toEqual([]);
  expect(fields({ checkedOn: "2026-02-31" })).toEqual(["checkedOn"]);
  expect(fields({ checkedOn: "2999-01-01" })).toEqual(["checkedOn"]);
  const alone = { documents: [], forTravellersWith: "", howLong: "", whereToApply: "" };
  expect(fields(alone)).toEqual(["checkedOn"]);
});

test("only whole https links are taken, in any field", () => {
  for (const link of [
    "http://visa.example.test",
    "www.visa.example.test",
    "ftp://visa.example.test",
    "javascript://visa.example.test",
    "https://staff:word@visa.example.test",
    "https://visa",
  ]) {
    expect(fields({ whereToApply: `Online at ${link}` })).toEqual(["whereToApply"]);
    expect(fields({ documents: ["Paper one", `Form from ${link}`] })).toEqual(["documents"]);
  }
  expect(fields({ whereToApply: "https://www.visa.example.test/a?next=http" })).toEqual([]);
  expect(() => cleanVisa({ ...VISA, howLong: "See http://visa.example.test" })).toThrow("https://");
});

test("a link is the address alone, without the words and marks around it", () => {
  const pieces = linkPieces("At (https://visa.example.test/apply), or http://old.example.test.");
  expect(pieces.map(({ href, text }) => [text, href])).toEqual([
    ["At (", null],
    ["https://visa.example.test/apply", "https://visa.example.test/apply"],
    ["), or http://old.example.test.", null],
  ]);
});

test("too much is refused at its field", () => {
  expect(fields({ howLong: "a".repeat(121) })).toEqual(["howLong"]);
  expect(fields({ documents: Array.from({ length: 31 }, (_, at) => `Paper ${at}`) })).toEqual([
    "documents",
  ]);
});

test("whoever changes the day checked it; whoever changes a word did not", () => {
  const first = withChecker(VISA, undefined, "Asha");
  expect(first?.checkedBy).toBe("Asha");
  expect(withChecker({ ...VISA, howLong: "Four" }, first, "Ravi")?.checkedBy).toBe("Asha");
  expect(withChecker({ ...VISA, checkedOn: "2026-06-02" }, first, "Ravi")?.checkedBy).toBe("Ravi");
  expect(withChecker({ ...VISA, checkedOn: "" }, first, "Ravi")).not.toHaveProperty("checkedBy");
});

test("publishing needs the passport and the day, and nothing of a part that is empty", () => {
  const missing = (change: Partial<typeof VISA>) =>
    visaPublishProblems({ ...VISA, ...change }).map(({ field }) => field);
  expect(missing({})).toEqual([]);
  expect(missing({ forTravellersWith: " " })).toEqual(["forTravellersWith"]);
  expect(missing({ checkedOn: "", forTravellersWith: "" })).toEqual([
    "forTravellersWith",
    "checkedOn",
  ]);
  expect(visaPublishProblems(null)).toEqual([]);
});

test("the same words on another day are the same words", () => {
  expect(sameVisaWords(VISA, { ...VISA, checkedOn: "", howLong: " Three sample  days" })).toBe(
    true
  );
  expect(sameVisaWords(VISA, { ...VISA, howLong: "Four" })).toBe(false);
});

test("travellers get nothing without a passport or a day, and never a name", () => {
  expect(visaForTravellers({ ...VISA, forTravellersWith: "" })).toBeUndefined();
  expect(visaForTravellers({ ...VISA, checkedOn: "" })).toBeUndefined();
  expect(visaForTravellers(undefined)).toBeUndefined();
  expect(visaForTravellers({ ...VISA, checkedBy: "Asha" })).toEqual({
    ...VISA,
    notice: "The embassy decides who gets a visa, and its rules can change.",
    writtenBy: "Citius visa desk",
  });
  expect(visaSource(VISA.checkedOn)).toBe(
    "Written by the Citius visa desk. Last checked 1 June 2026."
  );
});

test("a check is old from the 91st day", () => {
  expect(visaCheckAge("2026-06-01", "2026-08-30")).toBeNull();
  expect(visaCheckAge("2026-06-01", "2026-08-31")).toBe(91);
});
