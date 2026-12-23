import { formatMoney } from "@convex/lib/money";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import type { ExpensesViewProps, PortalExpenseListRow } from "../../portalViewTypes";

/** Staff who can only look at expenses get no actions, in the row or in the open record. */
export function canActOnExpenses(has: ExpensesViewProps["has"]) {
  return has(P.MANAGE_EXPENSES) || has(P.CREATE_EXPENSES) || has(P.MANAGE_ALL_EXPENSES);
}

/** How the amount was paid. A part that was not used is left out. */
export function splitText({ cardAmount, cashAmount, currency, epayAmount }: PortalExpenseListRow) {
  return [
    { amount: cardAmount, label: "Card" },
    { amount: cashAmount, label: "Cash" },
    { amount: epayAmount, label: "E-Pay" },
  ]
    .flatMap(({ amount, label }) => (amount ? `${label} ${formatMoney(amount, currency)}` : []))
    .join(" / ");
}

/** While an expense waits, whose turn it is; after a rejection, who rejected it. */
export function stageText(row: PortalExpenseListRow) {
  const managerApproved = row.managerReviewStatus === "Approved";
  if (row.approvalStatus === "Rejected") {
    return managerApproved ? "By Finance" : "By Manager";
  }
  if (row.approvalStatus === "Approved") {
    return null;
  }
  if (managerApproved) {
    return "With Finance";
  }
  return row.submittedForApprovalAt ? "With Manager" : "Not submitted";
}
