import { type Infer, v } from "convex/values";

/**
 * Why Citius holds a captured payment that no booking was confirmed for. Each one is a case for
 * staff: refund it, or agree something else with the customer.
 */
export const paymentHoldReasonValidator = v.union(
  // Another payment on the same order had already been refunded with its booking.
  v.literal("booking_refunded"),
  // Part of the money went back before the capture arrived.
  v.literal("partly_refunded"),
  v.literal("seats_unavailable"),
  // Another payment on the same order had already confirmed the booking.
  v.literal("second_payment"),
  v.literal("trip_missing")
);

export type PaymentHoldReason = Infer<typeof paymentHoldReasonValidator>;

const HOLD_REASONS: readonly PaymentHoldReason[] = paymentHoldReasonValidator.members.map(
  (member) => member.value
);

/** The hold a payment event records, if its outcome is one. */
export function paymentHoldReason(outcome: string): PaymentHoldReason | undefined {
  return HOLD_REASONS.find((reason) => reason === outcome);
}
