import { type Infer, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { bookingPaymentId, paymentIdFields } from "./bookingProviderIds";

const HOLD_REASON_VALIDATORS = [
  // Only on older rows: another payment on the order had been refunded with the booking. Such a
  // payment confirms the booking now.
  v.literal("booking_refunded"),
  // An older refund of this payment is on record without its amount. Older rows also have it for
  // a part refund that arrived before its capture.
  v.literal("partly_refunded"),
  v.literal("seats_unavailable"),
  // Another payment on the same order had already confirmed the booking. This one takes over when
  // that one is refunded in full.
  v.literal("second_payment"),
  v.literal("trip_missing"),
] as const;

/** Every reason a case can have, which is also the outcome of its event. */
export const PAYMENT_CASE_REASONS = [
  "amount_mismatch",
  "booking_refunded",
  "partly_refunded",
  "seats_unavailable",
  "second_payment",
  "trip_missing",
] as const satisfies readonly PaymentCase["reason"][];

/** Why Citius holds a captured payment of the right amount that no booking was confirmed for. */
export const paymentHoldReasonValidator = v.union(...HOLD_REASON_VALIDATORS);

export type PaymentHoldReason = Infer<typeof paymentHoldReasonValidator>;

/** The hold a payment event records, if its outcome is one. */
export function paymentHoldReason(outcome: string): PaymentHoldReason | undefined {
  return HOLD_REASON_VALIDATORS.map((member) => member.value).find((reason) => reason === outcome);
}

const mismatchFields = {
  detectedAt: v.number(),
  expectedAmount: v.number(),
  expectedCurrency: v.string(),
  paidAmount: v.optional(v.number()),
  paidCurrency: v.optional(v.string()),
  paymentId: v.optional(v.string()),
  providerEventId: v.string(),
};

/** The single slot that wrong-amount payments had before `paymentCases`. Read, never written. */
export const legacyPaymentMismatchValidator = v.object(mismatchFields);

/**
 * A payment Citius took without giving a booking for it: a case for staff, who refund it or agree
 * something else with the customer. It is open until `refundedAmount` reaches `paidAmount`.
 */
export const paymentCaseValidator = v.object({
  ...mismatchFields,
  reason: v.union(v.literal("amount_mismatch"), ...HOLD_REASON_VALIDATORS),
  refundedAmount: v.number(),
});

export type PaymentCase = Infer<typeof paymentCaseValidator>;

/** Far more payments than one order can take; it only keeps the booking document bounded. */
const PAYMENT_CASE_LIMIT = 20;

function isOpen({ paidAmount, refundedAmount }: PaymentCase) {
  return paidAmount === undefined || refundedAmount < paidAmount;
}

/** Every case of a booking, one per payment, including one from the older single slot. */
function paymentCasesOf(booking: {
  paymentCases?: PaymentCase[];
  paymentMismatch?: Infer<typeof legacyPaymentMismatchValidator>;
}): PaymentCase[] {
  const cases = booking.paymentCases ?? [];
  const old = booking.paymentMismatch;
  return old
    ? [{ ...old, reason: "amount_mismatch" as const, refundedAmount: 0 }, ...cases]
    : cases;
}

/** The payments of a booking that staff still have to settle. */
export const openPaymentCases = (booking: Parameters<typeof paymentCasesOf>[0]) =>
  paymentCasesOf(booking).filter(isOpen);

/**
 * Whether this payment is on the booking: it was paid with it, or staff see it there as a case. A
 * booking with the payment's order alone says nothing: it may have been saved after the notice came.
 */
export function carriesPayment(booking: Doc<"bookings">, paymentId: string) {
  return (
    (isPaidBooking(booking) && bookingPaymentId(booking) === paymentId) ||
    paymentCasesOf(booking).some((entry) => entry.paymentId === paymentId)
  );
}

/**
 * Adds a case without hiding an earlier one. A full list gives up closed cases first; if all are
 * open the new one is left to the payment event log, which holds every case.
 */
function withPaymentCase(cases: PaymentCase[], added?: PaymentCase): PaymentCase[] {
  if (!added || cases.some((entry) => entry.paymentId === added.paymentId)) {
    return cases;
  }
  const kept = cases.length < PAYMENT_CASE_LIMIT ? cases : cases.filter(isOpen);
  return [...kept, added].slice(0, PAYMENT_CASE_LIMIT);
}

function shownCases(cases: PaymentCase[]) {
  return cases.length > 0 ? cases : undefined;
}

/** What the event log says about money, for the rule below. */
type MoneyEvent = Pick<
  Doc<"bookingPaymentEvents">,
  "paidAmount" | "paidCurrency" | "paymentId" | "refundAmount" | "refundId" | "transition"
>;

export function isPaidBooking<Booking extends Pick<Doc<"bookings">, "status">>(
  booking: Booking
): booking is Booking & { status: "confirmed" | "refunded" } {
  return booking.status === "confirmed" || booking.status === "refunded";
}

export function paysInFull(
  booking: Pick<Doc<"bookings">, "currency" | "totalAmount">,
  { paidAmount, paidCurrency }: Pick<MoneyEvent, "paidAmount" | "paidCurrency">
) {
  return paidAmount === booking.totalAmount && paidCurrency === booking.currency;
}

/** The total of the refunds among these events, one event per refund, and their provider ids. */
export function refundsIn(events: MoneyEvent[]) {
  return {
    refundAmount: events.reduce((total, event) => total + (event.refundAmount ?? 0), 0),
    refundReference: events
      .flatMap((event) => event.refundId ?? [])
      .sort((left, right) => left.localeCompare(right))
      .join(", "),
  };
}

/** The ids of the payments of the full amount, and which of them Citius still keeps. */
function fullPayments(booking: Doc<"bookings">, events: MoneyEvent[]) {
  const payer = bookingPaymentId(booking);
  const full = events.flatMap((event) =>
    paysInFull(booking, event) ? (event.paymentId ?? []) : []
  );
  if (isPaidBooking(booking)) {
    // Older bookings can lack the event of the payment behind them.
    full.unshift(payer);
  }
  const kept = full.filter(
    (paymentId) =>
      refundsOf(events, paymentId).refundAmount < booking.totalAmount &&
      // What a refunded booking was paid with is back, even if an older refund has no amount.
      !(booking.status === "refunded" && paymentId === payer)
  );
  return { full, kept };
}

function refundsOf(events: MoneyEvent[], paymentId?: string) {
  return refundsIn(events.filter((event) => event.paymentId === paymentId));
}

/** The refund fields of a booking, absent while nothing went back. */
function shownRefunds(refunds?: ReturnType<typeof refundsIn>) {
  return {
    refundAmount: refunds?.refundAmount || undefined,
    refundReference: refunds?.refundReference || undefined,
  };
}

/**
 * The one rule for a booking's money. It reads everything known about the order, so the order in
 * which that became known does not matter. Citius keeps a payment until its refunds add up to it.
 * - A confirmed booking stays confirmed while Citius keeps any payment of the full amount. When
 *   the one behind it has gone back, the next one kept takes its place.
 * - A booking that is not confirmed is pending while Citius keeps one: the payment is with staff.
 * - It is refunded when there were full payments and all of them have gone back.
 * - Without any full payment, a failed try makes it failed.
 *
 * Only a new payment can confirm (captureOutcome in bookings.ts), because it has to get seats.
 */
export function settleBooking(
  booking: Doc<"bookings">,
  events: MoneyEvent[],
  added?: PaymentCase
): Pick<
  Doc<"bookings">,
  | "paymentCases"
  | "refundAmount"
  | "refundReference"
  | "status"
  | keyof ReturnType<typeof paymentIdFields>
> {
  const payer = bookingPaymentId(booking);
  const { full, kept } = fullPayments(booking, events);
  const cases = withPaymentCase(paymentCasesOf(booking), added).map((entry) => ({
    ...entry,
    refundedAmount: Math.max(entry.refundedAmount, refundsOf(events, entry.paymentId).refundAmount),
  }));

  if (kept.length > 0 && booking.status === "confirmed") {
    const paymentId = kept.includes(payer) ? payer : (kept[0] ?? payer);
    return {
      ...shownRefunds(refundsOf(events, paymentId)),
      paymentCases: shownCases(cases.filter((entry) => entry.paymentId !== paymentId)),
      ...paymentIdFields(paymentId),
      status: "confirmed",
    };
  }
  if (kept.length === 0 && full.length > 0) {
    const paymentId = full.includes(payer) ? payer : (full[0] ?? payer);
    // Of this payment alone: another payment on the order went back for its own reason, and the
    // refund email names this figure as what the booking's customer gets back.
    const { refundAmount, refundReference } = shownRefunds(refundsOf(events, paymentId));
    return {
      paymentCases: shownCases(cases),
      ...paymentIdFields(paymentId),
      // Older bookings can hold figures that their events lack.
      refundAmount: refundAmount ?? booking.refundAmount,
      refundReference: refundReference ?? booking.refundReference,
      status: "refunded",
    };
  }
  const failedTry = events.find((event) => event.transition === "failed");
  const isFailed = kept.length === 0 && booking.status === "pending" && failedTry;
  const isWaiting = kept.length > 0 && booking.status !== "cancelled";
  return {
    ...shownRefunds(),
    paymentCases: shownCases(cases),
    ...paymentIdFields(isFailed ? (failedTry.paymentId ?? payer) : payer),
    status: (isFailed && "failed") || (isWaiting && "pending") || booking.status,
  };
}
