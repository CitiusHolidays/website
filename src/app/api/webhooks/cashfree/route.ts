/**
 * API Route: Cashfree Webhook Handler
 * POST /api/webhooks/cashfree
 *
 * Cashfree's report of payments, refunds and payment-link changes. It works whatever the payment
 * switches say, because money already on its way has to be recorded.
 */

import { anyApi } from "convex/server";
import { NextResponse } from "next/server";
import { fetchAuthMutation } from "@/lib/auth-server";
import { readCashfreeConfig } from "@/lib/cashfree/client";
import {
  CashfreeWebhookConfigurationError,
  type CashfreeWebhookDeps,
  CashfreeWebhookPayloadError,
  processCashfreeWebhook,
} from "@/lib/cashfree/webhook";
import { isCashfreeWebhookSignature } from "@/lib/cashfree/webhookSignature";
import { withApiRequestLogging } from "@/lib/observability/api-log";
import { getPaymentMutationSecret } from "@/lib/paymentVerification";

function defaultWebhookDeps(): CashfreeWebhookDeps {
  return {
    confirmBookingByOrderId: (args) =>
      fetchAuthMutation(anyApi.bookings.confirmBookingByOrderId, args),
    getServerSecret: getPaymentMutationSecret,
    markPaymentFailedByOrderId: (args) =>
      fetchAuthMutation(anyApi.bookings.markPaymentFailedByOrderId, args),
    markRefundedByPaymentId: (args) =>
      fetchAuthMutation(anyApi.bookings.markRefundedByPaymentId, args),
    recordLinkEvent: (args) =>
      fetchAuthMutation(anyApi.crm.paymentLinkEvents.recordCashfreeLinkEvent, args),
  };
}

function failure(status: 400 | 401 | 500 | 503, error: string) {
  return NextResponse.json({ error }, { status });
}

/** Says which failure it was without repeating a cause, which can quote the event or the secret. */
function processingFailure(cause: unknown, contentType: string | null) {
  if (cause instanceof CashfreeWebhookPayloadError) {
    const form = contentType?.startsWith("application/x-www-form-urlencoded");
    console.error(`${cause.message}${form ? " (sent as form data; only JSON is read)" : ""}`);
    return failure(400, cause.message);
  }
  if (cause instanceof CashfreeWebhookConfigurationError) {
    console.error(`Cashfree webhook not applied: ${cause.message}`);
    return failure(503, "Webhook not configured");
  }
  console.error(
    `Cashfree webhook not applied, Cashfree will retry: ${cause instanceof Error ? cause.name : "unknown error"}`
  );
  return failure(500, "Webhook processing failed");
}

export async function handleCashfreeWebhook(request: Request, deps = defaultWebhookDeps()) {
  const config = readCashfreeConfig();
  if (!config) {
    console.error("Cashfree webhook received, but Cashfree is not configured");
    return failure(503, "Webhook not configured");
  }
  try {
    const body = new Uint8Array(await request.arrayBuffer());
    const signed = isCashfreeWebhookSignature({
      body,
      clientSecret: config.clientSecret,
      signature: request.headers.get("x-webhook-signature"),
      timestamp: request.headers.get("x-webhook-timestamp"),
    });
    if (!signed) {
      console.error("Cashfree webhook with a missing or wrong signature");
      return failure(401, "Invalid signature");
    }
    const result = await processCashfreeWebhook(new TextDecoder().decode(body), deps);
    console.log(`Cashfree webhook action: ${result.action}`);
    return NextResponse.json(result);
  } catch (error) {
    return processingFailure(error, request.headers.get("content-type"));
  }
}

export async function POST(request: Request) {
  return await withApiRequestLogging(request, "/api/webhooks/cashfree", () =>
    handleCashfreeWebhook(request)
  );
}
