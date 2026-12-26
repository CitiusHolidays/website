"use client";

import { formatMoney } from "@convex/lib/money";
import { Button } from "@/components/ui/application-button";
import { formatDisplayDate } from "@/lib/formatDate";
import { timeInStage } from "@/lib/portal/queryListPresentation";
import { CELL_LINK } from "../FirstFileCell";
import type { ContractingViewProps, PortalQueryListRow } from "../portalViewTypes";
import { StatusBadge } from "../portalWorkspaceListUi";
import { Missing } from "../queryList/QueryCells";

/** The longest status is cut in the table, so one rare value does not widen every row. */
export function ContractingStatus({ status }: { status?: string }) {
  return (
    <span
      className="md:block md:max-w-36 min-[1600px]:max-w-none [&_[data-slot=portal-badge]]:inline-block [&_[data-slot=portal-badge]]:truncate [&_[data-slot=portal-badge]]:align-middle"
      title={status}
    >
      <StatusBadge domain="queryContracting" status={status} />
    </span>
  );
}

export function WaitingTime({ since, today }: { since: string; today: string }) {
  return (
    <span className="whitespace-nowrap tabular-nums" title={`Received ${formatDisplayDate(since)}`}>
      {timeInStage(since, today)}
    </span>
  );
}

export function ProposalCost({
  openModal,
  row,
}: {
  openModal: ContractingViewProps["openModal"];
  row: PortalQueryListRow;
}) {
  if (row.commercialProjectionState === "preparing") {
    return <Missing>Preparing…</Missing>;
  }
  const proposal = row.proposalPreview;
  if (!proposal) {
    return <Missing>Not started</Missing>;
  }
  return (
    <Button
      className={CELL_LINK}
      onClick={() =>
        openModal("proposal", { entityId: proposal.proposalId, focusedDetailType: "proposal" })
      }
      type="button"
    >
      {formatMoney(proposal.costPrice)}/pax ({proposal.proposalCode})
    </Button>
  );
}
