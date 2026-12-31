import { formatMoney, formatMoneyByCurrency } from "@convex/lib/money";
import { QueryRowActions } from "@/components/portal/QueryRowActions";
import {
  getInvoiceAttention,
  invoiceDueDatePresentation,
  overpaidAmount,
} from "@/lib/portal/invoiceListPresentation";
import type { PortalGridAttention, PortalGridColumn } from "@/lib/portal/portalDataGrid";
import type {
  FinanceViewProps,
  PortalFinanceOutstandingRow,
  PortalFinancePnlRow,
  PortalInvoiceListRow,
} from "../../portalViewTypes";
import { DeleteButton, EditButton, StatusBadge } from "../../portalWorkspaceListUi";
import { invoiceFormFields } from "./invoiceFormFields";

const NAME_WIDTH = 300;

function moneyColumn<Row>(
  id: string,
  label: string,
  read: (row: Row) => number | undefined
): PortalGridColumn<Row> {
  return {
    align: "right",
    id,
    label,
    render: (row) => formatMoney(read(row)),
    sortValue: read,
  };
}

function dueDateColumn<Row extends { dueDate?: string }>(): PortalGridColumn<Row> {
  return {
    id: "due-date",
    label: "Due date",
    render: (row) => {
      const due = invoiceDueDatePresentation(row.dueDate);
      return due.sortValue ? <span className="tabular-nums">{due.display}</span> : null;
    },
    sortValue: (row) => invoiceDueDatePresentation(row.dueDate).sortValue,
  };
}

function invoiceStatusColumn<Row extends { status?: string }>(): PortalGridColumn<Row> {
  return {
    id: "status",
    kind: "status",
    label: "Status",
    render: (row) => <StatusBadge domain="invoice" status={row.status} />,
    sortValue: (row) => row.status || "",
  };
}

/** A phone card says once that an invoice is late, by its status or due date, or that it is overpaid. */
export function invoiceAttention(row: PortalInvoiceListRow): PortalGridAttention | undefined {
  const attention = getInvoiceAttention(row);
  if (attention && overpaidAmount(row)) {
    return { ...attention, repeats: ["balance"] };
  }
  return attention && { ...attention, repeats: [row.status === "Overdue" ? "status" : "due-date"] };
}

/** Every row here is a balance, so only the late ones are marked. */
export function outstandingAttention(
  row: PortalFinanceOutstandingRow
): PortalGridAttention | undefined {
  return row.status === "Overdue"
    ? {
        label: `Overdue: due ${invoiceDueDatePresentation(row.dueDate).display}`,
        repeats: ["status"],
        tone: "warning",
      }
    : undefined;
}

export const OUTSTANDING_COLUMNS: PortalGridColumn<PortalFinanceOutstandingRow>[] = [
  {
    cellClassName: "font-medium",
    id: "client",
    kind: "identity",
    label: "Client",
    maxWidth: NAME_WIDTH,
    render: (row) => row.clientName || null,
    sortValue: (row) => row.clientName,
  },
  // Amounts come straight after the name in every Finance table, so a narrow window cannot cut them.
  moneyColumn("due", "Due", (row) => row.dueAmount),
  {
    id: "job",
    label: "Job Card",
    render: (row) => row.jobCode || null,
    sortValue: (row) => row.jobCode,
  },
  dueDateColumn(),
  invoiceStatusColumn(),
];

export const PNL_COLUMNS: PortalGridColumn<PortalFinancePnlRow>[] = [
  {
    cellClassName: "font-medium",
    id: "group",
    kind: "identity",
    label: "Group",
    maxWidth: NAME_WIDTH,
    render: (row) => row.clientName || null,
    sortValue: (row) => row.clientName,
  },
  moneyColumn("revenue", "Revenue", (row) => row.revenue),
  {
    ...moneyColumn<PortalFinancePnlRow>("expense", "Expense", (row) => row.expense),
    render: (row) => formatMoneyByCurrency(row.expense, row.expenseOtherCurrencies),
  },
  {
    ...moneyColumn<PortalFinancePnlRow>("profit", "Profit", (row) => row.profit),
    render: (row) =>
      row.expenseOtherCurrencies?.length ? (
        <>
          {formatMoney(row.profit)}
          <span className="text-brand-muted">
            {` before\u00a0${row.expenseOtherCurrencies.map(({ currency }) => currency).join(", ")}`}
          </span>
        </>
      ) : (
        formatMoney(row.profit)
      ),
  },
  {
    align: "right",
    id: "margin",
    label: "Margin",
    // Without an exchange rate, a cost in another currency leaves no true percentage.
    render: (row) => (row.expenseOtherCurrencies?.length ? null : `${row.marginPercent}%`),
    sortValue: (row) => (row.expenseOtherCurrencies?.length ? undefined : row.marginPercent),
  },
  {
    id: "job",
    label: "Job Card",
    render: (row) => row.jobCode || null,
    sortValue: (row) => row.jobCode,
  },
];

export type InvoiceMenuProps = Pick<FinanceViewProps, "deleteItem" | "openModal" | "removeInvoice">;

function InvoiceRowMenu({
  deleteItem,
  openModal,
  removeInvoice,
  row,
}: InvoiceMenuProps & { row: PortalInvoiceListRow }) {
  const edit = () => openModal("invoice", invoiceFormFields(row));
  const remove = () => deleteItem(row.invoiceNumber, removeInvoice, { invoiceId: String(row.id) });
  return (
    <QueryRowActions
      label={row.invoiceNumber}
      overflowActions={[
        row.canDelete === false ? null : (
          <DeleteButton
            className="portal-danger-btn"
            key="delete"
            label={row.invoiceNumber}
            onClick={remove}
            type="button"
          />
        ),
      ]}
      primaryAction={
        row.canEdit === false ? null : (
          <EditButton
            aria-label={`Edit ${row.invoiceNumber}`}
            className="portal-small-btn"
            onClick={edit}
          />
        )
      }
    />
  );
}

/** `menu` is absent for staff who can only look. */
export function invoiceColumns(menu?: InvoiceMenuProps): PortalGridColumn<PortalInvoiceListRow>[] {
  return [
    {
      cellClassName: "font-medium",
      id: "invoice",
      kind: "identity",
      label: "Invoice",
      render: (row) => row.invoiceNumber,
      sortValue: (row) => row.invoiceNumber,
    },
    moneyColumn("expected", "Expected", (row) => row.expectedAmount),
    // Expected less the balance, so it can wait behind the Columns menu.
    {
      ...moneyColumn<PortalInvoiceListRow>("received", "Received", (row) => row.receivedAmount),
      defaultHidden: true,
    },
    {
      ...moneyColumn<PortalInvoiceListRow>("balance", "Balance", (row) => row.balanceAmount),
      render: (row) => {
        const over = overpaidAmount(row);
        return over ? `${over} over` : formatMoney(row.balanceAmount);
      },
    },
    {
      id: "client",
      label: "Client",
      maxWidth: 210,
      render: (row) => row.clientName || null,
      sortValue: (row) => row.clientName || "",
    },
    {
      id: "job",
      label: "Job Card",
      render: (row) => row.jobCode || null,
      sortValue: (row) => row.jobCode || "",
    },
    dueDateColumn(),
    invoiceStatusColumn(),
    ...(menu
      ? [
          {
            id: "action",
            kind: "action",
            label: "Action",
            render: (row) => <InvoiceRowMenu {...menu} row={row} />,
          } satisfies PortalGridColumn<PortalInvoiceListRow>,
        ]
      : []),
  ];
}
