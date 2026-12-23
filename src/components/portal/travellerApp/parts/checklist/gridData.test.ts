import { expect, test } from "bun:test";
import {
  ALL_GROUPS,
  canSet,
  countsOf,
  forMany,
  groupsOf,
  heldList,
  inParts,
  inSentence,
  joined,
  listed,
  NO_GROUP,
  stateWords,
  type TravellerId,
} from "./gridData";
import { DOCUMENT_ITEMS, type Item, newItem } from "./itemEdits";

// SAFETY: a test's id; the page hands ids on and never reads them.
const id = (name: string) => name as TravellerId;
const placed = (name: string, behind: number, groupCode: string | null = null) => ({
  behind,
  groupCode,
  travellerId: id(name),
});
const TRIP = [placed("a", 2, "SRI-B"), placed("b", 1), placed("c", 0, "SRI-A"), placed("d", 0)];
const TODAY = "2026-12-22";
const due = (dueDate: string | null, over?: Partial<Item>): Item => ({
  ...newItem("photo"),
  dueDate,
  ...over,
});

test("groups come by name, travellers without one last", () => {
  expect(groupsOf(TRIP)).toEqual(["SRI-A", "SRI-B", NO_GROUP]);
  expect(groupsOf([placed("a", 0)])).toEqual([NO_GROUP]);
});

test("a group's totals and list are its own, those without a group too", () => {
  expect(countsOf(TRIP, ALL_GROUPS)).toEqual({ behind: 2, everyone: 4 });
  expect(countsOf(TRIP, "SRI-A")).toEqual({ behind: 0, everyone: 1 });
  expect(countsOf(TRIP, NO_GROUP)).toEqual({ behind: 1, everyone: 2 });
  expect(listed(TRIP, "behind", ALL_GROUPS)).toEqual([id("a"), id("b")]);
  expect(listed(TRIP, "everyone", NO_GROUP)).toEqual([id("b"), id("d")]);
});

test("the held order stays, without those who left, and says when the server's is another", () => {
  const held = [id("b"), id("gone"), id("a")];
  const same = heldList({ held, most: 1, now: [id("b"), id("a")] }, TRIP);
  expect(same.ids).toEqual([id("b"), id("a")]);
  expect(same.shown).toEqual([id("b")]);
  expect(same.moved).toBe(false);
  expect(heldList({ held, most: 9, now: [id("a"), id("b")] }, TRIP).moved).toBe(true);
  expect(heldList({ held, most: 9, now: [id("b")] }, TRIP).moved).toBe(true);
});

test("parts are full until the last", () => {
  expect(inParts([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  expect(inParts([], 2)).toEqual([]);
});

test("late begins the day after it was due; a document says what is missing", () => {
  expect(stateWords(due("2026-12-21"), "todo", TODAY)).toBe("Late");
  expect(stateWords(due(TODAY), "todo", TODAY)).toBe("To do");
  expect(stateWords(due(null), "todo", TODAY)).toBe("To do");
  expect(stateWords(due("2026-12-21"), "done", TODAY)).toBe("Done");
  expect(stateWords(due("2026-12-21"), "not_needed", TODAY)).toBe("Not needed");
  const words = DOCUMENT_ITEMS.map((item) => stateWords(item, "todo", TODAY));
  expect(words).toEqual(["No passport", "No visa", "No ticket"]);
});

test("a document is never set by hand, and only Citius's items are set for many", () => {
  const citius = due(null, { kind: "citius" });
  expect(DOCUMENT_ITEMS.some(canSet)).toBe(false);
  expect(DOCUMENT_ITEMS.some(forMany)).toBe(false);
  expect([canSet(citius), forMany(citius)]).toEqual([true, true]);
  expect([canSet(due(null)), forMany(due(null))]).toEqual([true, false]);
});

test("names read well inside a sentence", () => {
  expect(["Trip briefing", "ID card", "Émigré form", ""].map(inSentence)).toEqual([
    "trip briefing",
    "ID card",
    "émigré form",
    "",
  ]);
  expect([[], ["a"], ["a", "b"], ["a", "b", "c"]].map(joined)).toEqual([
    "",
    "a",
    "a and b",
    "a, b and c",
  ]);
});
