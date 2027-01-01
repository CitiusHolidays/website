import { MONEY_LINK_STATUSES, type PaymentLinkStatus } from "@convex/crm/lib/paymentLinkMoney";
import { indiaCalendarDate } from "@convex/crm/referenceTimePolicy";
import { isGuestEmail } from "@convex/lib/guestContacts";
import { formatMoney, formatMoneyByCurrency } from "@convex/lib/money";
import { readPhoneNumber } from "@convex/lib/phoneNumber";
import { minorToRupees, rupeesToMinor } from "@/lib/cashfree/money";
import { formatDisplayDate } from "@/lib/formatDate";
import type { PaymentLinkFinding } from "@/lib/paymentLinks/contracts";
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

/** What an `active` link says when "Waiting for payment" would not be true. */
const OPEN_LINK_WORDS = {
  /** Past its time and checked since, and Cashfree had not closed it. */
  not_closed: "Expired, not closed",
  /** The customer paid it, but not in rupees. The row names the currency: see `stageLabel`. */
  other_currency: "Paid in another currency",
  /** A check found it paid, but the payment notice has not come. */
  paid_not_added: "Paid, not added yet",
  /** Past its time, and nobody has asked Cashfree since. */
  unchecked: "Expired, not checked",
  unknown: "Not known to Cashfree",
} as const;

export const PAYMENT_LINK_STAGE_WORDS = { ...PAYMENT_LINK_WORDS, ...OPEN_LINK_WORDS } as const;

/** What a link's row is about: its status, or for an open link what is known beyond that. */
export type PaymentLinkStage = keyof typeof PAYMENT_LINK_STAGE_WORDS;

export function isPaymentLinkStatus<Value>(value: Value): value is Value & PaymentLinkStatus {
  return isRuntimeString(value) && hasOwnKey(PAYMENT_LINK_WORDS, value);
}

interface OtherCurrency {
  amountMinor: number;
  currency: string;
  leftMinor: number;
}

/** One of an invoice's links, as `crm/paymentLinks:listForInvoice` gives it. */
export interface PaymentLinkFacts {
  amountMinor: number;
  /** Cashfree was asked about it after its end. */
  checkedAfterEnd: boolean;
  createdAt: string;
  createdByName: string;
  expiresAt: string;
  paidInOtherCurrency?: OtherCurrency | null;
  receivedMinor: number;
  refundedMinor: number;
  sentTo: { email: boolean; emailHint: string | null; phoneEnding: string; sms: boolean };
  status: PaymentLinkStatus;
}

export const paiseText = (minor: number) => formatMoneyByCurrency(minorToRupees(minor));

const otherText = (minor: number, currency: string) =>
  formatMoney(minorToRupees(minor), currency).replace(" ", "\u00a0");

/** The badge of a link's row. */
export const stageLabel = (
  stage: PaymentLinkStage,
  other: PaymentLinkFacts["paidInOtherCurrency"]
) =>
  stage === "other_currency" && other
    ? `Paid in ${other.currency}`
    : PAYMENT_LINK_STAGE_WORDS[stage];

/** What an invoice's own sums say about a payment that was not in rupees. */
export interface InvoiceSums {
  /** A new link could still ask for something. */
  owes: boolean;
  /**
   * Received, when it is more than the rupees of the invoice's links. Staff added the rest, and
   * nobody can know for which payment, so it may hold this one already. Null when it cannot.
   */
  staffAddedTo: string | null;
}

export function invoiceSums(
  { balanceAmount, receivedAmount }: { balanceAmount?: number; receivedAmount?: number },
  links: readonly Pick<PaymentLinkFacts, "receivedMinor">[]
): InvoiceSums {
  const received = Math.round((receivedAmount ?? 0) * 100);
  const byLinks = links.reduce((sum, { receivedMinor }) => sum + receivedMinor, 0);
  return {
    owes: Math.round((balanceAmount ?? 0) * 100) >= SMALLEST_LINK_MINOR,
    staffAddedTo: received > byLinks ? paiseText(received) : null,
  };
}

/** What staff do about money on a link that is not in rupees. "" once all of it was refunded. */
export function otherCurrencyStep(link: PaymentLinkFacts, { owes, staffAddedTo }: InvoiceSums) {
  const { paidInOtherCurrency: other } = link;
  if (!other || other.leftMinor <= 0) {
    return "";
  }
  const left = otherText(other.leftMinor, other.currency);
  const back = other.amountMinor - other.leftMinor;
  if (staffAddedTo && back > 0) {
    return `Received already shows ${staffAddedTo}. It should include the ${left} left, at its value in rupees, but not the ${otherText(back, other.currency)} refunded. Or refund the rest in Cashfree.`;
  }
  // "It" is the whole payment, and the only one on the link.
  const whole = back === 0 && !rupeeText(link);
  const refund = `efund ${whole ? "it" : `the ${left}`} in Cashfree`;
  const ways = owes
    ? `${refund} and send a new link, or add its value in rupees to Received.`
    : `${refund}. Nothing is left to pay on this invoice.`;
  return staffAddedTo
    ? `Received already shows ${staffAddedTo}. If that includes ${whole ? "this payment" : `the ${left}`}, there is nothing more to do. If not, r${ways}`
    : `R${ways}`;
}

type LinkTiming = Pick<
  PaymentLinkFacts,
  "checkedAfterEnd" | "expiresAt" | "paidInOtherCurrency" | "status"
>;

const ended = ({ expiresAt }: LinkTiming, now: number) => Date.parse(expiresAt) <= now;

/**
 * Its time is over, and it may have been paid just before. No new link can be made until Cashfree
 * has been asked, as crm/paymentLinks:prepare has it.
 */
export function needsCheck(link: LinkTiming, now: number) {
  const { checkedAfterEnd, paidInOtherCurrency, status } = link;
  return (
    (status === "active" || status === "creating") &&
    ended(link, now) &&
    !(checkedAfterEnd || paidInOtherCurrency)
  );
}

/** `finding` is what the last check learned about an open link. */
export function linkStage(
  link: LinkTiming,
  now: number,
  finding: PaymentLinkFinding | null = null
): PaymentLinkStage {
  if (link.paidInOtherCurrency && !MONEY_LINK_STATUSES.some((status) => status === link.status)) {
    return link.paidInOtherCurrency.leftMinor > 0 ? "other_currency" : "refunded";
  }
  if (link.status !== "active") {
    return link.status;
  }
  if (finding) {
    return finding === "paid" ? "paid_not_added" : "unknown";
  }
  if (!ended(link, now)) {
    return "active";
  }
  return link.checkedAfterEnd ? "not_closed" : "unchecked";
}

const INDIA_TIME = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Kolkata",
});

/** DD/MM/YYYY in India, where the office is, wherever the reader is. */
export const indiaDay = (time: number) => formatDisplayDate(indiaCalendarDate(time));
export const indiaTime = (time: number) => `${INDIA_TIME.format(time)} IST`;

/** What came in on a link and what went back, or "" when there was no money. */
export function moneyText(link: PaymentLinkFacts, sums: InvoiceSums) {
  const { paidInOtherCurrency: other } = link;
  return [rupeeText(link), other && otherCurrencyText(other, sums)].filter(Boolean).join(". ");
}

function otherCurrencyText(
  { amountMinor, currency, leftMinor }: OtherCurrency,
  { staffAddedTo }: InvoiceSums
) {
  const received = `${otherText(amountMinor, currency)} received`;
  if (leftMinor <= 0) {
    return `${received}, all refunded`;
  }
  const back = amountMinor - leftMinor;
  const refunded = back > 0 ? `, ${otherText(back, currency)} refunded` : "";
  const counted = staffAddedTo ? "not added automatically" : "not counted on this invoice";
  return `${received}${refunded}, ${counted}`;
}

/** The customer paid it, in any currency, also when all of it went back. */
export const wasPaid = (
  { paidInOtherCurrency, receivedMinor, refundedMinor }: PaymentLinkFacts,
  stage: PaymentLinkStage
) =>
  Boolean(paidInOtherCurrency) ||
  receivedMinor + refundedMinor > 0 ||
  stage === "paid" ||
  stage === "paid_not_added";

function rupeeText({ receivedMinor, refundedMinor }: PaymentLinkFacts) {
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

/** Until when the customer can or could pay. "" when that no longer matters. */
export function expiryText(link: PaymentLinkFacts, now: number, stage = linkStage(link, now)) {
  const end = Date.parse(link.expiresAt);
  const time = `${indiaDay(end)}, ${indiaTime(end)}`;
  switch (stage) {
    case "expired":
    case "not_closed":
    case "unchecked":
      return `Expired ${time}`;
    case "active":
      return `Open until ${time}`;
    case "creating":
    case "unknown":
      return `${ended(link, now) ? "Expired" : "Expires"} ${time}`;
    default:
      return "";
  }
}

const SMALLEST_LINK_MINOR = 100;

/**
 * Why no new link can be made now, and the step that changes it.
 * - `quiet`: nothing to do.
 * - `act`: a link needs its check or its closing first.
 * - `overpay`: the customer may pay more than is owed, so it matters even with new links off.
 */
export interface NoNewLink {
  kind: "act" | "overpay" | "quiet";
  text: string;
}

function settledNotice(
  links: readonly PaymentLinkFacts[],
  has: (stage: PaymentLinkStage) => boolean,
  now: number
): NoNewLink {
  if (has("active") || has("not_closed")) {
    return {
      kind: "overpay",
      text: "This invoice is settled, but the customer may still pay a link below. Press Cancel link on it so they do not pay twice.",
    };
  }
  if (links.some((link) => needsCheck(link, now))) {
    return {
      kind: "overpay",
      text: "This invoice is settled, but a link below may have been paid just before it expired. Press Check status on it.",
    };
  }
  return has("creating")
    ? {
        kind: "overpay",
        text: "This invoice is settled, but the customer may have a link below that is not confirmed. Press Check status on it, then Cancel link if it is open.",
      }
    : { kind: "quiet", text: "This invoice has nothing left to ask for." };
}

/**
 * What a new link may still ask for, as crm/paymentLinks:prepare works it out: the balance less
 * what unsettled links ask for already. One past its time counts until Cashfree closes it.
 */
export function leftToAsk(
  balanceAmount: number | undefined,
  /** Each with what a check here learned about it. */
  links: readonly (PaymentLinkFacts & { finding?: PaymentLinkFinding | null })[],
  now: number
) {
  const balanceMinor = Math.max(0, Math.round((balanceAmount ?? 0) * 100));
  const askedBy = (...stages: PaymentLinkStage[]) => {
    const counted = new Set(stages);
    return links
      .filter((link) => counted.has(linkStage(link, now, link.finding)))
      .reduce((sum, { amountMinor }) => sum + amountMinor, 0);
  };
  const has = (stage: PaymentLinkStage) => askedBy(stage) > 0;
  const openMinor = askedBy(
    "active",
    "creating",
    "not_closed",
    "paid_not_added",
    "unchecked",
    "unknown"
  );
  const payableMinor = askedBy("active");
  const leftMinor = Math.max(0, balanceMinor - openMinor);

  const notice = (): NoNewLink | null => {
    if (balanceMinor < SMALLEST_LINK_MINOR) {
      return settledNotice(links, has, now);
    }
    if (payableMinor > balanceMinor) {
      return {
        kind: "overpay",
        text: `Open links ask for ${paiseText(payableMinor)}, but this invoice owes only ${paiseText(balanceMinor)}. Press Cancel link on one so the customer does not pay too much.`,
      };
    }
    if (links.some((link) => needsCheck(link, now))) {
      return {
        kind: "act",
        text: "A link below has expired, but it may have been paid just before. Press Check status on it before you make a new one.",
      };
    }
    if (leftMinor >= SMALLEST_LINK_MINOR) {
      return null;
    }
    if (has("not_closed")) {
      return {
        kind: "act",
        text: "A link below has expired but is not closed, so its amount cannot be asked for again yet. Press Cancel link on it.",
      };
    }
    return {
      kind: "quiet",
      text: `Open links already ask for everything this invoice still owes. ${has("creating") ? "Press Check status on the one that is not confirmed." : "To ask in another way, cancel one first."}`,
    };
  };
  return { balanceMinor, leftMinor, notice: notice(), openMinor };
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

function amountProblem(text: string, left: LeftToAsk | null) {
  const minor = readAmount(text);
  if (minor === null) {
    return text.trim() ? "Enter rupees, such as 25,000 or 25000.50." : "Enter the amount.";
  }
  if (minor < SMALLEST_LINK_MINOR) {
    return "Enter at least INR 1.";
  }
  if (left?.notice) {
    return left.notice.text;
  }
  return left && minor > left.leftMinor ? `Enter ${paiseText(left.leftMinor)} or less.` : null;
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

/** What each field needs. `left` is null when only the server can say what is left to ask. */
export function newLinkProblems(draft: PaymentLinkDraft, left: LeftToAsk | null): NamedProblems {
  return {
    amount: amountProblem(draft.amount, left),
    customerEmail: emailProblem(draft.customerEmail, draft.sendEmail === TICKED),
    customerName: lengthProblem(draft.customerName, MAX_NAME_LENGTH, "Enter the customer's name."),
    customerPhone: isLinkPhone(draft.customerPhone)
      ? null
      : "Enter a 10 digit Indian mobile number, or the full number with its country code.",
    purpose: lengthProblem(draft.purpose, MAX_PURPOSE_LENGTH, "Say what the payment is for."),
  };
}
