import { isRuntimeString } from "../../../convex/lib/runtimeValues";

/**
 * The order ids this site gives Cashfree for bookings. Cashfree names the orders behind payment
 * links itself, so this start is how the webhook knows a booking's payment from any other.
 */
const PREFIX = "cit_bk_";
const EXACT = /^cit_bk_[A-Za-z0-9]{8,38}$/;

export function newBookingOrderId(): string {
  return `${PREFIX}${crypto.randomUUID().replaceAll("-", "")}`;
}

export function isBookingOrderId(orderId: string): boolean {
  return orderId.startsWith(PREFIX);
}

/** For an id a browser sends: only one this site could have made may go into a request. */
export function readBookingOrderId<Value>(value: Value): string | null {
  return isRuntimeString(value) && EXACT.test(value) ? value : null;
}
