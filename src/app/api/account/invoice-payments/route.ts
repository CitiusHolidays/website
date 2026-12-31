import { withApiRequestLogging } from "@/lib/observability/api-log";
import { handlePayInvoice } from "@/lib/paymentLinks/customerGateway";

/** A customer asks for a page to pay their invoice on. docs/CUSTOMER_PAYMENTS.md */
export async function POST(request: Request) {
  return await withApiRequestLogging(request, "/api/account/invoice-payments", () =>
    handlePayInvoice(request)
  );
}
