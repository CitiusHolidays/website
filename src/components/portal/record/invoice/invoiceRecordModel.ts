import { formatMoney } from "@convex/lib/money";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { invoiceDueDatePresentation, overpaidAmount } from "@/lib/portal/invoiceListPresentation";
import { invoiceFormFields } from "../../workspace/admin/finance/invoiceFormFields";
import type { PortalInvoiceListRow } from "../../workspace/portalViewTypes";
import type { MissingFact } from "../missingFact";
import type { RecordChip } from "../RecordDocument";
import type { RecordFact } from "../RecordSection";
import { editAndDelete } from "../recordDelete";
import type { RecordWorkspace } from "../recordTypes";
import { rowIds } from "../useRecordRow";

export function invoiceListOrder(workspace: RecordWorkspace) {
  return rowIds(workspace.filteredInvoices);
}

function dueText(row: PortalInvoiceListRow) {
  const due = invoiceDueDatePresentation(row.dueDate);
  return due.sortValue ? due.display : "";
}

export function invoiceChips(row: PortalInvoiceListRow): RecordChip[] {
  const due = dueText(row);
  return [
    { id: "over", label: overpaidAmount(row) && `Overpaid: ${overpaidAmount(row)}` },
    { id: "balance", label: `Balance ${formatMoney(row.balanceAmount)}` },
    { id: "due", label: due && `Due ${due}` },
  ].filter((chip) => chip.label);
}

export function paymentFacts(row: PortalInvoiceListRow): RecordFact[] {
  const over = overpaidAmount(row);
  return [
    { id: "expected", label: "Expected", value: formatMoney(row.expectedAmount) },
    { id: "received", label: "Received", value: formatMoney(row.receivedAmount) },
    { id: "balance", label: "Balance", value: formatMoney(row.balanceAmount) },
    ...(over ? [{ id: "over", label: "Overpaid", value: over }] : []),
    { id: "due", label: "Due date", value: dueText(row) },
  ];
}

export function invoiceActions(
  row: PortalInvoiceListRow,
  { deleteItem, has, openModal, removeInvoice }: RecordWorkspace
) {
  return editAndDelete(has(P.MANAGE_FINANCE), {
    args: { invoiceId: String(row.id) },
    deleteItem,
    edit: () => openModal("invoice", invoiceFormFields(row)),
    name: row.invoiceNumber,
    noun: "invoice",
    remove: removeInvoice,
  });
}

/** What staff ask for next, the first one first. */
export function missingFacts(row: PortalInvoiceListRow): MissingFact[] {
  return [
    {
      actionLabel: "Add due date",
      id: "due",
      message: "The due date is not set.",
      missing: !row.dueDate && row.status !== "Paid",
    },
  ];
}
