import { withApiRequestLogging } from "@/lib/observability/api-log";
import { handleCheckPaymentLink } from "@/lib/paymentLinks/gateway";

export async function POST(request: Request, { params }: { params: Promise<{ linkId: string }> }) {
  return await withApiRequestLogging(
    request,
    "/api/portal/payment-links/[linkId]/check",
    async () => handleCheckPaymentLink(request, (await params).linkId)
  );
}
