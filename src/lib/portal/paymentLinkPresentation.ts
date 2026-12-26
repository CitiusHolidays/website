import type { PaymentLinkStatus } from "@convex/crm/lib/paymentLinkMoney";
import { isGuestEmail } from "@convex/lib/guestContacts";
import { formatMoneyByCurrency } from "@convex/lib/money";
import { readPhoneNumber } from "@convex/lib/phoneNumber";
import { minorToRupees, rupeesToMinor } from "@/lib/cashfree/money";
import { formatDisplayDateTime } from "@/lib/formatDate";
import { hasOwnKey, isRuntimeString } from "@/lib/runtimeValues";
import type { NamedProblems } from "./fieldProblems";

/** What staff read about an invoice's payment links, and what the form for a new one asks. */

export const PAYMENT_LINK_WORDS = {
  active: "Waiting for payment",
  cancelled: "Cancelled",
  creating: "Not confirmed",
  expired: "Expired",
  failed: "Not created",
  paid: "Paid",
  part_refunded: "Part refunded",
  refunded: "Refunded",
} as const satisfies Record<PaymentLinkStatus, string>;

/** What a link says while this person's own request for it is still on its way. */
export const BEING_CREATED = "Being created";

export function isPaymentLinkStatus<Value>(value: Value): value is Value & PaymentLinkStatus {
  return isRuntimeString(value) && hasOwnKey(PAYMENT_LINK_WORDS, value);
}

/** One of an invoice's links, as `crm/paymentLinks:listForInvoice` gives it. */
export interface PaymentLinkFacts {
  amountMinor: number;
  createdAt: string;
  createdByName: string;
  expiresAt: string;
  receivedMinor: number;
  refundedMinor: number;
  sentTo: { email: boolean; emailHint: string | null; phoneEnding: string; sms: boolean };
  status: PaymentLinkStatus;
}

export const paiseText = (minor: number) => formatMoneyByCurrency(minorToRupees(minor));

/** Its time is over, but nobody has heard from Cashfree whether it was paid just before. */
export function endedUnsettled(
  { expiresAt, status }: Pick<PaymentLinkFacts, "expiresAt" | "status">,
  now: number
) {
  return (status === "active" || status === "creating") && Date.parse(expiresAt) <= now;
}

/** An unpaid link past its time can no longer be paid, though Cashfree may not have said so yet. */
export function shownStatus(
  { expiresAt, status }: Pick<PaymentLinkFacts, "expiresAt" | "status">,
  now: number
): PaymentLinkStatus {
  return status === "active" && Date.parse(expiresAt) <= now ? "expired" : status;
}

/** What came in on a link and what went back, or "" when there was no money. */
export function moneyText({ receivedMinor, refundedMinor }: PaymentLinkFacts) {
  if (refundedMinor > 0) {
    const kept = receivedMinor > 0 ? `, ${paiseText(receivedMinor)} kept` : "";
    return `${paiseText(refundedMinor)} refunded${kept}`;
  }
  return receivedMinor > 0 ? `${paiseText(receivedMinor)} received` : "";
}

/** Who the link went to. It never says "sent" of a link that Cashfree has not confirmed. */
export function sentToText({ sentTo, status }: Pick<PaymentLinkFacts, "sentTo" | "status">) {
  const { email, emailHint, phoneEnding, sms } = sentTo;
  const phone = `the number ending ${phoneEnding}`;
  if (status === "failed") {
    return `It was for ${phone}`;
  }
  const ways = [sms && `text to ${phone}`, email && `email to ${emailHint ?? "the customer"}`];
  const sent = ways.filter(Boolean).join(" and by ");
  if (!sent) {
    return `Not texted or emailed. The customer's number ends ${phoneEnding}`;
  }
  return status === "creating" ? `To be sent by ${sent}` : `Sent by ${sent}`;
}

/** Until when the customer could pay. "" for a link that was never made. */
export function expiryText(link: PaymentLinkFacts, now: number) {
  const time = formatDisplayDateTime(link.expiresAt);
  switch (shownStatus(link, now)) {
    case "failed":
      return "";
    case "expired":
      return `Expired ${time}`;
    case "active":
    case "creating":
      return `Open until ${time}`;
    default:
      return `Was to stay open until ${time}`;
  }
}

const SMALLEST_LINK_MINOR = 100;

/**
 * What a new link may still ask for, as crm/paymentLinks:prepare works it out: the balance less
 * what unsettled links ask for already. One past its time counts until Cashfree closes it.
 */
export function leftToAsk(
  balanceAmount: number | undefined,
  links: readonly Pick<PaymentLinkFacts, "amountMinor" | "status">[]
) {
  const balanceMinor = Math.max(0, Math.round((balanceAmount ?? 0) * 100));
  const openMinor = links
    .filter(({ status }) => status === "active" || status === "creating")
    .reduce((sum, { amountMinor }) => sum + amountMinor, 0);
  const leftMinor = Math.max(0, balanceMinor - openMinor);
  return { balanceMinor, canAsk: leftMinor >= SMALLEST_LINK_MINOR, leftMinor, openMinor };
}

export type LeftToAsk = ReturnType<typeof leftToAsk>;

const CURRENCY = /^(?:₹|INR|Rs\.?)\s*/i;
const PLAIN_AMOUNT = /^\d+(?:\.\d{1,2})?$/;
/** 1,25,000 or 125,000: the last group has three digits, so "1,50" is not read as 150. */
const GROUPED_AMOUNT = /^\d{1,3}(?:,\d{2,3})*,\d{3}(?:\.\d{1,2})?$/;

/** Rupees as people type them, in paise. Null when it is not an amount. */
export function readAmount(text: string) {
  const amount = text.trim().replace(CURRENCY, "");
  return PLAIN_AMOUNT.test(amount) || GROUPED_AMOUNT.test(amount)
    ? rupeesToMinor(amount.replaceAll(",", ""))
    : null;
}

/** The amount as the field shows it: 1,25,000 or 1,25,000.50. */
export function amountInField(minor: number) {
  return minorToRupees(minor).toLocaleString("en-IN", {
    maximumFractionDigits: 2,
    minimumFractionDigits: minor % 100 === 0 ? 0 : 2,
  });
}

const PHONE_SEPARATORS = /[\s().-]/g;
const INDIAN_MOBILE = /^[6-9]\d{9}$/;

/** The same reading as crm/paymentLinks:prepare: ten bare digits are an Indian mobile number. */
function isLinkPhone(text: string) {
  return (
    INDIAN_MOBILE.test(text.trim().replace(PHONE_SEPARATORS, "")) ||
    readPhoneNumber(text).kind === "international"
  );
}

const MAX_NAME_LENGTH = 100;
const MAX_PURPOSE_LENGTH = 500;

/** A tick's value in the form, which holds text only. No tick is "". */
export const TICKED = "yes";

export function newLinkDraft(
  invoice: { clientName?: string; invoiceNumber: string },
  { leftMinor }: LeftToAsk
) {
  const client = (invoice.clientName ?? "").trim();
  return {
    amount: amountInField(leftMinor),
    customerEmail: "",
    customerName: client.length > 2 && client.length <= MAX_NAME_LENGTH ? client : "",
    customerPhone: "",
    expiresInDays: "7",
    purpose: `Invoice ${invoice.invoiceNumber}`,
    sendEmail: "",
    sendSms: TICKED,
  };
}

/** The form's values. */
export type PaymentLinkDraft = ReturnType<typeof newLinkDraft>;

function amountProblem(text: string, mostMinor: number | null) {
  const minor = readAmount(text);
  if (minor === null) {
    return text.trim() ? "Enter rupees, such as 25,000 or 25000.50." : "Enter the amount.";
  }
  if (minor < SMALLEST_LINK_MINOR) {
    return "Enter at least INR 1.";
  }
  return mostMinor !== null && minor > mostMinor ? `Enter ${paiseText(mostMinor)} or less.` : null;
}

function emailProblem(text: string, send: boolean) {
  const email = text.trim();
  if (!email) {
    return send ? "Enter an email address, or untick “Email the link”." : null;
  }
  return isGuestEmail(email) ? null : "Enter a valid email address.";
}

function lengthProblem(text: string, most: number, missing: string) {
  const { length } = text.trim();
  if (length === 0) {
    return missing;
  }
  return length > most ? `Use at most ${most} characters. This has ${length}.` : null;
}

/** What each field needs. `mostMinor` is null when only the server can say what is left to ask. */
export function newLinkProblems(draft: PaymentLinkDraft, mostMinor: number | null): NamedProblems {
  return {
    amount: amountProblem(draft.amount, mostMinor),
    customerEmail: emailProblem(draft.customerEmail, draft.sendEmail === TICKED),
    customerName: lengthProblem(draft.customerName, MAX_NAME_LENGTH, "Enter the customer's name."),
    customerPhone: isLinkPhone(draft.customerPhone)
      ? null
      : "Enter a 10 digit Indian mobile number, or the full number with its country code.",
    purpose: lengthProblem(draft.purpose, MAX_PURPOSE_LENGTH, "Say what the payment is for."),
  };
}
