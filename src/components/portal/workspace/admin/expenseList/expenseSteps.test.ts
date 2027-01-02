import { expect, test } from "bun:test";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import type { PortalExpenseListRow } from "../../portalViewTypes";
import { type ExpenseCommands, expenseDecisions, paidBackStep } from "./expenseSteps";

const steps = (row: Partial<PortalExpenseListRow>) =>
  expenseDecisions(fromPartial({ id: "expense", ...row }), fromPartial<ExpenseCommands>({})).map(
    (step) => step.key
  );

test("A rejected expense can be submitted again by its claimant, not by other viewers", () => {
  const submittedForApprovalAt = "2026-12-01T06:00:00.000Z";
  const rejected = { approvalStatus: "Rejected", submittedForApprovalAt };
  expect(steps({ ...rejected, canSubmit: true })).toEqual(["submit"]);
  for (const viewer of ["reporting manager", "Operations viewer", "Finance", "Admin", "Director"]) {
    expect([viewer, steps({ ...rejected, canSubmit: false })]).toEqual([viewer, []]);
  }
});

test("A draft keeps Submit for its claimant only, and one under approval has none", () => {
  const submittedForApprovalAt = "2026-12-01T06:00:00.000Z";
  expect(steps({ approvalStatus: "Pending", canSubmit: true })).toEqual(["submit"]);
  expect(steps({ approvalStatus: "Pending" })).toEqual([]);
  expect(steps({ approvalStatus: "Pending", canSubmit: false })).toEqual([]);
  expect(steps({ approvalStatus: "Pending", submittedForApprovalAt })).toEqual([]);
  expect(steps({ approvalStatus: "Approved", submittedForApprovalAt })).toEqual([]);
});

interface Sent {
  expenseId: string;
  paidBack: boolean;
}

test("Only who the server lets is offered to say it was paid back, and then to take it back", async () => {
  const sent: Sent[] = [];
  const commands = fromAny<Parameters<typeof paidBackStep>[1], object>({
    setExpensePaidBack: (args: Sent) => Promise.resolve(sent.push(args)),
  });
  const step = (row: Partial<PortalExpenseListRow>) =>
    paidBackStep(fromPartial({ id: "expense", ...row }), commands);
  const approved = { approvalStatus: "Approved", reimbursementStatus: "Pending" };
  expect(step(approved)).toBeNull();
  const mark = step({ ...approved, canSetPaidBack: true });
  const takeBack = step({ canSetPaidBack: true, reimbursementStatus: "Reimbursed" });
  expect([mark?.label, takeBack?.label]).toEqual(["Mark as paid back", "Not paid back yet"]);
  await mark?.save();
  await takeBack?.save();
  expect(sent).toEqual([
    { expenseId: "expense", paidBack: true },
    { expenseId: "expense", paidBack: false },
  ]);
});
