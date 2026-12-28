import { withApiRequestLogging } from "@/lib/observability/api-log";
import { handleCreatePaymentLink } from "@/lib/paymentLinks/gateway";

export async function POST(request: Request) {
  return await withApiRequestLogging(request, "/api/portal/payment-links", () =>
    handleCreatePaymentLink(request)
  );
}
