import {
  CUSTOMER_PAYMENT_REFUSALS,
  type CustomerPaymentCode,
} from "@convex/lib/customerPaymentCodes";
import { isJsonObject, type JsonValue } from "@/lib/jsonValue";
import { isRuntimeNumber, isRuntimeString } from "@/lib/runtimeValues";
import { formatAccountAmount, formatAccountDate } from "../accountPresentation";

/** What the payment page reads and says. Amounts are whole paise. docs/CUSTOMER_PAYMENTS.md */

/** One invoice as `customerPayments:listMyInvoices` gives it. */
export interface InvoiceView {
  dueDate: string | null;
  dueMinor: number;
  id: string;
  invoiceNumber: string;
  openPayments: readonly { amountMinor: number; madeBy: "citius" | "customer" }[];
  receivedMinor: number;
  totalMinor: number;
}

/** What the customer can do about a notice, besides reading it. */
export type NoticeAction =
  | "add_phone"
  | "check_again"
  | "contact"
  | "none"
  | "sign_in"
  | "try_later"
  | "view_trip";

export interface PaymentNoticeView {
  action: NoticeAction;
  amountMinor?: number;
  message: string;
  /** Whether Pay may stand beside it. */
  payable: boolean;
  title: string;
  tone: "attention" | "done" | "plain";
}

export const amountText = (minor: number) => formatAccountAmount(minor, "INR");

export function dueDateText({ dueDate }: Pick<InvoiceView, "dueDate">) {
  return dueDate ? formatAccountDate(dueDate) : "No date set";
}

/** The page that opens on Pay: one that is there already, or a new one for all that is due. */
export function nextPage({ dueMinor, openPayments }: InvoiceView) {
  const [open] = openPayments;
  const amountMinor = open?.amountMinor ?? dueMinor;
  return {
    amountMinor,
    /** A link Citius sent. Its page does not bring the customer back here. */
    fromCitius: open?.madeBy === "citius",
    restMinor: dueMinor - amountMinor,
  };
}

const PAYMENT_STATES = [
  "failed",
  "paid",
  "part_refunded",
  "processing",
  "refunded",
  "waiting",
] as const;
export type PaymentState = (typeof PAYMENT_STATES)[number];

/** One payment as the status route tells it. */
export interface PaymentStatus {
  amountMinor: number;
  invoiceId: string;
  message: string;
  paidMinor: number;
  state: PaymentState;
}

/** Null when the answer is not one of ours, which then counts as no answer. */
export function readPaymentStatus(body: JsonValue): PaymentStatus | null {
  const payment = isJsonObject(body) ? body.payment : null;
  if (!isJsonObject(payment)) {
    return null;
  }
  const { amountMinor, invoiceId, message, paidMinor } = payment;
  const state = PAYMENT_STATES.find((known) => known === payment.state);
  return state &&
    isRuntimeNumber(amountMinor) &&
    isRuntimeNumber(paidMinor) &&
    isRuntimeString(invoiceId) &&
    isRuntimeString(message)
    ? { amountMinor, invoiceId, message, paidMinor, state }
    : null;
}

export interface OpenedPage {
  amountMinor: number;
  openUrl: string;
  paymentId: string;
}

export function readOpenedPage(body: JsonValue): OpenedPage | null {
  const payment = isJsonObject(body) ? body.payment : null;
  if (!isJsonObject(payment)) {
    return null;
  }
  const { amountMinor, openUrl, paymentId } = payment;
  return isRuntimeNumber(amountMinor) &&
    isRuntimeString(openUrl) &&
    openUrl.startsWith("https://") &&
    isRuntimeString(paymentId)
    ? { amountMinor, openUrl, paymentId }
    : null;
}

export interface Refusal {
  code: CustomerPaymentCode;
  message: string;
  paymentId?: string;
}

const isCode = (value: string): value is CustomerPaymentCode =>
  Object.hasOwn(CUSTOMER_PAYMENT_REFUSALS, value);

/** An answer without a code we know, or none at all, is `unavailable`: the same id is safe again. */
export function readRefusal(body: JsonValue): Refusal {
  const { code, error, paymentId } = isJsonObject(body) ? body : {};
  const known = isRuntimeString(code) && isCode(code) ? code : "unavailable";
  return {
    code: known,
    message:
      known === code && isRuntimeString(error) ? error : CUSTOMER_PAYMENT_REFUSALS[known].error,
    paymentId: isRuntimeString(paymentId) ? paymentId : undefined,
  };
}

const STATE_VIEWS = {
  failed: { payable: true, title: "Not paid", tone: "attention" },
  paid: { payable: true, title: "Paid", tone: "done" },
  part_refunded: { payable: true, title: "Paid, part refunded", tone: "done" },
  processing: { payable: false, title: "Payment on its way to your invoice", tone: "plain" },
  refunded: { payable: true, title: "Refunded", tone: "plain" },
  waiting: { payable: true, title: "Waiting for your payment", tone: "plain" },
} as const satisfies Record<PaymentState, Pick<PaymentNoticeView, "payable" | "title" | "tone">>;

/** Only what the server says of a payment is shown as its state. */
export function statusNotice(status: PaymentStatus): PaymentNoticeView {
  const { amountMinor, message, paidMinor, state } = status;
  const open = state === "processing" || state === "waiting";
  return {
    ...STATE_VIEWS[state],
    action: open ? "check_again" : "none",
    amountMinor: paidMinor > 0 ? paidMinor : amountMinor,
    message,
  };
}

const CONTACT = { action: "contact", payable: false, tone: "attention" } as const;
const PRESS_AGAIN = { action: "none", payable: true, tone: "attention" } as const;
const NO_PAY = { action: "none", payable: false, tone: "attention" } as const;

const REFUSAL_VIEWS = {
  already_paid: { action: "none", payable: false, title: "Paid", tone: "done" },
  invalid_request: { ...PRESS_AGAIN, title: "The payment page did not open" },
  link_out_of_date: { ...CONTACT, title: "Please contact us before you pay" },
  not_found: { ...NO_PAY, action: "view_trip", title: "Invoice not found" },
  nothing_due: { ...NO_PAY, title: "Nothing due", tone: "done" },
  origin_not_allowed: { ...NO_PAY, title: "The payment page did not open" },
  payment_processing: {
    action: "check_again",
    payable: false,
    title: "Payment on its way to your invoice",
    tone: "plain",
  },
  payment_unconfirmed: {
    ...NO_PAY,
    action: "try_later",
    title: "We could not confirm this yet",
  },
  payments_off: { ...NO_PAY, title: "Online payment is not available" },
  phone_required: { ...NO_PAY, action: "add_phone", title: "Your phone number is needed" },
  provider_refused: { ...CONTACT, title: "The payment page did not open" },
  provider_unavailable: { ...PRESS_AGAIN, title: "The payment page did not open" },
  request_used: { ...PRESS_AGAIN, title: "That payment page is closed" },
  signed_out: { ...NO_PAY, action: "sign_in", title: "You are signed out" },
  too_many_tries: { ...CONTACT, title: "Please contact us to pay" },
  unavailable: { ...PRESS_AGAIN, title: "The payment page did not open" },
} as const satisfies Record<CustomerPaymentCode, Omit<PaymentNoticeView, "message">>;

export function refusalNotice({ code, message }: Refusal): PaymentNoticeView {
  return { ...REFUSAL_VIEWS[code], message };
}

/** The check itself got no answer, so nothing is known: neither paid nor unpaid. */
export const NO_ANSWER_NOTICE: PaymentNoticeView = {
  action: "check_again",
  message:
    "We could not reach Citius to check your payment. If you have just paid, please do not pay again until this page says what became of it.",
  payable: false,
  title: "We could not check your payment",
  tone: "attention",
};

export const CHECKING_NOTICE: PaymentNoticeView = {
  action: "none",
  message: "We are asking what became of your payment. This takes a few seconds.",
  payable: false,
  title: "Checking your payment",
  tone: "plain",
};

/** What pressing Pay means, said beside it. */
export function payHint(invoice: InvoiceView) {
  const { amountMinor, fromCitius, restMinor } = nextPage(invoice);
  if (!fromCitius) {
    return "You pay on Cashfree’s secure page and come back here.";
  }
  return restMinor > 0
    ? `Citius asked for ${amountText(amountMinor)} of this invoice now. Come back to this page afterwards to pay the other ${amountText(restMinor)}.`
    : "You pay on Cashfree’s secure page. Come back to this page afterwards to see it here.";
}
