export type AiCapability = "concierge" | "journeyPlanner";

/** Cashfree's order id rule (3 to 45 characters) behind our own prefix. */
const CASHFREE_ORDER_ID_PATTERN = /^cit_bk_[a-zA-Z0-9_-]{8,38}$/;
/** Cashfree takes no order below 1.00. */
const CASHFREE_MINIMUM_ORDER_MINOR = 100;

export interface AiProviderBoundaryInput<Message> {
  capability: AiCapability;
  maxOutputTokens: number;
  messages: readonly Message[];
  models: readonly string[];
  system: string;
  totalTimeoutMs: number;
}

export function prepareAiProviderBoundary<Message>(input: AiProviderBoundaryInput<Message>) {
  if (
    input.messages.length === 0 ||
    input.models.length === 0 ||
    !input.models.every((model) => model.trim().length > 0) ||
    input.system.trim().length === 0 ||
    !Number.isSafeInteger(input.maxOutputTokens) ||
    input.maxOutputTokens <= 0 ||
    !Number.isSafeInteger(input.totalTimeoutMs) ||
    input.totalTimeoutMs <= 0
  ) {
    throw new Error("AI_PROVIDER_BOUNDARY_INVALID");
  }
  return input;
}

export async function executeAiProviderOrchestration<Message, Result>(
  input: AiProviderBoundaryInput<Message>,
  dispatch: (prepared: AiProviderBoundaryInput<Message>) => Promise<Result>
) {
  return await dispatch(prepareAiProviderBoundary(input));
}

export interface PreparedCashfreeCheckout {
  /** Integer minor units (paise). */
  totalAmount: number;
  trip: { id: string; name: string };
  user: { email: string; id: string; name: string; phoneNumber?: string | null };
}

/**
 * The checks a new checkout order must pass before Cashfree is asked for one.
 * `orderId` is ours: the webhook knows a booking's order by the `cit_bk_` start.
 */
export function prepareCashfreeNewOrderBoundary(input: {
  checkout: PreparedCashfreeCheckout;
  currency: string;
  orderId: string;
  travelers: number;
}) {
  const { trip, user } = input.checkout;
  const amountMinor = input.checkout.totalAmount;
  const amountIsValid =
    Number.isSafeInteger(amountMinor) && amountMinor >= CASHFREE_MINIMUM_ORDER_MINOR;
  const travelerCountIsValid =
    Number.isInteger(input.travelers) && input.travelers >= 1 && input.travelers <= 10;
  const providerInputIsValid =
    ["INR", "USD"].includes(input.currency) && CASHFREE_ORDER_ID_PATTERN.test(input.orderId);
  const customerPhone = user.phoneNumber?.trim();
  const checkoutIdentityIsValid =
    trip.id && trip.name && user.id && user.email && user.name && customerPhone;
  if (!(amountIsValid && travelerCountIsValid && providerInputIsValid && checkoutIdentityIsValid)) {
    throw new Error("CASHFREE_NEW_ORDER_BOUNDARY_INVALID");
  }
  return {
    amountMinor,
    currency: input.currency,
    customer: { email: user.email, id: user.id, name: user.name, phone: customerPhone },
    orderId: input.orderId,
    tags: { travelers: input.travelers.toString(), tripId: trip.id, tripName: trip.name },
  };
}

export interface CashfreeNewOrderOrchestrationPorts<ProviderOrder, PendingBooking> {
  createPendingBooking: (providerOrder: ProviderOrder) => Promise<PendingBooking>;
  createProviderOrder: (
    input: ReturnType<typeof prepareCashfreeNewOrderBoundary>
  ) => Promise<ProviderOrder>;
}

export async function executeCashfreeNewOrderOrchestration<ProviderOrder, PendingBooking>(
  input: Parameters<typeof prepareCashfreeNewOrderBoundary>[0],
  ports: CashfreeNewOrderOrchestrationPorts<ProviderOrder, PendingBooking>
) {
  const providerOrder = await ports.createProviderOrder(prepareCashfreeNewOrderBoundary(input));
  const pendingBooking = await ports.createPendingBooking(providerOrder);
  return { pendingBooking, providerOrder };
}
