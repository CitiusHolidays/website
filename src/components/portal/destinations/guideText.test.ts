import { expect, test } from "bun:test";
import { cleanDestinationGuide, type DestinationGuideContent } from "@convex/lib/destinationGuide";
import {
  bodyField,
  contentOf,
  differingParts,
  type GuideText,
  guideProblems,
  LIMITS,
  lineField,
  matchesHelp,
  publishChanges,
  readableContent,
  type SectionKind,
  sectionSummary,
  textOf,
  visaField,
  visaSummary,
  withAdded,
  withParts,
} from "./guideText";

const BLANK: DestinationGuideContent = { intro: "", matches: [], sections: [], title: "Kyoto" };
const line = (first: string, second: string, key = "l") => ({ first, key, second });
const withSection = (
  kind: SectionKind,
  change: Partial<GuideText["sections"][number]>,
  text = textOf(BLANK)
): GuideText => ({
  ...text,
  sections: text.sections.map((section) =>
    section.kind === kind ? { ...section, ...change } : section
  ),
});
const messages = (text: GuideText) =>
  guideProblems(text).map(({ field, message }) => [field, message]);

test("half a pair is named at the field that is empty, and a whole one is fine", () => {
  const words = [line("Thank you", "Arigato", "a"), line("Hello", " ", "b"), line("", "Hai", "c")];
  expect(messages(withSection("usefulWords", { lines: words }))).toEqual([
    [lineField("b", "second"), '"Hello" in "Useful words" needs the local word beside it'],
    [lineField("c", "first"), '"Hai" in "Useful words" needs a name beside it'],
  ]);
  const numbers = [line("Police", "", "a"), line("Fire", "one", "b"), line("", "", "c")];
  expect(messages(withSection("emergencyNumbers", { lines: numbers }))).toEqual([
    [lineField("a", "second"), '"Police" in "Emergency numbers" needs a phone number'],
    [lineField("b", "second"), expect.stringContaining('The number for "Fire" cannot be called.')],
  ]);
});

test("a map text without a place is refused here, because the server would drop it", () => {
  const text = withSection("places", { lines: [line("", "Kinkaku-ji")] });
  expect(cleanDestinationGuide(contentOf(text)).sections).toEqual([]);
  expect(messages(text)).toEqual([
    [lineField("l", "first"), '"Kinkaku-ji" needs a name beside it'],
  ]);
});

test("the limits shown are the server's own", () => {
  const long = (length: number) => "a".repeat(length);
  const at = withSection(
    "money",
    { body: long(LIMITS.body) },
    { ...textOf(BLANK), intro: long(LIMITS.intro) }
  );
  expect(messages(at)).toEqual([]);
  const over = withSection(
    "money",
    { body: long(LIMITS.body + 1) },
    { ...at, intro: long(LIMITS.intro + 1) }
  );
  expect(messages(over).map(([field]) => field)).toEqual(["intro", bodyField("money")]);
  const many = (count: number) =>
    Array.from({ length: count }, (_, index) => line(`n${index}`, "11", `k${index}`));
  const kept = (kind: SectionKind, count: number) =>
    cleanDestinationGuide(contentOf(withSection(kind, { lines: many(count) }))).sections[0];
  expect(kept("usefulWords", LIMITS.rows).rows).toHaveLength(LIMITS.rows);
  expect(() => kept("usefulWords", LIMITS.rows + 1)).toThrow("holds up to 30 pairs");
  expect(kept("places", LIMITS.places + 1).places).toHaveLength(LIMITS.places);
  const matches = Array.from({ length: LIMITS.matches + 1 }, (_, index) => `place ${index}`);
  expect(cleanDestinationGuide({ ...BLANK, matches }).matches).toHaveLength(LIMITS.matches);
});

test("a word still being typed counts, once, whatever its letters", () => {
  expect(withAdded({ adding: " Gion, KYOTO , gion", matches: ["kyoto"] })).toEqual([
    "kyoto",
    "Gion",
  ]);
});

test("what the server tidies away is no change", () => {
  const stored = textOf({ ...BLANK, intro: "Temples", matches: ["gion"] });
  const typed = withSection(
    "places",
    { lines: [line("", "")] },
    { ...stored, adding: "Gion", intro: "Temples  " }
  );
  expect(differingParts(typed, stored)).toEqual([]);
  expect(differingParts({ ...typed, intro: "Shrines" }, stored)).toEqual(["intro"]);
});

test("the phone leaves out what is only half written", () => {
  const lines = [line("Thank you", "Arigato", "a"), line("Hello", "", "b")];
  const { sections } = readableContent(withSection("usefulWords", { lines }));
  expect(sections).toMatchObject([
    { body: "", kind: "usefulWords", rows: [{ label: "Thank you", value: "Arigato" }] },
  ]);
});

test("publishing names what changes, what is new, what goes and what only the office sees", () => {
  const before = textOf({
    ...BLANK,
    intro: "Temples",
    sections: [{ body: "Cash", kind: "money", title: "Money" }],
  });
  const after = withSection(
    "food",
    { body: "Tofu" },
    withSection("money", { body: "" }, { ...before, intro: "Shrines", matches: ["gion"] })
  );
  expect(publishChanges(before, after)).toEqual({
    added: ["Food"],
    changed: ["Introduction"],
    gone: ["Money"],
    office: ["Suggest it for trips to"],
  });
});

test("a closed section and the places say what they hold", () => {
  const [section] = textOf(BLANK).sections;
  const summary = (kind: SectionKind, body: string, ...lines: ReturnType<typeof line>[]) =>
    sectionSummary({ ...section, body, kind, lines });
  expect(summary("emergencyNumbers", "", line("Police", "112"), line("ambulance", "108"))).toBe(
    "Police 112, ambulance 108"
  );
  expect(summary("usefulWords", "Few.", line("Thank you", "Arigato"))).toBe(
    "Few. · Thank you: Arigato"
  );
  expect(summary("places", "", line("Gion", ""))).toBe("1 place: Gion");
  const text = { ...textOf(BLANK), matches: ["gion"] };
  const trips = [{ clientName: "Himgiri" }];
  expect(matchesHelp(text, { tripCount: 3, trips })).toBe(
    "1 of 20 places. Chosen for 3 trips, one of them Himgiri."
  );
  expect(matchesHelp(text, { moreTrips: true, tripCount: 101, trips })).toBe(
    "1 of 20 places. Chosen for 101 or more trips, one of them Himgiri."
  );
  expect(matchesHelp(text, { tripCount: 1, trips: [] })).toBe("1 of 20 places. Chosen for 1 trip.");
});

const VISA = {
  checkedOn: "2026-06-01",
  checkedWords: "",
  documents: "Paper one\n\n Paper two ",
  forTravellersWith: "A Sampleland passport",
  howLong: "Three sample days",
  whereToApply: "https://visa.example.test",
};

test("the visa part goes to the server and comes back the same, one document on each line", () => {
  const text = { ...textOf(BLANK), visa: VISA };
  const sent = contentOf(text);
  expect(sent.visa?.documents).toEqual(["Paper one", "Paper two"]);
  expect(differingParts(textOf(cleanDestinationGuide(sent)), text)).toEqual([]);
  // Empty is said, never left out: the server keeps the part for an editor that does not know it.
  expect(contentOf(textOf(BLANK)).visa).toBeNull();
  expect(visaSummary(VISA)).toBe(
    "A Sampleland passport · 2 documents · Three sample days · Checked 1 June 2026"
  );
  expect(visaSummary(textOf(BLANK).visa)).toBe("");
});

test("what the server tidies in the visa part is no change, and its lines stay", () => {
  const typed = {
    ...VISA,
    howLong: "Three  sample days ",
    whereToApply: "Online \n\nor at  the desk\n",
  };
  const text = { ...textOf(BLANK), visa: typed };
  const stored = textOf(cleanDestinationGuide(contentOf(text)), text);
  expect(stored.visa.whereToApply).toBe("Online\n\nor at the desk");
  expect(differingParts(stored, text)).toEqual([]);
});

test("the visa part is a part of its own: its faults, its news and another person's version", () => {
  const before = textOf(BLANK);
  const text = { ...before, visa: { ...VISA, whereToApply: "http://visa.example.test" } };
  expect(messages(text)).toEqual([
    [visaField("whereToApply"), "Write a link in full, starting with https://"],
  ]);
  expect(publishChanges(before, text).added).toEqual(["Visa"]);
  expect(publishChanges(text, before).gone).toEqual(["Visa"]);
  expect(withParts(before, text, ["visa"]).visa).toBe(text.visa);
  expect(withParts(text, before, ["intro"]).visa).toBe(text.visa);
});
