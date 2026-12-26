import { expect, test } from "bun:test";
import { ConvexError } from "convex/values";
import { counted, doneOf, itemLine, refusedWords, shortLine } from "./checklistWords";
import { DOCUMENT_ITEMS, type Item, newItem } from "./itemEdits";
import { phoneGroups } from "./phoneList";

const PHOTO: Item = { ...newItem("photo"), dueDate: "2026-12-18", title: "Photo ID" };
const COVER: Item = { ...newItem("cover"), kind: "citius", title: "Insurance" };

test("numbers read as people write them", () => {
  expect(counted(1, "traveller")).toBe("1 traveller");
  expect(counted(1200, "traveller")).toBe("1,200 travellers");
  expect(doneOf(800, 2000)).toBe("800 of 2,000");
  expect(doneOf(0, 0)).toBe("Not needed");
});

test("a line says who does it and by when", () => {
  expect(shortLine(PHOTO)).toBe("Due 18/12");
  expect(itemLine(PHOTO)).toStartWith("Traveller ticks, due ");
  expect(shortLine(COVER)).toBe("Citius confirms");
  expect(shortLine(DOCUMENT_ITEMS[0])).toBe("From the CRM");
});

test("the server's own sentence is shown, and never a bare code", () => {
  expect(refusedWords(new ConvexError("Ask for up to 500 travellers"))).toContain("up to 500");
  expect(refusedWords(new ConvexError("FORBIDDEN"))).toBe(
    "You can no longer change this trip's checklist."
  );
  expect(refusedWords(new Error("socket"))).toBe("Something went wrong on the way. Try again.");
});

test("the phone lists the traveller's own items first, and none without a name", () => {
  const groups = phoneGroups(
    [COVER, { ...PHOTO, note: "Both sides" }, newItem("empty")],
    new Map([["cover", { state: "done", updatedAt: null }]])
  );
  expect(groups).toEqual([
    {
      heading: "For you to do",
      items: [{ detail: "By 18 Dec. Both sides", done: false, id: "photo", title: "Photo ID" }],
    },
    {
      heading: "Citius does these",
      items: [{ detail: "Done", done: true, id: "cover", title: "Insurance" }],
    },
  ]);
});
