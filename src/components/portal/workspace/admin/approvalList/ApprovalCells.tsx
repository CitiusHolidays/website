import type { ReactNode } from "react";
import { formatDisplayDate } from "@/lib/formatDate";
import { timeInStage } from "@/lib/portal/queryListPresentation";
import type { PortalApprovalListRow } from "../../portalViewTypes";
import { StatusBadge } from "../../portalWorkspaceListUi";
import { purposeOf } from "./approvalFacts";

/**
 * What the money is for, with the words of the expense under it and its bill beside it when this person
 * can read them. A phone card lists the bill on a line of its own.
 */
export function PurposeCell({ proof, row }: { proof: ReactNode; row: PortalApprovalListRow }) {
  const particulars = row.expense?.particulars?.trim();
  return (
    <span className="flex items-center justify-between gap-1">
      <span className="block min-w-0 leading-[1.125rem]">
        <span className="block md:truncate" title={row.summary}>
          {purposeOf(row)}
        </span>
        {particulars ? (
          <span
            className="block text-[length:var(--portal-meta-size)] text-brand-muted md:truncate"
            title={particulars}
          >
            {particulars}
          </span>
        ) : null}
      </span>
      {proof ? <span className="shrink-0 max-md:hidden">{proof}</span> : null}
    </span>
  );
}

/** The status, and beside it how long a request that is still open has waited. */
export function ApprovalStatusCell({ row, today }: { row: PortalApprovalListRow; today: string }) {
  const waited = row.status === "Pending" ? timeInStage(row.createdAt, today) : null;
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <StatusBadge domain="approval" status={row.status} />
      {waited ? (
        <span
          className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums"
          title={`Waiting since ${formatDisplayDate(row.createdAt)}`}
        >
          <span className="sr-only">Waiting: </span>
          {waited}
        </span>
      ) : null}
    </span>
  );
}
