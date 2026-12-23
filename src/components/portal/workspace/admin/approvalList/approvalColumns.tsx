import type { ReactNode } from "react";
import { formatDisplayDate } from "@/lib/formatDate";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import type { ApprovalsViewProps, PortalApprovalListRow } from "../../portalViewTypes";
import { Missing } from "../../queryList/QueryCells";
import { personCell } from "../../queryList/shortCells";
import { ProofLink } from "../ProofLink";
import { ApprovalStatusCell, PurposeCell } from "./ApprovalCells";
import { ApprovalRowActions, type ApprovalRowActionsProps } from "./ApprovalRowActions";
import { approvalAmountText, isExpenseClosed } from "./approvalFacts";

type ApprovalColumn = PortalGridColumn<PortalApprovalListRow>;

/** A fact of the expense. "No access" tells an expense this person may not read from one without it. */
function expenseFact(row: PortalApprovalListRow, fact: ReactNode) {
  return isExpenseClosed(row) ? <Missing>No access</Missing> : fact;
}

const JOB_CARD_COLUMN: ApprovalColumn = {
  hideable: true,
  id: "job",
  label: "Job Card",
  render: (row) => expenseFact(row, row.expense?.jobCode || null),
  sortValue: (row) => row.expense?.jobCode ?? "",
};

/** A decision needs all of its facts in the row. Null is a dash here and no line on a phone card. */
export function approvalColumns({
  actions,
  getExpenseAttachmentUrl,
  showExpenseFacts,
  today,
}: {
  /** Absent for staff who can only look. */
  actions?: ApprovalRowActionsProps;
  getExpenseAttachmentUrl: ApprovalsViewProps["getExpenseAttachmentUrl"];
  /** The Job Card and the bill sit on the expense. False for staff who can read none of them. */
  showExpenseFacts: boolean;
  today: string;
}): ApprovalColumn[] {
  const proofLink = (row: PortalApprovalListRow) => {
    const proof = row.expense?.proofAttachment;
    return proof ? (
      <ProofLink getExpenseAttachmentUrl={getExpenseAttachmentUrl} proof={proof} />
    ) : null;
  };
  return [
    {
      cellClassName: "font-medium",
      id: "code",
      kind: "identity",
      label: "Request",
      render: (row) => row.requestCode,
      sortValue: (row) => row.requestCode,
    },
    // Before the rest, so it stays beside the decision where a narrow window hides other columns.
    {
      align: "right",
      id: "amount",
      label: "Amount",
      render: (row) => approvalAmountText(row) || null,
      sortValue: (row) => row.amount,
    },
    {
      hideable: true,
      id: "summary",
      label: "For",
      maxWidth: 208,
      render: (row) => (row.summary ? <PurposeCell proof={proofLink(row)} row={row} /> : null),
    },
    {
      id: "requested-by",
      label: "Requested by",
      maxWidth: 118,
      render: (row) => (row.requestedByName ? personCell(row.requestedByName, "") : null),
      sortValue: (row) => row.requestedByName || "",
    },
    ...(showExpenseFacts ? [JOB_CARD_COLUMN] : []),
    {
      id: "status",
      kind: "status",
      label: "Status",
      render: (row) => <ApprovalStatusCell row={row} today={today} />,
      sortValue: (row) => row.status || "",
    },
    {
      defaultHidden: true,
      id: "waiting",
      label: "Waiting since",
      render: (row) =>
        row.status === "Pending" && row.createdAt ? formatDisplayDate(row.createdAt) : null,
      sortValue: (row) => (row.status === "Pending" ? row.createdAt : null),
    },
    ...(showExpenseFacts
      ? [
          {
            // The table shows the bill inside "For"; a card gives it a line that can be tapped.
            defaultHidden: "table",
            id: "proof",
            label: "Proof",
            render: (row) => expenseFact(row, proofLink(row)),
          } satisfies ApprovalColumn,
        ]
      : []),
    {
      defaultHidden: true,
      id: "type",
      label: "Type",
      render: (row) => row.type || null,
      sortValue: (row) => row.type || "",
    },
    {
      defaultHidden: true,
      id: "note",
      label: "Note",
      maxWidth: 220,
      render: (row) => row.decisionNote || null,
    },
    ...(actions
      ? [
          {
            id: "action",
            kind: "action",
            label: "Decision",
            render: (row) => <ApprovalRowActions {...actions} row={row} />,
          } satisfies ApprovalColumn,
        ]
      : []),
  ];
}
