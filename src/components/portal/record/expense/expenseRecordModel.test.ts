import { expect, test } from "bun:test";
import { fromPartial } from "@total-typescript/shoehorn";
import type { PortalExpenseListRow } from "../../workspace/portalViewTypes";
import type { useRowDecisions } from "../../workspace/useRowDecisions";
import type { RecordWorkspace } from "../recordTypes";
import { approvalFacts, expenseActions } from "./expenseRecordModel";

const approved: PortalExpenseListRow = {
  approvalStatus: "Approved",
  category: "Hotel",
  id: "expense",
  managerReviewStatus: "Approved",
  reimbursementStatus: "Pending",
};
const paidBack = {
  ...approved,
  paidBackAt: "2027-01-02T06:00:00.000Z",
  paidBackByName: "Synthetic finance",
  reimbursementStatus: "Reimbursed",
};

const offered = (row: PortalExpenseListRow) => {
  const { main, menu } = expenseActions(
    row,
    fromPartial<RecordWorkspace>({ has: () => true }),
    fromPartial<ReturnType<typeof useRowDecisions>>({ savingAction: () => undefined })
  );
  return [main?.label ?? null, menu.map(({ label }) => label)];
};
const shown = (row: PortalExpenseListRow) =>
  approvalFacts(row).find(({ id }) => id === "reimbursement")?.value;

test("Marking is the main button of the open expense, taking it back waits in the menu", () => {
  expect(offered({ ...approved, canSetPaidBack: true })).toEqual(["Mark as paid back", []]);
  expect(offered({ ...paidBack, canSetPaidBack: true })).toEqual([null, ["Not paid back yet"]]);
  expect(offered(approved)).toEqual([null, []]);
  expect(offered(paidBack)).toEqual([null, []]);
});

test("It says that it was paid back, by whom and when", () => {
  expect(shown(approved)).toBe("Pending");
  expect(shown(paidBack)).toBe("Paid back · Synthetic finance · 02/01/2027");
  expect(shown({ ...approved, reimbursementStatus: "Reimbursed" })).toBe("Paid back");
});
