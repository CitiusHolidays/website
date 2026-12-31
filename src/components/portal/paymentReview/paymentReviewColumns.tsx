import { formatDisplayDate } from "@/lib/formatDate";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import { KIND_NAMES, money, type PaymentRow } from "./paymentReviewWords";

export const paymentLabel = (row: PaymentRow) =>
  [KIND_NAMES[row.kind], row.subject].filter(Boolean).join(", ");

const amountOf = ({ amountMinor, currency }: PaymentRow) =>
  amountMinor === null ? "Unknown" : money(amountMinor, currency);

export const PAYMENT_COLUMNS: PortalGridColumn<PaymentRow>[] = [
  {
    cellClassName: "font-medium",
    id: "problem",
    kind: "identity",
    label: "What is wrong",
    render: ({ kind }) => KIND_NAMES[kind],
    sortValue: ({ kind }) => KIND_NAMES[kind],
  },
  {
    id: "subject",
    label: "Invoice or trip",
    render: ({ subject }) => subject ?? "Unknown",
    sortValue: ({ subject }) => subject ?? "",
  },
  {
    align: "right",
    id: "amount",
    label: "Amount",
    render: amountOf,
    sortValue: ({ amountMinor }) => amountMinor ?? 0,
  },
  {
    align: "right",
    hideable: true,
    id: "expected",
    label: "Asked for",
    render: ({ currency, expectedMinor }) =>
      expectedMinor === null ? null : money(expectedMinor, currency),
    sortValue: ({ expectedMinor }) => expectedMinor ?? 0,
  },
  {
    align: "right",
    hideable: true,
    id: "refunded",
    label: "Refunded",
    render: ({ currency, refundedMinor }) =>
      refundedMinor > 0 ? money(refundedMinor, currency) : null,
    sortValue: ({ refundedMinor }) => refundedMinor,
  },
  {
    id: "since",
    label: "Since",
    render: ({ since }) => formatDisplayDate(since),
    sortValue: ({ since }) => since,
  },
];

/** Only on the list of checked ones. */
export const CHECKED_COLUMN: PortalGridColumn<PaymentRow> = {
  id: "checked",
  label: "Checked by",
  render: ({ checked }) => (checked ? `${checked.by}, ${formatDisplayDate(checked.at)}` : null),
  sortValue: ({ checked }) => checked?.at ?? 0,
};
