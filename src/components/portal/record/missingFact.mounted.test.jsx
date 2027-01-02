import { afterAll, beforeAll, expect, test } from "bun:test";
import { act } from "react";
import { findButton, installPortalDom } from "../workspace/officeCheckIn/officeCheckInTestHarness";
import { editedLine } from "./editedLine";
import { expenseActions, missingFacts as expenseFacts } from "./expense/expenseRecordModel";
import { invoiceActions, missingFacts as invoiceFacts } from "./invoice/invoiceRecordModel";
import { askedFact } from "./missingFact";
import { pnrActions, missingFacts as pnrFacts } from "./pnr/pnrRecordModel";
import {
  missingFacts as proposalFacts,
  proposalRecordActions,
} from "./proposal/proposalRecordModel";
import { seatActions, missingFacts as seatFacts } from "./seat/seatRecordModel";
import { ticketActions, missingFacts as ticketFacts } from "./ticket/ticketRecordModel";

const dom = installPortalDom("https://citius.test/portal/tickets");
let createRoot;
let MissingFactPrompt;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ MissingFactPrompt } = await import("./RecordSection"));
});
afterAll(() => dom.window.close());

async function show(actions, facts) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<MissingFactPrompt asked={askedFact(actions, facts)} />));
  return container;
}

test("The first missing fact is asked for in one line and opens the record's own form", async () => {
  let opened = 0;
  const edit = {
    id: "edit",
    label: "Edit ticket",
    onSelect: () => {
      opened += 1;
    },
  };
  const container = await show([null, edit], ticketFacts({ ticketStatus: "Issued" }));
  expect(container.textContent).toBe("The ticket is issued and has no number.Add ticket number");
  await act(async () => findButton(container, "Add ticket number").click());
  expect(opened).toBe(1);
});

test("Someone who may not edit the record is asked for nothing", async () => {
  const container = await show([null], ticketFacts({ ticketStatus: "Issued" }));
  expect(container.textContent).toBe("");
});

const nobody = { access: {}, has: () => false, openModal: () => undefined };
const undecided = { decide: () => undefined, savingAction: () => undefined };
test.each([
  ["expense", (row) => expenseActions(row, nobody, undecided), expenseFacts, {}],
  ["invoice", (row) => invoiceActions(row, nobody), invoiceFacts, {}],
  ["PNR", (row) => pnrActions(row, nobody), pnrFacts, {}],
  ["proposal", (row) => proposalRecordActions(row, nobody), proposalFacts, {}],
  ["seat", (row) => seatActions(row, nobody), seatFacts, { status: "Assigned" }],
  ["ticket", (row) => ticketActions(row, nobody), ticketFacts, { ticketStatus: "Issued" }],
])(
  "A %s with missing facts asks nobody who is not offered Edit",
  (_kind, actionsOf, factsOf, row) => {
    const { main, menu } = actionsOf({ id: "row-1", ...row });
    const facts = factsOf(row);
    expect(facts.some(({ missing }) => missing)).toBe(true);
    expect(askedFact([main, ...menu], facts)).toBeNull();
    const edit = { id: "edit", label: "Edit", onSelect: () => undefined };
    expect(askedFact([main, ...menu, edit], facts)).not.toBeNull();
  }
);

test("A record that has its facts asks for nothing", () => {
  const asked = [
    ...expenseFacts({ expenseDate: "2026-12-01", proofAttachment: { fileName: "a", id: "1" } }),
    ...invoiceFacts({ dueDate: "", status: "Paid" }),
    ...proposalFacts({ itinerarySummary: "Baku", sellingPrice: 10 }),
    ...seatFacts({ status: "Available" }),
    ...ticketFacts({ ticketStatus: "Pending", travellerId: "t-1" }),
  ].filter(({ missing }) => missing);
  expect(asked).toEqual([]);
});

test("The last edit names the person only where the row does", () => {
  expect(editedLine("2026-12-05T06:00:00.000Z")).toBe("Edited 05/12/2026");
  expect(editedLine("2026-12-05T06:00:00.000Z", "Asha Rao")).toBe("Edited 05/12/2026 by Asha Rao");
  expect(editedLine(undefined, "Asha Rao")).toBeNull();
});
