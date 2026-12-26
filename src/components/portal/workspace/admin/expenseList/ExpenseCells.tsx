import type { PortalExpenseListRow } from "../../portalViewTypes";
import { StatusBadge } from "../../portalWorkspaceListUi";
import { stageText } from "./expenseFacts";

/** The category, and what was bought under it. */
export function ExpenseCell({ row }: { row: PortalExpenseListRow }) {
  const particulars = row.particulars?.trim();
  return (
    <span className="block leading-[1.125rem]">
      <span className="block font-medium md:truncate" title={row.category}>
        {row.category}
      </span>
      {particulars ? (
        <span
          className="block font-normal text-[length:var(--portal-meta-size)] text-brand-muted md:truncate"
          title={particulars}
        >
          {particulars}
        </span>
      ) : null}
    </span>
  );
}

export function ApprovalCell({ row }: { row: PortalExpenseListRow }) {
  const stage = stageText(row);
  return (
    <span className="inline-flex flex-col items-start whitespace-nowrap max-md:flex-row max-md:items-center max-md:gap-2">
      <StatusBadge domain="expense" status={row.approvalStatus} />
      {stage ? (
        <span className="text-[length:var(--portal-meta-size)] text-brand-muted leading-[1.125rem] md:pl-2">
          {stage}
        </span>
      ) : null}
    </span>
  );
}
