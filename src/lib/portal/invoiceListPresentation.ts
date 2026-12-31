import { indiaCalendarDate } from "@convex/crm/referenceTimePolicy";
import { formatMoney } from "@convex/lib/money";
import type { PortalGridAttention } from "./portalDataGrid";

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

interface InvoiceAttentionInput extends InvoiceMoney {
  balanceAmount?: number;
  dueDate?: string | null;
}

interface InvoiceMoney {
  expectedAmount?: number;
  receivedAmount?: number;
}

/**
 * What came in beyond what the invoice was for, or "" when nothing did. The balance never goes below
 * 0, so it cannot say so. Whole paise, because sums of rupees can be off by a fraction of one.
 */
export function overpaidText({ expectedAmount = 0, receivedAmount = 0 }: InvoiceMoney) {
  const overMinor = Math.round(receivedAmount * 100) - Math.round(expectedAmount * 100);
  return overMinor > 0 ? `${formatMoney(overMinor / 100)} over` : "";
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
    const over = overpaidText(invoice);
    return over ? { label: `Overpaid: ${over}`, tone: "neutral" } : undefined;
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
