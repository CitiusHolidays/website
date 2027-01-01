import { expect, test } from "bun:test";
import {
  changedSinceCheck,
  cleanVisa,
  linkPieces,
  visaCheckAge,
  visaForTravellers,
  visaProblems,
  visaPublishProblems,
  visaSource,
  visaWords,
  withCheck,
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

test("a link ends where a Hindi sentence does, also a bare address", () => {
  const hrefs = (text: string) => linkPieces(text).flatMap(({ href }) => href ?? []);
  expect(hrefs("आवेदन पत्र: https://visa.example.test/form।")).toEqual([
    "https://visa.example.test/form",
  ]);
  expect(hrefs("https://visa.example.test। फिर https://visa.example.test/b॥")).toEqual([
    "https://visa.example.test",
    "https://visa.example.test/b",
  ]);
  expect(fields({ whereToApply: "यहाँ: https://visa.example.test।" })).toEqual([]);
});

test("a link keeps its own brackets and the address inside it, and a comma parts two", () => {
  const hrefs = (text: string) => linkPieces(text).flatMap(({ href }) => href ?? []);
  expect(hrefs("See (https://visa.example.test/Visa_(form)).")).toEqual([
    "https://visa.example.test/Visa_(form)",
  ]);
  expect(hrefs("https://a.example.test/x,https://b.example.test/y")).toEqual([
    "https://a.example.test/x",
    "https://b.example.test/y",
  ]);
  for (const link of [
    "https://visa.example.test/go?to=http://old.example.test/a",
    "https://visa.example.test/go?to=www.old.example.test",
  ]) {
    expect(fields({ whereToApply: link })).toEqual([]);
    expect(hrefs(link)).toEqual([link]);
  }
  for (const second of ["http://b.example.test", "www.b.example.test"]) {
    expect(fields({ whereToApply: `https://a.example.test,${second}` })).toEqual(["whereToApply"]);
  }
});

test("Where to apply keeps its lines", () => {
  const whereToApply = " Online \r\n\nor  at the desk\n";
  expect(cleanVisa({ ...VISA, whereToApply })?.whereToApply).toBe("Online\n\nor at the desk");
});

test("the day belongs to the words it was put in for, and to who put it in", () => {
  const first = withCheck(VISA, {}, "Asha");
  expect(first).toMatchObject({ checkedBy: "Asha", checkedWords: visaWords(VISA) });
  // Other words under the same day: still Asha's check, and still of the first words.
  const reworded = withCheck({ ...VISA, howLong: "Four" }, { draft: first }, "Ravi");
  expect(reworded).toMatchObject({ checkedBy: "Asha", checkedWords: visaWords(VISA) });
  expect(reworded && changedSinceCheck(reworded)).toBe(true);
  // The same day put in again for the new words.
  const words = { ...VISA, howLong: "Four" };
  const again = { ...words, checkedWords: visaWords(words) };
  const checked = withCheck(again, { draft: reworded }, "Ravi");
  expect(checked?.checkedBy).toBe("Ravi");
  expect(checked && changedSinceCheck(checked)).toBe(false);
  const later = withCheck({ ...VISA, checkedOn: "2026-06-02" }, { draft: first }, "Ravi");
  expect(later?.checkedBy).toBe("Ravi");
  // The day of the published text put back is the check travellers read already.
  expect(withCheck(VISA, { draft: later, published: first }, "Meera")).toEqual(first);
  expect(withCheck({ ...VISA, checkedOn: "" }, { draft: first }, "Ravi")).not.toHaveProperty(
    "checkedBy"
  );
});

test("a part saved without the words of its check takes the words it had", () => {
  const saved = { ...VISA, checkedBy: "Asha" };
  const reworded = withCheck({ ...VISA, howLong: "Four" }, { draft: saved }, "Ravi");
  expect(reworded).toMatchObject({ checkedBy: "Asha", checkedWords: visaWords(VISA) });
  expect(reworded && changedSinceCheck(reworded)).toBe(true);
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
