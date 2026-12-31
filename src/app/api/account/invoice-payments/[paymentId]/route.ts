import { withApiRequestLogging } from "@/lib/observability/api-log";
import { handlePaymentStatus } from "@/lib/paymentLinks/customerGateway";

/** What became of one payment, for the customer who made it. docs/CUSTOMER_PAYMENTS.md */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ paymentId: string }> }
) {
  const { paymentId } = await params;
  return await withApiRequestLogging(request, "/api/account/invoice-payments/[paymentId]", () =>
    handlePaymentStatus(request, paymentId)
  );
}
