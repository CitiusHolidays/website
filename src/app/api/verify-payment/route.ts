/**
 * API Route: Verify a booking payment
 * POST /api/verify-payment with { orderId }
 *
 * Called when the customer's browser is back from Cashfree's checkout. The server asks Cashfree
 * what was paid and what went back; the webhook confirms the booking on its own if this call never comes.
 */

import { anyApi } from "convex/server";
import { NextResponse } from "next/server";
import { fetchAuthMutation, fetchAuthQuery } from "@/lib/auth-server";
import { fetchCapturedPayments } from "@/lib/cashfree/bookingOrders";
import { isCrossSiteBrowserRequest } from "@/lib/http/crossSiteRequest";
import { withApiRequestLogging } from "@/lib/observability/api-log";
import {
  describeFailure,
  type VerifyPaymentPayload,
  verifyPaymentRequest,
} from "@/lib/paymentVerification";

async function handleVerifyPayment(request: Request) {
  // Cookie-authenticated state change: refuse a forged cross-site browser request.
  if (isCrossSiteBrowserRequest(request)) {
    return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  }
  try {
    const body: VerifyPaymentPayload = await request.json();

    const result = await verifyPaymentRequest({
      body,
      confirmBooking: (args) => fetchAuthMutation(anyApi.bookings.confirmBookingByOrderId, args),
      fetchPayments: (orderId) => fetchCapturedPayments(orderId),
      findBooking: (orderId) => fetchAuthQuery(anyApi.bookings.getMyPaymentOrder, { orderId }),
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    const { confirmedAt, id, status } = result.booking;
    return NextResponse.json({
      booking: { confirmedAt, id, status },
      message: result.alreadyConfirmed
        ? "Payment already confirmed"
        : "Payment verified and booking confirmed",
      success: true,
    });
  } catch (error) {
    console.error(`Payment verification error: ${describeFailure(error)}`);
    return NextResponse.json(
      { error: "Failed to verify payment. Please contact support." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  return await withApiRequestLogging(request, "/api/verify-payment", () =>
    handleVerifyPayment(request)
  );
}
