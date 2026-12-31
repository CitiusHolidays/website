import { BOOKING_ORDER_PREFIX } from "../../../convex/lib/bookingProviderIds";
import { isRuntimeString } from "../../../convex/lib/runtimeValues";

const EXACT = /^cit_bk_[A-Za-z0-9]{8,38}$/;

export function newBookingOrderId(): string {
  return `${BOOKING_ORDER_PREFIX}${crypto.randomUUID().replaceAll("-", "")}`;
}

/** For an id a browser sends: only one this site could have made may go into a request. */
export function readBookingOrderId<Value>(value: Value): string | null {
  return isRuntimeString(value) && EXACT.test(value) ? value : null;
}
