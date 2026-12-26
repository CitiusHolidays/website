import { withApiRequestLogging } from "@/lib/observability/api-log";
import { handleCancelPaymentLink } from "@/lib/paymentLinks/gateway";

export async function POST(request: Request, { params }: { params: Promise<{ linkId: string }> }) {
  return await withApiRequestLogging(
    request,
    "/api/portal/payment-links/[linkId]/cancel",
    async () => handleCancelPaymentLink(request, (await params).linkId)
  );
}
