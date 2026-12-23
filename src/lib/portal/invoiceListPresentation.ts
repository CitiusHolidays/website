import { indiaCalendarDate } from "@convex/crm/referenceTimePolicy";
import type { PortalGridAttention } from "./portalDataGrid";

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

interface InvoiceAttentionInput {
  balanceAmount?: number;
  dueDate?: string | null;
}

interface InvoiceDueDatePresentation {
  display: string;
  sortValue: string | null;
}

export function invoiceDueDatePresentation(
  value: string | null | undefined
): InvoiceDueDatePresentation {
  const iso = String(value || "").slice(0, 10);
  const match = iso.match(ISO_DATE_PATTERN);
  return {
    display: match ? `${match[3]}/${match[2]}/${match[1]}` : "—",
    sortValue: match ? iso : null,
  };
}

/** Late from the day after the due date in India, as on the Outstanding tab and the home. */
export function getInvoiceAttention(
  invoice: InvoiceAttentionInput,
  todayIso = indiaCalendarDate(Date.now())
): PortalGridAttention | undefined {
  if (!(Number(invoice.balanceAmount) > 0)) {
    return;
  }
  const due = invoiceDueDatePresentation(invoice.dueDate);
  if (due.sortValue && due.sortValue < todayIso) {
    return { label: `Overdue: due ${due.display}`, tone: "warning" };
  }
  // Without a due date nobody can tell whether it is late, so that one still asks for a look.
  return {
    label: `Outstanding balance: due ${due.display}`,
    tone: due.sortValue ? "neutral" : "warning",
  };
}
