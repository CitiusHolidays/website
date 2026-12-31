import type { PaymentLinkStatus } from "@convex/crm/lib/paymentLinkMoney";
import { rupeesToMinor } from "@/lib/cashfree/money";
import { isJsonObject } from "@/lib/jsonValue";
import { isRuntimeBoolean, isRuntimeNumber, isRuntimeString } from "@/lib/runtimeValues";

export const PAYMENT_LINK_BODY_LIMIT_BYTES = 8192;

/**
 * What a check learned about a link that stays open here: Cashfree counts it as paid but its notice
 * has not come (`paid`), or does not know it (`unknown`). Neither is to be sent or cancelled.
 */
export type PaymentLinkFinding = "paid" | "unknown";

/**
 * What the portal routes answer. `message` is a plain sentence to show beside the status.
 *
 * `newRequest` comes with every refusal after which the same `clientRequestId` can never make a
 * link again, so the form must take a fresh one before the next press. Without it the form keeps
 * the id: the link may exist, or nothing was written down under the id yet.
 */
export type PaymentLinkResponse =
  | { error: string; newRequest?: true }
  | { id: string; message?: string; status: PaymentLinkStatus; url: string | null }
  | { finding?: PaymentLinkFinding; message?: string; status: PaymentLinkStatus };

/** What became of an invoice's links that ask for too much after staff changed its sums. */
export interface ClosedLinks {
  closed: number;
  /** Paid before they could be closed. The money is added when Cashfree's notice arrives. */
  paid: number;
  /** Cashfree did not confirm it, so they may still be paid. */
  stillOpen: number;
}

interface PaymentLinkRequest {
  amountMinor: number;
  clientRequestId: string;
  customerEmail?: string;
  customerName: string;
  customerPhone: string;
  expiresInDays: number;
  invoiceId: string;
  purpose: string;
  sendEmail: boolean;
  sendSms: boolean;
}

/**
 * The browser's body, with `amount` in rupees read as exact paise. Null when it is not this
 * shape; whether the values are acceptable is decided by crm/paymentLinks:prepare.
 */
export function parsePaymentLinkRequest<Value>(value: Value): PaymentLinkRequest | null {
  if (!isJsonObject(value)) {
    return null;
  }
  const { clientRequestId, customerName, customerPhone, expiresInDays, invoiceId, purpose } = value;
  const { amount, customerEmail, sendEmail, sendSms } = value;
  const amountMinor = isRuntimeNumber(amount) ? rupeesToMinor(amount) : null;
  if (
    amountMinor === null ||
    !isRuntimeString(clientRequestId) ||
    !isRuntimeString(customerName) ||
    !isRuntimeString(customerPhone) ||
    !(customerEmail === undefined || customerEmail === null || isRuntimeString(customerEmail)) ||
    !isRuntimeNumber(expiresInDays) ||
    !isRuntimeString(invoiceId) ||
    !isRuntimeString(purpose) ||
    !isRuntimeBoolean(sendEmail) ||
    !isRuntimeBoolean(sendSms)
  ) {
    return null;
  }
  return {
    amountMinor,
    clientRequestId,
    customerEmail: customerEmail || undefined,
    customerName: customerName.trim(),
    customerPhone,
    expiresInDays,
    invoiceId,
    purpose: purpose.trim(),
    sendEmail,
    sendSms,
  };
}
