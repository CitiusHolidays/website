import { formatMoney } from "@convex/lib/money";
import { formatDisplayDate } from "@/lib/formatDate";
import { reimbursementText } from "@/lib/portal/constants";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import type { ExpensesViewProps, PortalExpenseListRow } from "../../portalViewTypes";
import { ProofLink } from "../ProofLink";
import { ApprovalCell, ExpenseCell } from "./ExpenseCells";
import { ExpenseRowMenu, type ExpenseRowMenuProps } from "./ExpenseRowMenu";
import { splitText } from "./expenseFacts";

type ExpenseColumn = PortalGridColumn<PortalExpenseListRow>;

/** A plain fact behind the Columns menu. */
function hiddenColumn(
  id: string,
  label: string,
  read: (row: PortalExpenseListRow) => string | undefined,
  maxWidth?: number
): ExpenseColumn {
  return {
    defaultHidden: true,
    id,
    label,
    maxWidth,
    render: (row) => read(row) || null,
    sortValue: read,
  };
}

/** One fact to a column. Null is a dash in the table and no line on a phone card. */
export function expenseColumns({
  getExpenseAttachmentUrl,
  menu,
}: Pick<ExpensesViewProps, "getExpenseAttachmentUrl"> & {
  /** Absent for staff who can only look. */
  menu?: ExpenseRowMenuProps;
}): ExpenseColumn[] {
  return [
    {
      id: "expense",
      kind: "identity",
      label: "Expense",
      maxWidth: 256,
      render: (row) => <ExpenseCell row={row} />,
      sortValue: (row) => row.category,
    },
    // Beside the name, so the pinned Action column can never cover it: people approve from this row.
    {
      align: "right",
      id: "amount",
      label: "Amount",
      render: (row) => (row.amount ? formatMoney(row.amount, row.currency) : null),
      sortValue: (row) => row.amount,
    },
    {
      id: "job",
      label: "Job Card",
      render: (row) => row.jobCode || null,
      sortValue: (row) => row.jobCode || "",
    },
    {
      id: "date",
      label: "Date",
      render: (row) => (row.expenseDate ? formatDisplayDate(row.expenseDate) : null),
      sortValue: (row) => row.expenseDate,
    },
    {
      hideable: true,
      id: "proof",
      label: "Proof",
      render: (row) =>
        row.proofAttachment ? (
          <ProofLink
            getExpenseAttachmentUrl={getExpenseAttachmentUrl}
            proof={row.proofAttachment}
          />
        ) : null,
    },
    {
      id: "approval",
      kind: "status",
      label: "Approval",
      render: (row) => <ApprovalCell row={row} />,
      sortValue: (row) => row.approvalStatus || "",
    },
    {
      hideable: true,
      id: "reimbursement",
      label: "Reimbursement",
      render: (row) => reimbursementText(row.reimbursementStatus) || null,
      sortValue: (row) => reimbursementText(row.reimbursementStatus) || "",
    },
    hiddenColumn("paid-by", "Paid by", (row) => row.paidBy, 160),
    hiddenColumn("split", "Split", splitText),
    hiddenColumn("currency", "Currency", (row) => row.currency),
    hiddenColumn("manager-review", "Manager review", (row) => row.managerReviewStatus || "Pending"),
    hiddenColumn("finance-review", "Finance review", (row) => row.financeReviewStatus || "Pending"),
    ...(menu
      ? [
          {
            id: "action",
            kind: "action",
            label: "Action",
            render: (row) => <ExpenseRowMenu menu={menu} row={row} />,
          } satisfies ExpenseColumn,
        ]
      : []),
  ];
}
