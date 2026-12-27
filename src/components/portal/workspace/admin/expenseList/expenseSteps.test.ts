import { expect, test } from "bun:test";
import { fromPartial } from "@total-typescript/shoehorn";
import type { PortalExpenseListRow } from "../../portalViewTypes";
import { type ExpenseCommands, expenseDecisions } from "./expenseSteps";

const steps = (row: Partial<PortalExpenseListRow>) =>
  expenseDecisions(fromPartial({ id: "expense", ...row }), fromPartial<ExpenseCommands>({})).map(
    (step) => step.key
  );

test("A rejected expense can be submitted again, one under approval cannot", () => {
  const submittedForApprovalAt = "2026-12-01T06:00:00.000Z";
  expect(steps({ approvalStatus: "Pending" })).toEqual(["submit"]);
  expect(steps({ approvalStatus: "Rejected", submittedForApprovalAt })).toEqual(["submit"]);
  expect(steps({ approvalStatus: "Pending", submittedForApprovalAt })).toEqual([]);
  expect(steps({ approvalStatus: "Approved", submittedForApprovalAt })).toEqual([]);
});
