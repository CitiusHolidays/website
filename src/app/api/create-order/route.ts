/**
 * API Route: Create a booking payment order
 * POST /api/create-order
 *
 * Creates a Cashfree order for a trip booking and the pending booking that owes exactly its
 * amount. Returns what Cashfree's browser checkout needs to take the payment.
 */

import { executeCashfreeNewOrderOrchestration } from "@convex/crm/lib/majorCapabilityPreparation";
import { readPhoneNumber } from "@convex/lib/phoneNumber";
import { anyApi } from "convex/server";
import { NextResponse } from "next/server";
import { fetchAuthMutation, fetchAuthQuery } from "@/lib/auth-server";
import { newBookingOrderId } from "@/lib/cashfree/bookingOrderId";
import {
  type BookingOrder,
  type BookingOrderInput,
  createBookingOrder,
} from "@/lib/cashfree/bookingOrders";
import { type CashfreeConfig, readCashfreeConfig } from "@/lib/cashfree/client";
import { isCrossSiteBrowserRequest } from "@/lib/http/crossSiteRequest";
import type { JsonObject, JsonValue } from "@/lib/jsonValue";
import { withApiRequestLogging } from "@/lib/observability/api-log";
import {
  type OperationalControlDecision,
  resolveOperationalControl,
} from "@/lib/operationalControls/runtimeService";
import { describeFailure, getPaymentMutationSecret } from "@/lib/paymentVerification";
import { isRuntimeNumber, isRuntimeObject, isRuntimeString } from "../../../lib/runtimeValues";

const AVAILABLE_SEATS_ERROR_PATTERN = /^Only \d+ seats available$/;

interface CreateOrderBody {
  currency?: JsonValue;
  notes?: JsonValue;
  travelerDetails?: JsonValue;
  travelers?: JsonValue;
  tripId?: JsonValue;
}

interface PreparedCheckout {
  totalAmount: number;
  trip: {
    id: string;
    name: string;
  };
  user: {
    email: string;
    id: string;
    name: string;
    phoneNumber?: string | null;
  };
}

interface PendingBookingResult {
  booking: {
    id: string;
    status: string;
  };
}

export interface CreateOrderDependencies {
  createPendingBooking: (args: JsonObject) => Promise<JsonValue>;
  createProviderOrder: (input: BookingOrderInput, config: CashfreeConfig) => Promise<BookingOrder>;
  ensureProfile: () => Promise<JsonValue>;
  establishIdentity: () => Promise<JsonValue>;
  getProviderConfig: () => CashfreeConfig | null;
  getServerSecret: () => string | null;
  prepareCheckout: (args: JsonObject) => Promise<JsonValue>;
  resolvePaymentControl: () => Promise<OperationalControlDecision>;
}

export interface CreateOrderOptions {
  deps?: Partial<CreateOrderDependencies>;
  logFailure?: (message: string) => void;
}

type CreateOrderFailureTag =
  | "availability_conflict"
  | "checkout_unavailable"
  | "identity_review_required"
  | "invalid_configuration"
  | "invalid_payload"
  | "mutation_unavailable"
  | "phone_required"
  | "provider_unavailable"
  | "trip_not_found"
  | "unauthorized"
  | "unexpected";

export class CreateOrderDomainError extends Error {
  readonly cause?: unknown;
  readonly tag: CreateOrderFailureTag;

  constructor(tag: CreateOrderFailureTag, cause?: unknown) {
    super(tag);
    this.name = "CreateOrderDomainError";
    this.tag = tag;
    this.cause = cause;
  }
}

function isRecord<Value>(value: Value): value is Value & JsonObject {
  return isRuntimeObject(value) && value !== null && !Array.isArray(value);
}

function structuredFailureData(cause: unknown) {
  return cause && isRuntimeObject(cause) && "data" in cause ? cause.data : undefined;
}

function dependencyFailure(cause: unknown, fallback: CreateOrderFailureTag) {
  if (cause instanceof CreateOrderDomainError) {
    return cause;
  }
  const data = structuredFailureData(cause);
  if (data === "UNAUTHORIZED") {
    return new CreateOrderDomainError("unauthorized", cause);
  }
  if (data === "Trip not found or inactive") {
    return new CreateOrderDomainError("trip_not_found", cause);
  }
  if (isRuntimeString(data) && AVAILABLE_SEATS_ERROR_PATTERN.test(data)) {
    return new CreateOrderDomainError("availability_conflict", cause);
  }
  return new CreateOrderDomainError(fallback, cause);
}

async function runDependency<Result>(
  failureTag: CreateOrderFailureTag,
  operation: () => Promise<Result>
) {
  try {
    return await operation();
  } catch (error) {
    throw dependencyFailure(error, failureTag);
  }
}

function defaultDependencies(): CreateOrderDependencies {
  return {
    createPendingBooking: (args) => fetchAuthMutation(anyApi.bookings.createPendingBooking, args),
    createProviderOrder: (input, config) => createBookingOrder(input, { config }),
    ensureProfile: () => fetchAuthMutation(anyApi.userProfiles.ensureMyProfile, {}),
    establishIdentity: () => fetchAuthMutation(anyApi.userProfiles.establishMyIdentity, {}),
    getProviderConfig: () => readCashfreeConfig(),
    getServerSecret: () => getPaymentMutationSecret(),
    prepareCheckout: (args) => fetchAuthQuery(anyApi.bookings.prepareCheckout, args),
    resolvePaymentControl: () => resolveOperationalControl("payments.cashfree_new_order"),
  };
}

function normalizeTravelers(value: JsonValue) {
  return isRuntimeNumber(value) ? value : 1;
}

export function mapCreateOrderError(cause: unknown) {
  const failure = dependencyFailure(cause, "unexpected");
  const { tag } = failure;
  const responses = {
    availability_conflict: {
      error: "The requested number of seats is no longer available",
      status: 400,
    },
    checkout_unavailable: {
      error: "Checkout is temporarily unavailable. Please try again later.",
      status: 503,
    },
    identity_review_required: {
      error: "Your account identity requires support review before checkout.",
      status: 403,
    },
    invalid_configuration: {
      error: "Checkout is temporarily unavailable. Please try again later.",
      status: 503,
    },
    invalid_payload: { error: "Invalid checkout request", status: 400 },
    mutation_unavailable: {
      error: "Checkout is temporarily unavailable. Please try again later.",
      status: 503,
    },
    phone_required: {
      error:
        "Add your phone number with its country code to your profile, for example +91 98765 43210, then try again. The payment page needs it.",
      status: 400,
    },
    provider_unavailable: {
      error: "Payment gateway error. Please try again later.",
      status: 503,
    },
    trip_not_found: { error: "Trip not found or is no longer available", status: 404 },
    unauthorized: { error: "You must be logged in to continue.", status: 401 },
    unexpected: { error: "Failed to create order. Please try again.", status: 500 },
  } satisfies Record<CreateOrderFailureTag, { error: string; status: number }>;
  const response = responses[tag];
  return NextResponse.json({ error: response.error }, { status: response.status });
}

function parsePreparedCheckout(value: JsonValue): PreparedCheckout {
  if (!(isRecord(value) && isRecord(value.trip) && isRecord(value.user))) {
    throw new CreateOrderDomainError("checkout_unavailable");
  }
  const { totalAmount, trip, user } = value;
  if (
    !(isRuntimeNumber(totalAmount) && Number.isSafeInteger(totalAmount)) ||
    totalAmount <= 0 ||
    !isRuntimeString(trip.id) ||
    !trip.id ||
    !isRuntimeString(trip.name) ||
    !trip.name ||
    !isRuntimeString(user.id) ||
    !user.id ||
    !isRuntimeString(user.email) ||
    !isRuntimeString(user.name) ||
    !user.name
  ) {
    throw new CreateOrderDomainError("checkout_unavailable");
  }
  return {
    totalAmount,
    trip: { id: trip.id, name: trip.name },
    user: {
      email: user.email,
      id: user.id,
      name: user.name,
      phoneNumber: isRuntimeString(user.phoneNumber) ? user.phoneNumber : null,
    },
  };
}

/** Cashfree needs a phone number, and refuses one it cannot read. */
function requirePhone(checkout: PreparedCheckout) {
  const phone = readPhoneNumber(checkout.user.phoneNumber ?? "");
  if (phone.kind !== "international") {
    throw new CreateOrderDomainError("phone_required");
  }
  return phone.number;
}

function parsePendingBooking(value: JsonValue): PendingBookingResult {
  if (
    !(
      isRecord(value) &&
      isRecord(value.booking) &&
      isRuntimeString(value.booking.id) &&
      value.booking.id &&
      isRuntimeString(value.booking.status) &&
      value.booking.status
    )
  ) {
    throw new CreateOrderDomainError("mutation_unavailable");
  }
  return { booking: { id: value.booking.id, status: value.booking.status } };
}

export async function handleCreateOrder(request: Request, options: CreateOrderOptions = {}) {
  const deps = { ...defaultDependencies(), ...options.deps };
  // Cookie-authenticated state change: refuse a forged cross-site browser request.
  if (isCrossSiteBrowserRequest(request)) {
    return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  }
  try {
    let body: CreateOrderBody;
    try {
      const parsed = await request.json();
      if (!isRecord(parsed)) {
        throw new CreateOrderDomainError("invalid_payload");
      }
      body = parsed;
    } catch (error) {
      throw dependencyFailure(error, "invalid_payload");
    }
    const { currency = "INR", notes = "", travelerDetails = [], travelers = 1, tripId } = body;

    const normalizedCurrency = currency === "USD" ? "USD" : "INR";
    const normalizedTravelers = normalizeTravelers(travelers);

    if (!(isRuntimeString(tripId) && tripId)) {
      return NextResponse.json({ error: "Trip ID is required" }, { status: 400 });
    }

    if (
      !Number.isInteger(normalizedTravelers) ||
      normalizedTravelers < 1 ||
      normalizedTravelers > 10
    ) {
      return NextResponse.json(
        { error: "Number of travelers must be between 1 and 10" },
        { status: 400 }
      );
    }

    const paymentControl = await runDependency("checkout_unavailable", deps.resolvePaymentControl);
    if (!paymentControl.enabled) {
      throw new CreateOrderDomainError("checkout_unavailable");
    }

    const identityLink = await runDependency("mutation_unavailable", deps.establishIdentity);
    if (!isRecord(identityLink) || identityLink.status !== "linked") {
      throw new CreateOrderDomainError("identity_review_required");
    }
    await runDependency("mutation_unavailable", deps.ensureProfile);
    const checkout = parsePreparedCheckout(
      await runDependency("checkout_unavailable", () =>
        deps.prepareCheckout({
          currency: normalizedCurrency,
          travelers: normalizedTravelers,
          tripIdentifier: tripId,
        })
      )
    );

    const customer = { ...checkout.user, phoneNumber: requirePhone(checkout) };
    const providerConfig = deps.getProviderConfig();
    // createPendingBooking is server-only; without the secret no provider order is created.
    const serverSecret = deps.getServerSecret();
    if (!(providerConfig && serverSecret)) {
      throw new CreateOrderDomainError("invalid_configuration");
    }
    const { pendingBooking, providerOrder } = await executeCashfreeNewOrderOrchestration<
      BookingOrder,
      PendingBookingResult
    >(
      {
        checkout: { ...checkout, user: customer },
        currency: normalizedCurrency,
        orderId: newBookingOrderId(),
        travelers: normalizedTravelers,
      },
      {
        createPendingBooking: async (order) =>
          parsePendingBooking(
            await runDependency("mutation_unavailable", () =>
              deps.createPendingBooking({
                amount: order.amountMinor,
                currency: normalizedCurrency,
                notes: isRuntimeString(notes) ? notes : "",
                orderId: order.orderId,
                serverSecret,
                travelerDetails:
                  Array.isArray(travelerDetails) && travelerDetails.length > 0
                    ? travelerDetails
                    : null,
                travelers: normalizedTravelers,
                tripIdentifier: tripId,
              })
            )
          ),
        createProviderOrder: async (input) => {
          const finalControl = await runDependency(
            "checkout_unavailable",
            deps.resolvePaymentControl
          );
          if (!finalControl.enabled) {
            throw new CreateOrderDomainError("checkout_unavailable");
          }
          return await runDependency("provider_unavailable", () =>
            deps.createProviderOrder(input, providerConfig)
          );
        },
      }
    );

    return NextResponse.json({
      booking: { id: pendingBooking.booking.id, status: pendingBooking.booking.status },
      cashfree: {
        // Paise, as everywhere on this site. Cashfree's checkout reads the order's own amount.
        amount: providerOrder.amountMinor,
        currency: providerOrder.currency,
        environment: providerConfig.environment,
        orderId: providerOrder.orderId,
        paymentSessionId: providerOrder.paymentSessionId,
      },
      success: true,
    });
  } catch (error) {
    const reason =
      error instanceof CreateOrderDomainError
        ? `${error.tag}, ${describeFailure(error.cause)}`
        : describeFailure(error);
    (options.logFailure ?? console.error)(`Create order error: ${reason}`);
    return mapCreateOrderError(error);
  }
}

export async function POST(request: Request) {
  return await withApiRequestLogging(request, "/api/create-order", () =>
    handleCreateOrder(request)
  );
}

export async function OPTIONS(request: Request) {
  return await withApiRequestLogging(request, "/api/create-order", () =>
    Promise.resolve(NextResponse.json({}, { status: 200 }))
  );
}
