import { expect, test } from "bun:test";
import {
  cleaned,
  type Item,
  isReady,
  itemChanges,
  itemProblems,
  moveItem,
  NOTE_LIMIT,
  newItem,
  orderChanged,
  sameItems,
  TITLE_LIMIT,
} from "./itemEdits";

const item = (id: string, over?: Partial<Item>): Item => ({
  ...newItem(id),
  title: `Item ${id}`,
  ...over,
});
const LIST = [item("a"), item("b"), item("c")];
const ids = (items: readonly Item[]) => items.map(({ id }) => id).join("");
const day = (iso: string) => `<${iso}>`;

test("spaces a traveller never sees are no change", () => {
  const typed = [{ ...LIST[0], note: "  ", title: "  Item   a " }, LIST[1], LIST[2]];
  expect(sameItems(typed, LIST)).toBe(true);
  expect(cleaned(typed)[0]).toEqual(LIST[0]);
  expect(sameItems([item("a", { kind: "citius" }), LIST[1], LIST[2]], LIST)).toBe(false);
  expect(sameItems([LIST[1], LIST[0], LIST[2]], LIST)).toBe(false);
});

test("an item moves one place, and stops at the ends", () => {
  expect(ids(moveItem(LIST, "b", -1))).toBe("bac");
  expect(ids(moveItem(LIST, "b", 1))).toBe("acb");
  expect(ids(moveItem(LIST, "a", -1))).toBe("abc");
  expect(ids(moveItem(LIST, "c", 1))).toBe("abc");
  expect(ids(moveItem(LIST, "gone", 1))).toBe("abc");
});

test("a name is needed, and what is too long says by how much", () => {
  expect(itemProblems(item("a", { title: "  " }))["title-a"]).toBe("Give the item a name.");
  const long = item("a", { note: "n".repeat(NOTE_LIMIT + 2), title: "t".repeat(TITLE_LIMIT + 1) });
  expect(itemProblems(long)).toEqual({
    "note-a": "This is 2 characters too long.",
    "title-a": "This is 1 character too long.",
  });
  expect(isReady(item("a", { title: "t".repeat(TITLE_LIMIT) }))).toBe(true);
});

test("publishing says what is different, item by item", () => {
  const now = [
    item("a", { dueDate: "2026-12-30", kind: "citius", note: "Bring it", title: "Other" }),
    item("b"),
    item("d"),
  ];
  expect(itemChanges(LIST, now, day)).toEqual([
    {
      id: "a",
      lines: [
        "Was called “Item a”.",
        "Citius confirms it from now on. Ticks travellers made no longer count.",
        "Due <2026-12-30>, was no date.",
        "The note changed.",
      ],
      title: "Other",
    },
    { id: "d", lines: ["New."], title: "Item d" },
    {
      id: "c",
      lines: ["Taken off the list. What was ticked is kept, in case it comes back."],
      title: "Item c",
    },
  ]);
  expect(itemChanges(LIST, LIST, day)).toEqual([]);
});

test("a new or a removed item is not another order", () => {
  expect(orderChanged(LIST, [item("new"), LIST[0], LIST[2]])).toBe(false);
  expect(orderChanged(LIST, [LIST[2], LIST[0]])).toBe(true);
});
