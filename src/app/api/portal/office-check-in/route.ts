import { withApiRequestLogging } from "@/lib/observability/api-log";
import { handleOfficeCheckIn, handleOfficeConnection } from "@/lib/officeCheckIn/gateway";

export async function GET(request: Request) {
  return await withApiRequestLogging(request, "/api/portal/office-check-in", () =>
    handleOfficeConnection(request)
  );
}

export async function POST(request: Request) {
  return await withApiRequestLogging(request, "/api/portal/office-check-in", () =>
    handleOfficeCheckIn(request)
  );
}
