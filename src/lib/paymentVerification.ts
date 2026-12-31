import { readBookingOrderId } from "./cashfree/bookingOrderId";
import type { CapturedPayment } from "./cashfree/bookingOrders";
import { CashfreeNotConfiguredError } from "./cashfree/client";
import { isRuntimeString } from "./runtimeValues";

export interface VerifyPaymentPayload {
  orderId?: unknown;
}

export interface ConfirmBookingArgs {
  orderId: string;
  paidAmount: number;
  paidCurrency: string;
  paymentId: string;
  providerEventId: string;
  reason: string;
  serverSecret: string;
}

export interface PaidBooking {
  confirmedAt?: string | null;
  id?: string;
  status?: string;
}

export interface ConfirmedBookingResult {
  alreadyConfirmed?: boolean;
  booking?: PaidBooking | null;
  paymentHold?: string;
  paymentMismatch?: boolean;
  paymentRefunded?: boolean;
  status?: string;
  success?: boolean;
}

interface VerifyPaymentFailure {
  code:
    | "booking_unavailable"
    | "invalid_configuration"
    | "invalid_payload"
    | "mutation_unavailable"
    | "not_found"
    | "payment_held"
    | "payment_incomplete"
    | "payment_mismatch"
    | "payment_refunded"
    | "payment_unsettled"
    | "provider_unavailable"
    | "refund_pending";
  error: string;
  ok: false;
  status: number;
}

export type VerifyPaymentResult =
  | { alreadyConfirmed: boolean; booking: PaidBooking; ok: true }
  | VerifyPaymentFailure;

export function getPaymentMutationSecret(env = process.env) {
  const secret = env.PAYMENT_MUTATION_SECRET;

  // An empty/whitespace-only value is not a usable server-to-server secret.
  // Treat it the same as an absent value so callers fail closed before making
  // a payment mutation call. Do not trim a configured secret: the exact value
  // must still be passed to Convex for equality checking.
  return isRuntimeString(secret) && secret.trim().length > 0 ? secret : null;
}

function failure(
  code: VerifyPaymentFailure["code"],
  status: number,
  error: string
): VerifyPaymentFailure {
  return { code, error, ok: false, status };
}

const NOT_CONFIGURED = failure(
  "invalid_configuration",
  500,
  "Payment confirmation is not configured"
);

const NOT_FOUND = failure("not_found", 404, "Booking not found for this order");

// Says nothing about the booking: another payment may have confirmed it.
const PAYMENT_REFUNDED = failure(
  "payment_refunded",
  409,
  "This payment has been refunded. Please check your bookings or contact us."
);

// On its way back is not back: the customer would look for money that has not arrived, and the
// refund can still fail.
const REFUND_PENDING = failure(
  "refund_pending",
  409,
  "A refund of this payment has been started, but the money has not been returned yet. Please check your bookings or contact us."
);

/** What is left of a payment once every refund that may still go through has. */
function keptMinor({ amountMinor, refundedMinor, refundPendingMinor = 0 }: CapturedPayment) {
  return amountMinor - refundedMinor - refundPendingMinor;
}

/** A payment Citius has but could not turn into a booking. Say so, and never invite a second one. */
function heldPaymentResult(reason: string) {
  const problem =
    reason === "seats_unavailable"
      ? "this trip sold out before we could confirm your booking"
      : "could not confirm your booking";
  return failure(
    "payment_held",
    409,
    `We received your payment, but ${problem}. You do not need to pay again. Our team will contact you.`
  );
}

function readConfirmation(confirmed: ConfirmedBookingResult): VerifyPaymentResult {
  if (confirmed.paymentMismatch) {
    return failure(
      "payment_mismatch",
      409,
      "Your payment did not match this booking. Our team will contact you."
    );
  }
  if (confirmed.success) {
    return {
      alreadyConfirmed: confirmed.alreadyConfirmed === true,
      booking: confirmed.booking ?? {},
      ok: true,
    };
  }
  if (confirmed.paymentHold) {
    return heldPaymentResult(confirmed.paymentHold);
  }
  return confirmed.paymentRefunded || confirmed.status === "refunded"
    ? PAYMENT_REFUNDED
    : NOT_FOUND;
}

/**
 * The customer's browser is back from checkout and names its order. Everything else is asked of
 * Convex (is this their booking) and of Cashfree (what was paid): nothing the browser says about
 * the payment is used.
 */
export async function verifyPaymentRequest({
  body,
  confirmBooking,
  fetchPayments,
  findBooking,
  logFailure = console.error,
}: {
  body: VerifyPaymentPayload | null | undefined;
  confirmBooking: (args: ConfirmBookingArgs) => Promise<ConfirmedBookingResult>;
  fetchPayments: (orderId: string) => Promise<CapturedPayment[]>;
  /** The signed-in customer's own booking for the order, or null. */
  findBooking: (orderId: string) => Promise<PaidBooking | null>;
  logFailure?: (message: string) => void;
}): Promise<VerifyPaymentResult> {
  const orderId = readBookingOrderId(body?.orderId);
  if (!orderId) {
    return failure("invalid_payload", 400, "Missing payment verification parameters");
  }
  const serverSecret = getPaymentMutationSecret();
  if (!serverSecret) {
    return NOT_CONFIGURED;
  }

  let booking: PaidBooking | null;
  try {
    booking = await findBooking(orderId);
  } catch (cause) {
    logFailure(`Booking lookup failed: ${describeFailure(cause)}`);
    return failure(
      "booking_unavailable",
      503,
      "We could not confirm your payment yet. Please check your bookings shortly."
    );
  }
  if (!booking) {
    return NOT_FOUND;
  }
  if (booking.status === "confirmed") {
    return { alreadyConfirmed: true, booking, ok: true };
  }
  if (booking.status === "refunded") {
    return PAYMENT_REFUNDED;
  }

  let payments: CapturedPayment[];
  try {
    payments = await fetchPayments(orderId);
  } catch (cause) {
    logFailure(`Cashfree payment lookup failed: ${describeFailure(cause)}`);
    // The signed webhook confirms the booking independently once Cashfree is reachable.
    return cause instanceof CashfreeNotConfiguredError
      ? NOT_CONFIGURED
      : failure(
          "provider_unavailable",
          503,
          "We could not confirm your payment yet. If you have paid, you do not need to pay again. Please check your bookings shortly."
        );
  }
  if (payments.length === 0) {
    return failure(
      "payment_incomplete",
      409,
      "Your payment has not completed. Please contact support if you were charged."
    );
  }
  const [payment, another] = payments.filter((entry) => keptMinor(entry) > 0);
  if (!payment) {
    return payments.some(({ refundPendingMinor = 0 }) => refundPendingMinor > 0)
      ? REFUND_PENDING
      : PAYMENT_REFUNDED;
  }
  if (another) {
    // Cashfree sends one of them back on its own, and nothing here says which yet. The webhook
    // decides: it hears of both and of the refund, and the booking stays with the one that is left.
    return failure(
      "payment_unsettled",
      503,
      "We received your payment and are still confirming your booking. You do not need to pay again. Please check your bookings shortly."
    );
  }

  try {
    return readConfirmation(
      await confirmBooking({
        orderId,
        paidAmount: payment.amountMinor,
        paidCurrency: payment.currency,
        paymentId: payment.paymentId,
        providerEventId: `checkout:payment.confirmed:${orderId}:${payment.paymentId}`,
        reason: "Checkout payment verified with Cashfree",
        serverSecret,
      })
    );
  } catch (cause) {
    logFailure(`Booking confirmation failed: ${describeFailure(cause)}`);
    return failure(
      "mutation_unavailable",
      500,
      "Payment confirmation failed. Please contact support."
    );
  }
}

/**
 * A failure for the log. An error from Convex can quote the arguments, customer data and server
 * secret included, so only Cashfree's own errors, which carry no such text, are written out.
 */
export function describeFailure(cause: unknown): string {
  if (!(cause instanceof Error)) {
    return "unknown error";
  }
  return cause.name.startsWith("Cashfree") ? cause.message : cause.name;
}
