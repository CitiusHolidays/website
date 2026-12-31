import { withApiRequestLogging } from "@/lib/observability/api-log";
import { handleCloseOutdatedLinks } from "@/lib/paymentLinks/gateway";

/** Ends an invoice's links that ask for too much since staff changed its sums. */
export async function POST(request: Request) {
  return await withApiRequestLogging(request, "/api/portal/payment-links/outdated", () =>
    handleCloseOutdatedLinks(request)
  );
}
