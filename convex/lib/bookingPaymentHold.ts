import { type Infer, v } from "convex/values";

const HOLD_REASON_VALIDATORS = [
  // Another payment on the same order had already been refunded with its booking.
  v.literal("booking_refunded"),
  // Part of the money went back before the capture arrived.
  v.literal("partly_refunded"),
  v.literal("seats_unavailable"),
  // Another payment on the same order had already confirmed the booking.
  v.literal("second_payment"),
  v.literal("trip_missing"),
] as const;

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
export function paymentCasesOf(booking: {
  paymentCases?: PaymentCase[];
  paymentMismatch?: Infer<typeof legacyPaymentMismatchValidator>;
}): PaymentCase[] {
  const cases = booking.paymentCases ?? [];
  const old = booking.paymentMismatch;
  return old
    ? [{ ...old, reason: "amount_mismatch" as const, refundedAmount: 0 }, ...cases]
    : cases;
}

/**
 * Adds a case without hiding an earlier one. A full list gives up closed cases first; if all are
 * open the new one is left to the payment event log, which holds every case.
 */
export function withPaymentCase(cases: PaymentCase[], added: PaymentCase): PaymentCase[] {
  if (cases.some((entry) => entry.paymentId === added.paymentId)) {
    return cases;
  }
  const kept = cases.length < PAYMENT_CASE_LIMIT ? cases : cases.filter(isOpen);
  return [...kept, added].slice(0, PAYMENT_CASE_LIMIT);
}
