import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { carriesPayment } from "./lib/bookingPaymentHold";
import { findBookingByOrderId } from "./lib/bookingProviderIds";

/**
 * Payments Cashfree took for a website order that had no booking here, kept for Payment review
 * (docs/PAYMENT_REVIEW.md). It refunds, books and sends nothing.
 */

const MINUTE = 60 * 1000;
/**
 * The first look waits, because Cashfree or the customer's return can put the payment on its booking
 * a moment later. The other two find the row there and do nothing, unless the first one failed.
 */
const LOOK_AFTER = [2 * MINUTE, 60 * MINUTE, 24 * 60 * MINUTE];

/**
 * Called in the transaction that answers Cashfree, and only when no booking has the order. The row is
 * written later and by itself, so a fault in it changes neither that answer nor any other payment.
 */
export async function scheduleUnbookedPayment(
  ctx: MutationCtx,
  payment: { orderId: string; paidAmount: number; paidCurrency: string; paymentId: string }
) {
  const { orderId, paidAmount, paidCurrency: currency, paymentId } = payment;
  // The money came in whatever its amount says, so one that is no amount is kept as not known.
  const amountMinor = Number.isSafeInteger(paidAmount) && paidAmount > 0 ? paidAmount : undefined;
  const paidAt = Date.now();
  await Promise.all(
    LOOK_AFTER.map((delay) =>
      ctx.scheduler.runAfter(delay, internal.unbookedPayments.record, {
        amountMinor,
        currency,
        orderId,
        paidAt,
        paymentId,
      })
    )
  );
}

/** Writes the payment down once, however often it runs, unless a booking carries it by now. */
export const record = internalMutation({
  args: {
    amountMinor: v.optional(v.number()),
    currency: v.string(),
    orderId: v.string(),
    paidAt: v.number(),
    paymentId: v.string(),
  },
  handler: async (ctx, payment) => {
    const known = await ctx.db
      .query("unbookedPayments")
      .withIndex("by_paymentId", (q) => q.eq("paymentId", payment.paymentId))
      .first();
    if (known) {
      return null;
    }
    const booking = await findBookingByOrderId(ctx, payment.orderId);
    if (!(booking && carriesPayment(booking, payment.paymentId))) {
      await ctx.db.insert("unbookedPayments", { ...payment, createdAt: Date.now() });
    }
    return null;
  },
  returns: v.null(),
});
