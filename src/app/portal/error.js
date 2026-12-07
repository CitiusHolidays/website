"use client";

import PortalRouteError from "@/components/portal/PortalRouteError";
import { useReportBoundaryError } from "@/lib/observability/reportBoundaryError";
import { classifyPortalRouteError } from "@/lib/portal/portalRouteError";

export default function PortalError({ error, retry }) {
  // Forbidden and missing records are expected outcomes, not faults to report.
  useReportBoundaryError(error, "portal", classifyPortalRouteError(error) === "unavailable");
  return <PortalRouteError error={error} retry={retry} />;
}
