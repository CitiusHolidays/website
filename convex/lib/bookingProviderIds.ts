import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/**
 * A booking's order and payment ids at its payment provider, whichever provider it is.
 *
 * They are moving to `providerOrderId` and `providerPaymentId` from two columns named after the
 * first provider. Until the old ones are dropped every write goes to both, and a read takes the
 * new one and falls back to the old. Only this file, its backfill (bookingProviderIdBackfill) and
 * the import of old rows know the old names. docs/BOOKING_PROVIDER_IDS.md has the steps.
 */

/**
 * How the order ids start that this site gives Cashfree for bookings. Cashfree names the orders behind
 * payment links itself, so this start is how a booking's payment is known from any other.
 */
export const BOOKING_ORDER_PREFIX = "cit_bk_";

export const isBookingOrderId = (orderId: string) => orderId.startsWith(BOOKING_ORDER_PREFIX);

type OrderIds = Pick<Doc<"bookings">, "providerOrderId" | "razorpayOrderId">;
type PaymentIds = Pick<Doc<"bookings">, "providerPaymentId" | "razorpayPaymentId">;

export function bookingOrderId(booking: OrderIds) {
  return booking.providerOrderId ?? booking.razorpayOrderId;
}

/** "" while no payment is known. */
export function bookingPaymentId(booking: PaymentIds) {
  return booking.providerPaymentId ?? booking.razorpayPaymentId;
}

export function orderIdFields(orderId: string) {
  return { providerOrderId: orderId, razorpayOrderId: orderId };
}

export function paymentIdFields(paymentId: string) {
  return { providerPaymentId: paymentId, razorpayPaymentId: paymentId };
}

export async function findBookingByOrderId(ctx: MutationCtx | QueryCtx, orderId: string) {
  return (
    (await ctx.db
      .query("bookings")
      .withIndex("by_providerOrderId", (q) => q.eq("providerOrderId", orderId))
      .first()) ??
    (await ctx.db
      .query("bookings")
      .withIndex("by_razorpayOrderId", (q) => q.eq("razorpayOrderId", orderId))
      .first())
  );
}

export async function findBookingByPaymentId(ctx: MutationCtx | QueryCtx, paymentId: string) {
  return (
    (await ctx.db
      .query("bookings")
      .withIndex("by_providerPaymentId", (q) => q.eq("providerPaymentId", paymentId))
      .first()) ??
    (await ctx.db
      .query("bookings")
      .withIndex("by_razorpayPaymentId", (q) => q.eq("razorpayPaymentId", paymentId))
      .first())
  );
}

/**
 * What the backfill still has to write on a row, or null. The old columns are right wherever the
 * two differ: every version of the code writes them, and a commit that undoes this one would write
 * only them.
 */
export function missingProviderIds(booking: OrderIds & PaymentIds) {
  const { razorpayOrderId, razorpayPaymentId } = booking;
  return booking.providerOrderId === razorpayOrderId &&
    booking.providerPaymentId === razorpayPaymentId
    ? null
    : { providerOrderId: razorpayOrderId, providerPaymentId: razorpayPaymentId };
}
