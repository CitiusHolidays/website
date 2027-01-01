import { isBookingOrderId } from "../../../convex/lib/bookingProviderIds";
import { isRuntimeNumber, isRuntimeString } from "../../../convex/lib/runtimeValues";
import { isJsonObject, type JsonObject, type JsonValue } from "../jsonValue";
import { parseCashfreeJson } from "./json";
import { rupeesToMinor } from "./money";

/** What the payment-link ledger is told. Amounts are paise. */
export type CashfreeLinkEvent =
  | {
      amountMinor: number;
      currency: string;
      kind: "payment";
      linkId?: string;
      orderId: string;
      paymentId: string;
    }
  | { amountMinor: number; kind: "link_order"; linkId: string; orderId: string }
  | { kind: "link_status"; linkId: string; status: "cancelled" | "expired" }
  | {
      amountMinor: number;
      automatic: boolean;
      kind: "refund";
      orderId?: string;
      paymentId?: string;
      refundId: string;
    };

/** The parts of a booking mutation's answer this handler acts on. */
export interface BookingEventResult {
  /** Set when nothing was done because no booking matches the event. */
  message?: string;
  /** Why the payment is with staff instead of on a booking. */
  paymentHold?: string;
  paymentMismatch?: boolean;
  /** The payment had already been refunded in full, so it confirms nothing. */
  paymentRefunded?: boolean;
  /** The booking's status afterwards. */
  status?: string;
  success?: boolean;
}

export interface CashfreeWebhookDeps {
  confirmBookingByOrderId: (args: {
    orderId: string;
    paidAmount: number;
    paidCurrency: string;
    paymentId: string;
    providerEventId: string;
    reason: string;
    serverSecret: string;
  }) => Promise<BookingEventResult>;
  getServerSecret: () => string | null;
  markPaymentFailedByOrderId: (args: {
    orderId: string;
    paymentId: string;
    providerEventId: string;
    reason: string;
    serverSecret: string;
  }) => Promise<BookingEventResult>;
  markRefundedByPaymentId: (args: {
    orderId?: string;
    paymentId: string;
    reason: string;
    refundAmount: number;
    refundId: string;
    serverSecret: string;
  }) => Promise<BookingEventResult>;
  recordLinkEvent: (args: {
    event: CashfreeLinkEvent;
    serverSecret: string;
  }) => Promise<{ outcome: "applied" | "duplicate" | "unmatched" }>;
}

export interface CashfreeWebhookResult {
  action: string;
  received: true;
}

/**
 * A signed event this handler cannot read safely. The message names the field, never its value, and
 * then the event by its type and provider ids, so that its money can be found in Cashfree.
 */
export class CashfreeWebhookPayloadError extends Error {
  readonly problem: string;

  constructor(problem: string, event = "") {
    super(`Invalid Cashfree webhook payload: ${problem}${event && ` (${event})`}`);
    this.name = "CashfreeWebhookPayloadError";
    this.problem = problem;
  }
}

/** The payment mutation secret is missing here or differs from Convex's, so nothing was applied. */
export class CashfreeWebhookConfigurationError extends Error {
  readonly cause?: unknown;

  constructor(cause?: unknown) {
    super("Payment mutation secret is not configured");
    this.name = "CashfreeWebhookConfigurationError";
    this.cause = cause;
  }
}

type CashfreeEvent =
  | { kind: "ignored" }
  | {
      amountMinor: number;
      currency: string;
      kind: "payment_success";
      linkId?: string;
      orderId: string;
      paymentId: string;
    }
  | { kind: "payment_failed"; orderId: string; paymentId: string }
  | {
      amountMinor: number;
      automatic: boolean;
      kind: "refund";
      orderId?: string;
      paymentId?: string;
      refundId: string;
    }
  | { events: CashfreeLinkEvent[]; kind: "link" };

const EVENT_TYPE = /^[A-Z][A-Z0-9_]{0,63}$/;
/**
 * Ids that Cashfree or this site made up. Anything else in an id's place could be free text about
 * a person, a phone number included.
 */
const LOGGABLE_IDS = {
  cf_link_id: /^\d{1,30}$/,
  cf_payment_id: /^\d{1,30}$/,
  cf_refund_id: /^\d{1,30}$/,
  link_id: /^cit_[A-Za-z0-9_-]{1,46}$/,
  order_id: /^(?:cit|CFPay)_[A-Za-z0-9_-]{1,60}$/,
};
const LINK_ENDINGS = new Map<JsonValue, "cancelled" | "expired">([
  ["CANCELLED", "cancelled"],
  ["EXPIRED", "expired"],
]);

/**
 * Cashfree sends the same id as a number in one event and as text in another. A number too long
 * for JavaScript has already become text of its own digits in parseCashfreeJson.
 */
function idText(value: JsonValue): string | undefined {
  if (isRuntimeNumber(value)) {
    return Number.isSafeInteger(value) && value >= 0 ? String(value) : undefined;
  }
  return isRuntimeString(value) && value.trim() ? value.trim() : undefined;
}

function requireId(object: JsonObject, field: string) {
  const id = idText(object[field]);
  if (!id) {
    throw new CashfreeWebhookPayloadError(`${field} is missing or not an id`);
  }
  return id;
}

function requireAmount(object: JsonObject, field: string) {
  const minor = rupeesToMinor(object[field]);
  if (!minor) {
    throw new CashfreeWebhookPayloadError(`${field} is not an amount`);
  }
  return minor;
}

function requireObject(object: JsonObject, field: string): JsonObject {
  const value = object[field];
  if (!isJsonObject(value)) {
    throw new CashfreeWebhookPayloadError(`${field} is missing`);
  }
  return value;
}

function readPaymentSuccess(data: JsonObject): CashfreeEvent {
  const order = requireObject(data, "order");
  const payment = requireObject(data, "payment");
  if (payment.payment_status !== "SUCCESS") {
    throw new CashfreeWebhookPayloadError("payment_status is not SUCCESS");
  }
  const currency = order.order_currency;
  if (!(isRuntimeString(currency) && currency)) {
    throw new CashfreeWebhookPayloadError("order_currency is missing");
  }
  const linkId = isJsonObject(order.order_tags) ? idText(order.order_tags.link_id) : undefined;
  return {
    // payment_amount can include a fee the customer paid on top; the order is what was owed.
    amountMinor: requireAmount(order, "order_amount"),
    currency,
    kind: "payment_success",
    linkId,
    orderId: requireId(order, "order_id"),
    paymentId: requireId(payment, "cf_payment_id"),
  };
}

function readPaymentFailed(data: JsonObject): CashfreeEvent {
  return {
    kind: "payment_failed",
    orderId: requireId(requireObject(data, "order"), "order_id"),
    paymentId: requireId(requireObject(data, "payment"), "cf_payment_id"),
  };
}

function readRefund(refund: JsonObject, automatic: boolean): CashfreeEvent {
  // Cashfree also reports a refund it gave up on. Only a successful one moved money.
  if (refund.refund_status !== "SUCCESS") {
    return { kind: "ignored" };
  }
  const orderId = idText(refund.order_id);
  const paymentId = idText(refund.cf_payment_id);
  if (!(paymentId || (orderId && !isBookingOrderId(orderId)))) {
    throw new CashfreeWebhookPayloadError("cf_payment_id is missing or not an id");
  }
  return {
    amountMinor: requireAmount(refund, "refund_amount"),
    automatic,
    kind: "refund",
    orderId,
    paymentId,
    refundId: requireId(refund, "cf_refund_id"),
  };
}

function readLinkEvent(data: JsonObject): CashfreeEvent {
  const linkId = requireId(data, "link_id");
  const events: CashfreeLinkEvent[] = [];
  const { order } = data;
  if (isJsonObject(order) && order.transaction_status === "SUCCESS") {
    events.push({
      amountMinor: requireAmount(order, "order_amount"),
      kind: "link_order",
      linkId,
      orderId: requireId(order, "order_id"),
    });
  }
  const status = LINK_ENDINGS.get(data.link_status);
  if (status) {
    events.push({ kind: "link_status", linkId, status });
  }
  return { events, kind: "link" };
}

function readEvent(type: string, data: JsonObject): CashfreeEvent {
  switch (type) {
    case "PAYMENT_SUCCESS_WEBHOOK":
      return readPaymentSuccess(data);
    case "PAYMENT_FAILED_WEBHOOK":
      return readPaymentFailed(data);
    case "REFUND_STATUS_WEBHOOK":
      return readRefund(requireObject(data, "refund"), false);
    case "AUTO_REFUND_STATUS_WEBHOOK":
      return readRefund(requireObject(data, "auto_refund"), true);
    case "PAYMENT_LINK_EVENT":
      return readLinkEvent(data);
    default:
      return { kind: "ignored" };
  }
}

/** The type and ids of an event that could not be read, as far as they are safe to write down. */
function describeEvent({ data, type }: JsonObject) {
  const parts = isJsonObject(data) ? [data, ...Object.values(data).filter(isJsonObject)] : [];
  const ids = Object.entries(LOGGABLE_IDS).flatMap(([field, allowed]) => {
    const id = parts.map((part) => idText(part[field])).find((text) => text && allowed.test(text));
    return id ? [`${field} ${id}`] : [];
  });
  return [isRuntimeString(type) && EVENT_TYPE.test(type) ? type : "no type", ...ids].join(", ");
}

function readBody(text: string): JsonObject {
  let body: JsonValue;
  try {
    body = parseCashfreeJson(text);
  } catch {
    body = undefined;
  }
  if (!isJsonObject(body)) {
    throw new CashfreeWebhookPayloadError("the body is not a JSON object");
  }
  return body;
}

function readTypedEvent(body: JsonObject) {
  const { data, type } = body;
  try {
    if (!(isRuntimeString(type) && EVENT_TYPE.test(type))) {
      throw new CashfreeWebhookPayloadError("type is missing");
    }
    return { event: readEvent(type, isJsonObject(data) ? data : {}), type };
  } catch (cause) {
    if (cause instanceof CashfreeWebhookPayloadError) {
      // biome-ignore lint/style/useErrorCause: the same error, now naming its event.
      throw new CashfreeWebhookPayloadError(cause.problem, describeEvent(body));
    }
    throw cause;
  }
}

function requireServerSecret(deps: CashfreeWebhookDeps) {
  const serverSecret = deps.getServerSecret();
  if (!serverSecret?.trim()) {
    throw new CashfreeWebhookConfigurationError();
  }
  return serverSecret;
}

function done(action: string): CashfreeWebhookResult {
  return { action, received: true };
}

/** Acknowledged, so Cashfree stops retrying, but never without a trace. Provider ids only. */
function logForStaff(problem: string, ids: Array<string | undefined>) {
  console.error(`Cashfree ${problem}: ${ids.filter(Boolean).join(" ")}`);
}

async function sendToLinks(
  events: CashfreeLinkEvent[],
  deps: CashfreeWebhookDeps
): Promise<CashfreeWebhookResult> {
  if (events.length === 0) {
    return done("ignored");
  }
  const serverSecret = requireServerSecret(deps);
  const outcomes: string[] = [];
  for (const event of events) {
    // biome-ignore lint/performance/noAwaitInLoops: a link's money is recorded before its ending.
    const { outcome } = await deps.recordLinkEvent({ event, serverSecret });
    outcomes.push(`${event.kind}.${outcome}`);
    if (outcome === "unmatched") {
      logForStaff(`${event.kind} matched no payment link`, [
        "linkId" in event ? event.linkId : undefined,
        "orderId" in event ? event.orderId : undefined,
        "paymentId" in event ? event.paymentId : undefined,
        "refundId" in event ? event.refundId : undefined,
      ]);
    }
  }
  return done(`link.${outcomes.join("+")}`);
}

async function confirmBooking(
  event: Extract<CashfreeEvent, { kind: "payment_success" }>,
  type: string,
  deps: CashfreeWebhookDeps
) {
  const { orderId, paymentId } = event;
  const result = await deps.confirmBookingByOrderId({
    orderId,
    paidAmount: event.amountMinor,
    paidCurrency: event.currency,
    paymentId,
    providerEventId: `cashfree:payment_success:${paymentId}`,
    reason: `Cashfree ${type}`,
    serverSecret: requireServerSecret(deps),
  });
  const ids = [paymentId, orderId];
  if (result.paymentMismatch) {
    logForStaff("payment does not match the booking amount", ids);
    return done("booking.amount_mismatch");
  }
  if (result.paymentHold) {
    logForStaff(`payment is held for staff (${result.paymentHold})`, ids);
    return done("booking.held");
  }
  if (result.paymentRefunded) {
    return done("booking.already_refunded");
  }
  if (result.message) {
    logForStaff("payment matched no booking", ids);
  }
  return done("booking.payment");
}

async function failBooking(
  event: Extract<CashfreeEvent, { kind: "payment_failed" }>,
  type: string,
  deps: CashfreeWebhookDeps
) {
  const { orderId, paymentId } = event;
  const result = await deps.markPaymentFailedByOrderId({
    orderId,
    paymentId,
    providerEventId: `cashfree:payment_failed:${paymentId}`,
    reason: `Cashfree ${type}`,
    serverSecret: requireServerSecret(deps),
  });
  if (result.message) {
    logForStaff("failed payment matched no booking", [paymentId, orderId]);
  }
  return done("booking.payment_failed");
}

async function applyRefund(
  event: Extract<CashfreeEvent, { kind: "refund" }>,
  type: string,
  deps: CashfreeWebhookDeps
): Promise<CashfreeWebhookResult> {
  const { orderId, paymentId, refundId } = event;
  const forLinks = Boolean(orderId && !isBookingOrderId(orderId));
  if (forLinks || !paymentId) {
    return await sendToLinks([event], deps);
  }
  const result = await deps.markRefundedByPaymentId({
    orderId,
    paymentId,
    reason: `Cashfree ${type}`,
    refundAmount: event.amountMinor,
    refundId,
    serverSecret: requireServerSecret(deps),
  });
  if (!result.message) {
    return done("booking.refund");
  }
  if (!orderId) {
    // Nothing says whose payment this was, and no booking knows it: it may be a payment link's.
    return await sendToLinks([event], deps);
  }
  logForStaff("refund matched no booking", [refundId, paymentId, orderId]);
  return done("booking.refund");
}

async function applyEvent(event: CashfreeEvent, type: string, deps: CashfreeWebhookDeps) {
  switch (event.kind) {
    case "payment_success": {
      if (isBookingOrderId(event.orderId)) {
        return await confirmBooking(event, type, deps);
      }
      return await sendToLinks([{ ...event, kind: "payment" }], deps);
    }
    case "payment_failed":
      // A failed attempt on a payment link took no money, and the link stays payable.
      return isBookingOrderId(event.orderId)
        ? await failBooking(event, type, deps)
        : done("ignored");
    case "refund":
      return await applyRefund(event, type, deps);
    case "link":
      return await sendToLinks(event.events, deps);
    default:
      return done("ignored");
  }
}

function isSecretRejection(cause: unknown) {
  return (
    cause instanceof Error && "data" in cause && cause.data === "Invalid payment mutation secret"
  );
}

/** Applies one event whose signature has been verified. `text` is the body exactly as sent. */
export async function processCashfreeWebhook(
  text: string,
  deps: CashfreeWebhookDeps
): Promise<CashfreeWebhookResult> {
  const { event, type } = readTypedEvent(readBody(text));
  try {
    return await applyEvent(event, type, deps);
  } catch (cause) {
    if (isSecretRejection(cause)) {
      // biome-ignore lint/style/useErrorCause: the constructor keeps it as the cause.
      throw new CashfreeWebhookConfigurationError(cause);
    }
    throw cause;
  }
}
