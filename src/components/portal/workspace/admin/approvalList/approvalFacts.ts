import { formatMoney } from "@convex/lib/money";
import type { Key } from "react";
import { formSubject } from "@/lib/portal/formSubject";
import type { PortalApprovalListRow } from "../../portalViewTypes";

const AMOUNT_ENDING = / for (?:(?<currency>[A-Z]{3}) )?(?<amount>\d[\d,]*(?:\.\d+)?)$/;

interface ShownAmount {
  amount?: number | null;
  currency?: string | null;
  summary?: string;
}

/**
 * "Transport expense" for "Transport expense for 14,990", because the amount stands beside it. The
 * text stays whole when it ends with another amount or currency than the one shown.
 */
export function purposeOf({ amount, currency, summary = "" }: ShownAmount) {
  const ending = AMOUNT_ENDING.exec(summary);
  const said = ending?.groups;
  if (!(amount && said)) {
    return summary;
  }
  const sameAmount = Number(said.amount?.replaceAll(",", "")) === amount;
  const sameCurrency = !said.currency || said.currency === currency;
  return sameAmount && sameCurrency ? summary.slice(0, ending.index) : summary;
}

/**
 * The request is about an expense this person may not read. A request whose expense is gone has no
 * currency, and is not one of these.
 */
export function isExpenseClosed(row: PortalApprovalListRow) {
  return !row.expense && Boolean(row.currency);
}

interface DecidedRequest extends ShownAmount {
  id: Key;
  requestCode: string;
  requestedByName?: string | null;
}

/**
 * What the form for a decision with a note starts from. The window covers the row, so it says which
 * request it is about, in the row's own facts. `amountText` is the amount as that row writes it.
 */
export function decisionFormFields(
  row: DecidedRequest,
  approvalStatus: "Needs Info" | "Rejected",
  amountText: string
) {
  return {
    _subject: formSubject(row.requestCode, purposeOf(row), row.requestedByName, amountText),
    approvalId: String(row.id),
    approvalStatus,
    decisionNote: "",
  };
}

/** The amount in the Approvals list and in the drawer. */
export function approvalAmountText({ amount, currency }: ShownAmount) {
  return amount ? formatMoney(amount, currency ?? undefined) : "";
}
