import type { PaymentLinkStatus } from "@convex/crm/lib/paymentLinkMoney";
import { rupeesToMinor } from "@/lib/cashfree/money";
import { isJsonObject } from "@/lib/jsonValue";
import { isRuntimeBoolean, isRuntimeNumber, isRuntimeString } from "@/lib/runtimeValues";

export const PAYMENT_LINK_BODY_LIMIT_BYTES = 8192;

/** What the portal routes answer. `message` is a plain sentence to show beside the status. */
export type PaymentLinkResponse =
  | { error: string }
  | { id: string; message?: string; status: PaymentLinkStatus; url: string | null }
  | { message?: string; status: PaymentLinkStatus };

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
    ...(customerEmail ? { customerEmail } : {}),
    customerName: customerName.trim(),
    customerPhone,
    expiresInDays,
    invoiceId,
    purpose: purpose.trim(),
    sendEmail,
    sendSms,
  };
}
