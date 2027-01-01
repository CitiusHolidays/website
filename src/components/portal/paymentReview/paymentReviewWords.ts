import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { getNotificationHref } from "@/lib/portal/notificationPaths";
import { indiaDay, indiaTime } from "@/lib/portal/paymentLinkPresentation";
import type { LookState } from "./usePaymentPages";

export type PaymentRow = FunctionReturnType<typeof api.crm.paymentReview.list>["rows"][number];
type Kind = PaymentRow["kind"];

/** With its paise when it has any: a payment can differ by one of them. */
export const money = (minor: number, currency: string) =>
  `${currency} ${(minor / 100).toLocaleString("en-IN", {
    maximumFractionDigits: 2,
    minimumFractionDigits: minor % 100 === 0 ? 0 : 2,
  })}`;

/** Day and time in India, as Payment links shows them, wherever the reader is. */
export const dayOf = (time: number) => (time === 0 ? "Unknown" : indiaDay(time));
export const dayAndTime = (time: number) =>
  time === 0 ? "Unknown" : `${indiaDay(time)}, ${indiaTime(time)}`;

/** What is wrong, as the list and its filter say it. */
export const KIND_NAMES = {
  booking_amount: "Wrong amount paid",
  booking_no_seat: "Paid, no seat left",
  booking_not_saved: "Paid, no booking found",
  booking_paid_twice: "Paid twice",
  booking_part_refunded: "Refund amount not known",
  booking_refunded: "Paid again after a refund",
  booking_trip_missing: "Paid, trip not found",
  booking_without_payment: "Paid, not on its booking",
  invoice_gone: "Paid on a deleted invoice",
  invoice_overpaid: "More received than asked",
  link_not_checked: "Ended link not closed",
  link_overpaid: "Link paid too much",
  not_readable: "Could not be worked out",
  other_currency: "Not in rupees",
  other_currency_added: "Added as rupees",
  refund_not_applied: "Refund not taken off",
  unknown_payment: "Unknown payment",
} satisfies Record<Kind, string>;

const IN_CASHFREE = "Refund it in Cashfree";

/** What happened and what to do. Refunds are always made in Cashfree. */
export function paymentWords(row: PaymentRow) {
  const amount = row.amountMinor === null ? "A payment" : money(row.amountMinor, row.currency);
  const expected = row.expectedMinor === null ? "" : money(row.expectedMinor, row.currency);
  const invoice = row.subject ?? "the invoice";
  /** What is left of it, once part of it was refunded. */
  const left =
    row.amountMinor !== null && row.refundedMinor > 0
      ? money(row.amountMinor - row.refundedMinor, row.currency)
      : "";
  switch (row.kind) {
    case "booking_amount":
      return {
        advice: `${IN_CASHFREE}, or agree the rest with the customer.`,
        what: `${amount} came in for a booking of ${expected}, so the booking is not confirmed.`,
      };
    case "booking_no_seat":
      return {
        advice: `${IN_CASHFREE}, or find the customer another date.`,
        what: `${amount} came in after the last seat was gone. Nothing is booked.`,
      };
    case "booking_trip_missing":
      return {
        advice: `${IN_CASHFREE}, or find the customer another trip.`,
        what: `${amount} came in for a trip that is no longer on the website. Nothing is booked.`,
      };
    case "booking_not_saved":
      return {
        advice:
          "Look up the order in Cashfree to see who paid. Refund it there, or book the trip with the customer and mark this as checked.",
        what: `${amount} came in for a website order, and no booking was found for it.`,
      };
    case "booking_without_payment":
      return {
        advice: `${IN_CASHFREE}, or ask whoever looks after this site to put it on the booking. That does not happen automatically.`,
        what: `${amount} came in for a website order. Its booking of ${expected} was saved later and does not show this payment.`,
      };
    case "booking_paid_twice":
      return {
        advice: `${IN_CASHFREE}. The booking stays confirmed.`,
        what: `${amount} came in although another payment had already confirmed the booking.`,
      };
    case "booking_part_refunded":
      return {
        advice: "Look in Cashfree at how much went back, and refund the rest.",
        what: `${amount} came in, and an older refund of it is on record without its amount.`,
      };
    case "booking_refunded":
      return {
        advice: `${IN_CASHFREE}, or agree a new booking with the customer.`,
        what: `${amount} came in after the booking had been refunded.`,
      };
    case "invoice_gone":
      return {
        advice: `${IN_CASHFREE}, or make the invoice again and add the amount to Received.`,
        what: `${amount} came in on a payment link whose invoice was deleted.`,
      };
    case "invoice_overpaid":
      return {
        advice:
          "Staff may have added a link payment by hand as well. If so, correct Received. If the customer paid too much, refund the difference in Cashfree.",
        what: `${invoice} asks for ${expected} and shows ${amount} as received.`,
      };
    case "link_not_checked":
      return {
        advice: "Open the invoice and click Check status. If the link stays, click Cancel link.",
        what: `A payment link for ${amount} is past its end and still open. The customer may have paid it just before.`,
      };
    case "link_overpaid":
      return {
        advice: `Look in Cashfree for a second payment on this link. ${IN_CASHFREE}, or agree with the customer that it counts for the rest, and mark this as checked.`,
        what: `${amount} came in on a payment link for ${expected}. All of it is on ${invoice}.`,
      };
    case "not_readable":
      return {
        advice:
          "Look in Cashfree for the id below, if there is one, and compare it by hand. Tell whoever looks after this site too: the server log says why.",
        what: `${amount} could not be worked out here, so nobody can say whether it matches.`,
      };
    case "other_currency":
      return {
        advice: `If Received on ${invoice} ${left ? `includes this payment, make sure it counts only the ${left} left, then` : "already includes it,"} mark this as checked. If not, refund ${left ? "the rest" : "it"} in Cashfree, or add its value in rupees to Received and mark this as checked.`,
        what: `${amount} came in on a payment link of ${invoice}${left ? `, and ${money(row.refundedMinor, row.currency)} was refunded` : ""}. Only rupees are added automatically, so this was not.`,
      };
    case "other_currency_added":
      return {
        advice: `Do one of these, not both. Correct Received on ${invoice} to the value in rupees and mark this as checked. Or refund the payment in Cashfree, which takes the wrong amount off automatically.`,
        what: `${amount} came in on a payment link, and the same number was added to ${invoice} as if it were rupees.`,
      };
    case "refund_not_applied":
      return {
        advice: "Check Received on the invoice, then mark this as checked.",
        what: `${amount} was refunded and could not be taken off ${invoice}, because Received was lower.`,
      };
    case "unknown_payment":
      return {
        advice:
          "Look for the id in Cashfree to see whose it is. Then add it to their invoice or refund it.",
        what: `${amount} came in at Cashfree, and no payment link in the CRM knows it.`,
      };
    default:
      return row.kind satisfies never;
  }
}

export const invoiceHref = ({ invoiceId }: PaymentRow) =>
  invoiceId ? getNotificationHref({ entityId: invoiceId, entityType: "invoice", title: "" }) : null;

/** For somebody who is not shown the row itself. */
export const UNCLEAR =
  "A payment could not be worked out, and it may be on an invoice of yours. Ask Finance to look at it.";

/** "3 are marked as checked", or "" when none is. */
export function markedWords(marked: number) {
  return marked === 0 ? "" : `${marked} ${marked === 1 ? "is" : "are"} marked as checked`;
}

/**
 * What an empty list means. That everything matches is said only when everything was looked at and
 * nothing was marked: a marked payment is settled by a person, and still does not match.
 */
export function emptyWords(
  state: LookState,
  {
    checked,
    marked,
    unclear,
    wholeCompany,
  }: {
    /** The list of marked ones is open. */
    checked: boolean;
    marked: number;
    /** Something could not be worked out that this person is not shown. */
    unclear: boolean;
    wholeCompany: boolean;
  }
) {
  if (state === "failed") {
    return "The payments could not be read, so this list says nothing about them.";
  }
  if (state !== "done") {
    return "Nothing found so far. Not every payment has been looked at yet.";
  }
  if (checked) {
    return "Nothing is marked as checked.";
  }
  if (unclear) {
    return `Nothing to check among what could be worked out. ${UNCLEAR}`;
  }
  if (marked > 0) {
    const where = wholeCompany ? "" : " on the invoices you can open";
    return `Nothing left to check${where}. ${markedWords(marked)}.`;
  }
  return wholeCompany
    ? "Every payment on record matches."
    : "Every payment on the invoices you can open matches.";
}

/** A line above the list while it is not the whole list. */
export function stateWords(state: LookState) {
  switch (state) {
    case "done":
      return null;
    case "failed":
      return "Some payments could not be read. This list is not complete.";
    case "looking":
      return "Still looking through the payments. This list is not complete yet.";
    case "stopped":
      return "There is more to look at than fits in one go. This list is not complete. The rest is looked at in the background: open the page again in an hour. If it still says this then, settle some of these first.";
    default:
      return state satisfies never;
  }
}

/** An empty value is each filter's starting choice, so only a changed one shows as a chip. */
export const REVIEW_FILTERS = [
  {
    field: "status",
    label: "Status",
    options: [
      { label: "To check", value: "" },
      { label: "Checked", value: "checked" },
    ],
  },
  {
    field: "kind",
    label: "What is wrong",
    options: [
      { label: "Everything", value: "" },
      ...Object.entries(KIND_NAMES).map(([value, label]) => ({ label, value })),
    ],
  },
];

export interface ReviewFilters {
  kind: string;
  status: string;
}

export function shownPayments(rows: PaymentRow[], filters: ReviewFilters, search: string) {
  const wanted = search.trim().toLowerCase();
  return rows.filter(
    (row) =>
      (row.checked !== null) === (filters.status === "checked") &&
      (!filters.kind || row.kind === filters.kind) &&
      [row.subject, row.paymentId, row.orderId, KIND_NAMES[row.kind]].some((text) =>
        text?.toLowerCase().includes(wanted)
      )
  );
}
