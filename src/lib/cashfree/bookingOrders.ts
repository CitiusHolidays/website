import { isJsonObject, type JsonObject, type JsonValue } from "../jsonValue";
import { isRuntimeString } from "../runtimeValues";
import { type CashfreeConfig, cashfreeRequest } from "./client";
import { minorToRupees, rupeesToMinor } from "./money";

interface RequestOptions {
  config?: CashfreeConfig;
  fetchImpl?: typeof fetch;
}

export interface BookingOrderInput {
  /** Paise. */
  amountMinor: number;
  currency: string;
  /** `phone` starts with "+" and the country code. */
  customer: { email: string; id: string; name: string; phone: string };
  orderId: string;
  tags: Record<string, string>;
}

export interface BookingOrder {
  amountMinor: number;
  currency: string;
  orderId: string;
  /** Opens Cashfree's checkout for this order. Not a secret, but only its customer needs it. */
  paymentSessionId: string;
}

export interface CapturedPayment {
  amountMinor: number;
  currency: string;
  paymentId: string;
  /** Paise sent back or on their way back. */
  refundedMinor: number;
}

/** Cashfree answered, but not with what was asked for. Names the call, never its content. */
class CashfreeReplyError extends Error {
  constructor(call: string) {
    super(`Cashfree's answer to ${call} does not match the request`);
    this.name = "CashfreeReplyError";
  }
}

const NOT_ALPHANUMERIC = /[^A-Za-z0-9]/g;
const TAG_LENGTH = 200;

function customerDetails({ email, id, name, phone }: BookingOrderInput["customer"]) {
  const details: JsonObject = {
    customer_id: id.replace(NOT_ALPHANUMERIC, "").slice(0, 50),
    customer_phone: phone,
  };
  if (email.trim()) {
    details.customer_email = email.trim();
  }
  // Cashfree refuses a name outside 3 to 100 characters, and does not need one.
  const fullName = name.trim();
  if (fullName.length >= 3 && fullName.length <= 100) {
    details.customer_name = fullName;
  }
  return details;
}

function isForOrder(value: JsonValue, order: { amountMinor: number; currency: string }) {
  return (
    isJsonObject(value) &&
    rupeesToMinor(value.order_amount) === order.amountMinor &&
    value.order_currency === order.currency
  );
}

export async function createBookingOrder(
  input: BookingOrderInput,
  options?: RequestOptions
): Promise<BookingOrder> {
  const { amountMinor, currency, orderId } = input;
  const reply = await cashfreeRequest(
    {
      body: {
        customer_details: customerDetails(input.customer),
        order_amount: minorToRupees(amountMinor),
        order_currency: currency,
        order_id: orderId,
        order_tags: Object.fromEntries(
          Object.entries(input.tags).map(([key, value]) => [key, value.slice(0, TAG_LENGTH)])
        ),
      },
      method: "POST",
      path: "/orders",
    },
    options
  );
  const session = isJsonObject(reply) ? reply.payment_session_id : undefined;
  if (
    !(
      isJsonObject(reply) &&
      reply.order_id === orderId &&
      isForOrder(reply, input) &&
      isRuntimeString(session) &&
      session
    )
  ) {
    throw new CashfreeReplyError("a new order");
  }
  return { amountMinor, currency, orderId, paymentSessionId: session };
}

/** Refunds that will not happen. Every other state, a new one included, may be money going back. */
const DEAD_REFUNDS = new Set<JsonValue>(["CANCELLED", "REJECTED"]);

function paymentIdOf(value: JsonObject) {
  return String(value.cf_payment_id ?? "").trim();
}

/** What an order's refunds take from each payment, in paise. Refunds it cannot place are refused. */
function refundedByPayment(orderId: string, refunds: JsonValue) {
  if (!Array.isArray(refunds)) {
    throw new CashfreeReplyError("a refund lookup");
  }
  const totals = new Map<string, number>();
  for (const refund of refunds) {
    if (isJsonObject(refund) && DEAD_REFUNDS.has(refund.refund_status)) {
      continue;
    }
    const amountMinor = isJsonObject(refund) ? rupeesToMinor(refund.refund_amount) : null;
    const paymentId = isJsonObject(refund) ? paymentIdOf(refund) : "";
    if (!(isJsonObject(refund) && refund.order_id === orderId && paymentId && amountMinor)) {
      throw new CashfreeReplyError("a refund lookup");
    }
    totals.set(paymentId, (totals.get(paymentId) ?? 0) + amountMinor);
  }
  return totals;
}

/**
 * The payments that went through for an order, each for what the order asked (`payment_amount`
 * can include a fee the customer paid on top) and with what was refunded of it, because Cashfree
 * keeps calling a refunded payment successful. A customer who tried twice can have two.
 */
export async function fetchCapturedPayments(
  orderId: string,
  options?: RequestOptions
): Promise<CapturedPayment[]> {
  const path = `/orders/${encodeURIComponent(orderId)}`;
  const [order, payments] = await Promise.all([
    cashfreeRequest({ method: "GET", path }, options),
    cashfreeRequest({ method: "GET", path: `${path}/payments` }, options),
  ]);
  const amountMinor = isJsonObject(order) ? rupeesToMinor(order.order_amount) : null;
  const currency = isJsonObject(order) ? order.order_currency : undefined;
  if (
    !(
      isJsonObject(order) &&
      order.order_id === orderId &&
      amountMinor !== null &&
      isRuntimeString(currency) &&
      Array.isArray(payments)
    )
  ) {
    throw new CashfreeReplyError("an order lookup");
  }
  const captured = payments.flatMap((payment) => {
    if (
      !(
        isJsonObject(payment) &&
        payment.payment_status === "SUCCESS" &&
        payment.is_captured === true
      )
    ) {
      return [];
    }
    const paymentId = paymentIdOf(payment);
    if (
      !paymentId ||
      payment.order_id !== orderId ||
      !isForOrder(payment, { amountMinor, currency })
    ) {
      throw new CashfreeReplyError("a payment lookup");
    }
    return [{ amountMinor, currency, paymentId }];
  });
  if (captured.length === 0) {
    return [];
  }
  const refunded = refundedByPayment(
    orderId,
    await cashfreeRequest({ method: "GET", path: `${path}/refunds` }, options)
  );
  return captured.map((payment) => ({
    ...payment,
    refundedMinor: refunded.get(payment.paymentId) ?? 0,
  }));
}
