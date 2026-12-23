import { describe, expect, test } from "bun:test";
import type { Doc } from "../_generated/dataModel";
import {
  type ChecklistItem,
  type ChecklistState,
  cleanChecklistItems,
  DEFAULT_CHECKLIST_ITEMS,
  isBehind,
  itemState,
  MAX_CHECKLIST_ITEMS,
} from "./travellerChecklist";

const nothing = {
  passportStatus: null,
  ticketStatus: null,
  visaRequired: true,
  visaStatus: null,
};
const byId = (id: string) => {
  const item = DEFAULT_CHECKLIST_ITEMS.find((row) => row.id === id);
  if (!item) {
    throw new Error(`No default item ${id}`);
  }
  return item;
};
const own: ChecklistItem = {
  dueDate: null,
  id: "forms",
  kind: "traveller",
  note: null,
  title: "Forms",
};

// Typed by the stored unions, so a new status does not compile until someone decides what it means.
const VISA = {
  "Appointment Scheduled": "todo",
  Approved: "done",
  Awaiting: "todo",
  "Checklist Shared": "todo",
  "Documents Pending": "todo",
  "Documents Verified": "todo",
  "Not Required": "not_needed",
  "Not Started": "todo",
  "Re-applied": "todo",
  Rejected: "todo",
  Submitted: "todo",
} satisfies Record<Doc<"travellers">["visaStatus"], ChecklistState>;
const TICKET = {
  Cancelled: "todo",
  Issued: "done",
  "Name Change Required": "todo",
  "Pending Issue": "todo",
  "Refund Pending": "todo",
  Refunded: "todo",
  "Reissue Required": "todo",
} satisfies Record<Doc<"travellers">["ticketStatus"], ChecklistState>;

describe("document items follow the traveller's record", () => {
  test.each(Object.entries(VISA))("visa %s is %s", (visaStatus, state) => {
    expect(itemState(byId("visa"), { ...nothing, visaStatus }, undefined).state).toBe(state);
    expect(
      itemState(byId("visa"), { ...nothing, visaRequired: false, visaStatus }, undefined).state
    ).toBe("not_needed");
  });

  test.each(Object.entries(TICKET))("ticket %s is %s", (ticketStatus, state) => {
    expect(itemState(byId("tickets"), { ...nothing, ticketStatus }, undefined).state).toBe(state);
  });

  test.each([
    ["Received", "done"],
    ["Pending", "todo"],
    [null, "todo"],
  ] as const)("passport %s is %s", (passportStatus, state) => {
    expect(itemState(byId("passport"), { ...nothing, passportStatus }, undefined).state).toBe(
      state
    );
  });

  test("a stored state never answers for a document", () => {
    const stored = { itemId: "visa", setBy: "staff", state: "done", updatedAt: 1 } as const;
    expect(itemState(byId("visa"), nothing, stored)).toEqual({ state: "todo", updatedAt: null });
  });
});

const REFUSED: [string, ChecklistItem[], string][] = [
  ["no name", [{ ...own, title: " " }], "name"],
  ["a date that is not real", [{ ...own, dueDate: "2026-02-30" }], "valid due date"],
  ["two items with one id", [own, own], "same id"],
  ["an id that is not one", [{ ...own, id: "a b" }], "same id"],
  ["visa twice", [byId("visa"), { ...byId("visa"), id: "visa-2" }], "once"],
  ["a passport travellers tick", [{ ...byId("passport"), kind: "traveller" }], "cannot tick"],
  ["a long note", [{ ...own, note: "x".repeat(301) }], "300"],
  [
    "too many items",
    Array.from({ length: MAX_CHECKLIST_ITEMS + 1 }, (_, i) => ({ ...own, id: `i${i}` })),
    "up to 12",
  ],
];

describe("behind", () => {
  test.each([
    ["2026-11-30", true],
    [null, true],
    ["2026-12-01", false],
    ["2026-12-02", false],
    ["2027-01-01", false],
  ])("an item due %p, not done on 2026-12-01: %p", (dueDate, behind) => {
    const today = "2026-12-01";
    expect(isBehind({ dueDate }, "todo", today)).toBe(behind);
    expect(isBehind({ dueDate }, "done", today)).toBe(false);
    expect(isBehind({ dueDate }, "not_needed", today)).toBe(false);
  });
});

describe("the list staff write", () => {
  test("is trimmed, and keeps its order", () => {
    expect(
      cleanChecklistItems([
        { ...own, dueDate: " 2026-12-08 ", note: "  Bring   both  ", title: " Forms " },
        { ...own, id: "b", note: " " },
      ])
    ).toEqual([
      { ...own, dueDate: "2026-12-08", note: "Bring both", source: undefined },
      { ...own, id: "b", source: undefined },
    ]);
  });

  test.each(REFUSED)("is refused with %s", (_, items, message) => {
    expect(() => cleanChecklistItems(items)).toThrow(message);
  });
});
