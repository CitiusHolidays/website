import { ConvexError } from "convex/values";

/**
 * Why a payment link was not made, in words for the staff member. The portal route passes on
 * these words and nothing else a mutation may throw.
 */
export function paymentLinkRefusal(status: 400 | 409 | 503, message: string) {
  return new ConvexError({ kind: "payment_link_refused", message, status });
}
