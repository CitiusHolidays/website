import { ConvexError } from "convex/values";

/**
 * Why a payment link was not made, in words for the staff member. The portal route passes on
 * these words and nothing else a mutation may throw. `newRequest` says that this request id is
 * used up: the form needs a fresh one before it is sent again.
 */
export function paymentLinkRefusal(
  status: 400 | 409 | 503,
  message: string,
  { newRequest = false } = {}
) {
  const refusal = { kind: "payment_link_refused", message, status };
  return new ConvexError(newRequest ? { ...refusal, newRequest } : refusal);
}
