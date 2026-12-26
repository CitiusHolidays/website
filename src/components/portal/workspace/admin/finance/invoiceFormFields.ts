import type { PortalInvoiceListRow } from "../../portalViewTypes";

/** The invoice as its form starts. */
export function invoiceFormFields(row: PortalInvoiceListRow) {
  return {
    _linkedRecordId: row.jobCardId,
    _linkedRecordLabel: row.jobCode,
    dueDate: row.dueDate,
    entityId: String(row.id),
    expectedAmount: String(row.expectedAmount),
    invoiceNumber: row.invoiceNumber,
    jobCardId: row.jobCardId,
    receivedAmount: String(row.receivedAmount),
  };
}
