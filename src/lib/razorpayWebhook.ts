import { isJsonObject, type JsonObject, type JsonValue } from "./jsonValue";
import { isRuntimeNumber, isRuntimeString } from "./runtimeValues";
export interface RazorpayPaymentEntity {
  /** Paid amount in the currency's minor unit (paise for INR). */
  amount?: unknown;
  currency?: string;
  error_description?: string;
  id?: string;
  order_id?: string;
}

export interface RazorpayRefundEntity {
  amount?: unknown;
  id?: string;
  payment_id?: string;
}

export interface RazorpayWebhookPayload {
  event?: unknown;
  payload?: {
    payment?: {
      entity?: RazorpayPaymentEntity;
    };
    refund?: {
      entity?: RazorpayRefundEntity;
    };
  };
}

function optionalString(entity: JsonObject, key: string) {
  const value = entity[key];
  return isRuntimeString(value) ? value : undefined;
}

function paymentEntityFrom(value: JsonValue): RazorpayPaymentEntity | undefined {
  if (!isJsonObject(value)) {
    return;
  }
  return {
    amount: value.amount,
    currency: optionalString(value, "currency"),
    error_description: optionalString(value, "error_description"),
    id: optionalString(value, "id"),
    order_id: optionalString(value, "order_id"),
  };
}

function refundEntityFrom(value: JsonValue): RazorpayRefundEntity | undefined {
  if (!isJsonObject(value)) {
    return;
  }
  return {
    amount: value.amount,
    id: optionalString(value, "id"),
    payment_id: optionalString(value, "payment_id"),
  };
}

function entityOf(container: JsonValue) {
  return isJsonObject(container) ? container.entity : undefined;
}

/**
 * Narrows a signed provider body to the fields this handler reads. Malformed shapes become absent
 * fields, so the event handlers reject them as invalid payloads instead of failing on property
 * access.
 */
export function parseRazorpayWebhookPayload(body: JsonValue): RazorpayWebhookPayload {
  if (!isJsonObject(body)) {
    return {};
  }
  const inner = isJsonObject(body.payload) ? body.payload : {};
  return {
    event: body.event,
    payload: {
      payment: { entity: paymentEntityFrom(entityOf(inner.payment)) },
      refund: { entity: refundEntityFrom(entityOf(inner.refund)) },
    },
  };
}

export interface BookingTransitionResult {
  alreadyConfirmed?: boolean;
  booking?: { id?: string } | null;
  duplicateEvent?: boolean;
  id?: string;
  ignored?: boolean;
  /** Set when nothing was done because no booking matches the event. */
  message?: string;
  /** Why the payment is with staff instead of on a booking. */
  paymentHold?: string;
  paymentMismatch?: boolean;
  /** The payment had already been refunded in full, so it confirms nothing. */
  paymentRefunded?: boolean;
  status?: string;
  success?: boolean;
}

export interface RazorpayWebhookDeps {
  confirmBookingByOrderId: (args: {
    orderId: string;
    paidAmount: number;
    paidCurrency: string;
    paymentId: string;
    providerEventId: string;
    reason: string;
    serverSecret: string;
  }) => Promise<BookingTransitionResult>;
  getServerSecret: () => string | null;
  markPaymentFailedByOrderId: (args: {
    orderId: string;
    paymentId: string;
    providerEventId: string;
    reason: string;
    serverSecret: string;
  }) => Promise<BookingTransitionResult>;
  markRefundedByPaymentId: (args: {
    orderId?: string;
    paymentId: string;
    providerEventId: string;
    reason: string;
    refundAmount?: number;
    refundId: string;
    serverSecret: string;
  }) => Promise<BookingTransitionResult>;
  recordPaymentAuthorized: (args: {
    orderId: string;
    paymentId: string;
    providerEventId: string;
    reason: string;
    serverSecret: string;
  }) => Promise<BookingTransitionResult>;
}

export interface RazorpayWebhookResult {
  action: string;
  event?: string;
  received: true;
}

export interface RazorpayWebhookErrorResponse {
  body: {
    error: string;
  };
  status: 400 | 500;
}

/** A signed request whose provider payload cannot be safely interpreted. */
export class RazorpayWebhookPayloadError extends Error {
  readonly code = "invalid_webhook_payload";

  constructor(message: string) {
    super(message);
    this.name = "RazorpayWebhookPayloadError";
  }
}

/** Server configuration is unavailable, so no payment mutation may run. */
export class RazorpayWebhookConfigurationError extends Error {
  readonly code = "webhook_not_configured";

  constructor(cause?: unknown) {
    super("Payment mutation secret is not configured", cause === undefined ? undefined : { cause });
    this.name = "RazorpayWebhookConfigurationError";
  }
}

/** A payment-state mutation failed after a valid signed provider event. */
export class RazorpayWebhookMutationError extends Error {
  readonly code = "payment_mutation_unavailable";
  readonly operation: string;

  constructor(operation: string, cause: unknown) {
    super("Payment mutation is temporarily unavailable", { cause });
    this.name = "RazorpayWebhookMutationError";
    this.operation = operation;
  }
}

type RazorpayWebhookFailure =
  | { detail: string; tag: "invalid_payload" }
  | { tag: "invalid_configuration" }
  | { tag: "mutation_unavailable" };

function classifyRazorpayWebhookFailure(cause: unknown): RazorpayWebhookFailure {
  if (cause instanceof SyntaxError) {
    return { detail: "Invalid webhook payload", tag: "invalid_payload" };
  }
  if (cause instanceof RazorpayWebhookPayloadError) {
    return { detail: cause.message, tag: "invalid_payload" };
  }
  if (cause instanceof RazorpayWebhookConfigurationError) {
    return { tag: "invalid_configuration" };
  }
  return { tag: "mutation_unavailable" };
}

function assertNever(_value: never): never {
  throw new Error("Unhandled Razorpay webhook failure");
}

export function mapRazorpayWebhookProcessingError(cause: unknown): RazorpayWebhookErrorResponse {
  const failure = classifyRazorpayWebhookFailure(cause);
  switch (failure.tag) {
    case "invalid_payload":
      return { body: { error: failure.detail }, status: 400 };
    case "invalid_configuration":
      return { body: { error: "Webhook not configured" }, status: 500 };
    case "mutation_unavailable":
      return { body: { error: "Webhook processing failed" }, status: 500 };
    default:
      return assertNever(failure);
  }
}

async function runPaymentMutation<Result>(operation: string, run: () => Promise<Result>) {
  try {
    return await run();
  } catch (cause) {
    const data = cause instanceof Object && "data" in cause ? cause.data : undefined;
    if (data === "Invalid payment mutation secret") {
      // biome-ignore lint/style/useErrorCause: the domain wrapper passes this value to ErrorOptions.cause.
      throw new RazorpayWebhookConfigurationError(cause);
    }
    // biome-ignore lint/style/useErrorCause: the domain wrapper passes this value to ErrorOptions.cause.
    throw new RazorpayWebhookMutationError(operation, cause);
  }
}

function webhookEventMetadata(event: string, entityId: string) {
  return {
    providerEventId: `razorpay:${event}:${entityId}`,
    reason: `Razorpay ${event} webhook`,
  };
}

interface PaymentEntityIdentity {
  orderId: string;
  paymentId: string;
}

interface CapturedPaymentIdentity extends PaymentEntityIdentity {
  paidAmount: number;
  paidCurrency: string;
}

interface RefundEntityIdentity {
  /** Refund amount in the currency's minor unit, when Razorpay supplies a valid one. */
  amount?: number;
  paymentId: string;
  refundId: string;
}

function requirePaymentEntity(
  event: string,
  payment: RazorpayPaymentEntity | undefined
): PaymentEntityIdentity {
  const orderId = payment?.order_id;
  const paymentId = payment?.id;
  if (!isRuntimeString(orderId) || orderId.trim().length === 0) {
    throw new RazorpayWebhookPayloadError(
      `Invalid Razorpay webhook payload: ${event} requires payment.entity.order_id`
    );
  }
  if (!isRuntimeString(paymentId) || paymentId.trim().length === 0) {
    throw new RazorpayWebhookPayloadError(
      `Invalid Razorpay webhook payload: ${event} requires payment.entity.id`
    );
  }
  return { orderId, paymentId };
}

/** A capture confirms a booking only for what Razorpay says was paid, so both fields are required. */
function requireCapturedPayment(
  event: string,
  payment: RazorpayPaymentEntity | undefined
): CapturedPaymentIdentity {
  const identity = requirePaymentEntity(event, payment);
  const amount = payment?.amount;
  const currency = payment?.currency;
  if (!(isRuntimeNumber(amount) && Number.isSafeInteger(amount) && amount >= 0)) {
    throw new RazorpayWebhookPayloadError(
      `Invalid Razorpay webhook payload: ${event} requires payment.entity.amount`
    );
  }
  if (!isRuntimeString(currency) || currency.trim().length === 0) {
    throw new RazorpayWebhookPayloadError(
      `Invalid Razorpay webhook payload: ${event} requires payment.entity.currency`
    );
  }
  return { ...identity, paidAmount: amount, paidCurrency: currency };
}

function requireRefundEntity(
  event: string,
  refund: RazorpayRefundEntity | undefined
): RefundEntityIdentity {
  const paymentId = refund?.payment_id;
  const refundId = refund?.id;
  if (!isRuntimeString(paymentId) || paymentId.trim().length === 0) {
    throw new RazorpayWebhookPayloadError(
      `Invalid Razorpay webhook payload: ${event} requires refund.entity.payment_id`
    );
  }
  if (!isRuntimeString(refundId) || refundId.trim().length === 0) {
    throw new RazorpayWebhookPayloadError(
      `Invalid Razorpay webhook payload: ${event} requires refund.entity.id`
    );
  }
  const amount = refund?.amount;
  return isRuntimeNumber(amount) && Number.isSafeInteger(amount) && amount > 0
    ? { amount, paymentId, refundId }
    : { paymentId, refundId };
}

function requireServerSecret(deps: RazorpayWebhookDeps) {
  const serverSecret = deps.getServerSecret();
  if (!isRuntimeString(serverSecret) || serverSecret.trim().length === 0) {
    throw new RazorpayWebhookConfigurationError();
  }
  return serverSecret;
}

/** Acknowledged, since not every Razorpay payment is a booking, but never without a trace. */
function logUnmatchedEvent(
  event: string,
  ids: { orderId?: string; paymentId: string; refundId?: string },
  result: BookingTransitionResult
) {
  if (result?.message) {
    const named = [ids.paymentId, ids.orderId, ids.refundId].filter(Boolean).join(" ");
    console.error(`Razorpay ${event} matched no booking: ${named}`);
  }
}

async function handlePaymentAuthorized(
  payment: RazorpayPaymentEntity | undefined,
  deps: RazorpayWebhookDeps
): Promise<RazorpayWebhookResult> {
  const { orderId, paymentId } = requirePaymentEntity("payment.authorized", payment);
  const serverSecret = requireServerSecret(deps);

  const result = await runPaymentMutation("record Razorpay payment authorization", () =>
    deps.recordPaymentAuthorized({
      orderId,
      paymentId,
      ...webhookEventMetadata("payment.authorized", paymentId),
      serverSecret,
    })
  );
  logUnmatchedEvent("payment.authorized", { orderId, paymentId }, result);
  return { action: "payment.authorized", received: true };
}

async function handlePaymentCaptured(
  payment: RazorpayPaymentEntity | undefined,
  deps: RazorpayWebhookDeps
): Promise<RazorpayWebhookResult> {
  const { orderId, paidAmount, paidCurrency, paymentId } = requireCapturedPayment(
    "payment.captured",
    payment
  );
  const serverSecret = requireServerSecret(deps);

  const result = await runPaymentMutation("confirm Razorpay booking from webhook", () =>
    deps.confirmBookingByOrderId({
      orderId,
      paidAmount,
      paidCurrency,
      paymentId,
      ...webhookEventMetadata("payment.captured", paymentId),
      serverSecret,
    })
  );
  if (result?.paymentMismatch) {
    // Acknowledged so Razorpay stops retrying; the booking records the mismatch for staff.
    console.error(
      `Razorpay capture ${paymentId} for order ${orderId} does not match the booking amount`
    );
    return { action: "payment.amount_mismatch", received: true };
  }
  if (result?.paymentHold) {
    // Acknowledged too: the case is recorded for staff, and a retry could not change it.
    console.error(
      `Razorpay capture ${paymentId} for order ${orderId} is held for staff: ${result.paymentHold}`
    );
    return { action: "payment.held", received: true };
  }
  if (result?.paymentRefunded) {
    return { action: "payment.already_refunded", received: true };
  }
  logUnmatchedEvent("payment.captured", { orderId, paymentId }, result);
  return { action: "payment.captured", received: true };
}

async function handlePaymentFailed(
  payment: RazorpayPaymentEntity | undefined,
  deps: RazorpayWebhookDeps
): Promise<RazorpayWebhookResult> {
  const { orderId, paymentId } = requirePaymentEntity("payment.failed", payment);
  const serverSecret = requireServerSecret(deps);

  const result = await runPaymentMutation("mark Razorpay booking failed", () =>
    deps.markPaymentFailedByOrderId({
      orderId,
      paymentId,
      ...webhookEventMetadata("payment.failed", paymentId),
      serverSecret,
    })
  );
  logUnmatchedEvent("payment.failed", { orderId, paymentId }, result);
  return { action: "payment.failed", received: true };
}

async function handleRefundCreated(
  refund: RazorpayRefundEntity | undefined,
  payment: RazorpayPaymentEntity | undefined,
  deps: RazorpayWebhookDeps
): Promise<RazorpayWebhookResult> {
  const { amount, paymentId, refundId } = requireRefundEntity("refund.created", refund);
  const serverSecret = requireServerSecret(deps);

  const refundArgs: Parameters<RazorpayWebhookDeps["markRefundedByPaymentId"]>[0] = {
    paymentId,
    ...webhookEventMetadata("refund.created", refundId),
    refundId,
    serverSecret,
  };
  if (amount !== undefined) {
    refundArgs.refundAmount = amount;
  }
  if (payment?.id === paymentId && payment.order_id) {
    refundArgs.orderId = payment.order_id;
  }
  const result = await runPaymentMutation("mark Razorpay payment refunded", () =>
    deps.markRefundedByPaymentId(refundArgs)
  );
  logUnmatchedEvent("refund.created", refundArgs, result);
  return { action: "refund.created", received: true };
}

export async function processRazorpayWebhookEvent(
  payload: RazorpayWebhookPayload | null | undefined,
  deps: RazorpayWebhookDeps
): Promise<RazorpayWebhookResult> {
  const event = isRuntimeString(payload?.event) ? payload.event : "";
  if (!event) {
    throw new RazorpayWebhookPayloadError("Invalid Razorpay webhook payload: event is required");
  }
  const paymentEntity = payload?.payload?.payment?.entity;

  const handlers = new Map([
    ["payment.authorized", () => handlePaymentAuthorized(paymentEntity, deps)],
    ["payment.captured", () => handlePaymentCaptured(paymentEntity, deps)],
    ["payment.failed", () => handlePaymentFailed(paymentEntity, deps)],
    [
      "refund.created",
      () => handleRefundCreated(payload?.payload?.refund?.entity, paymentEntity, deps),
    ],
  ]);
  const handleEvent = handlers.get(event);
  return handleEvent ? await handleEvent() : { action: "ignored", event, received: true };
}
