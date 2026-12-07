"use client";
import PortalRouteError from "@/components/portal/PortalRouteError";
import { useReportBoundaryError } from "@/lib/observability/reportBoundaryError";
import { classifyPortalRouteError } from "@/lib/portal/portalRouteError";
export default function WorkspaceError({ error, retry }: { error: unknown; retry: () => void }) {
  useReportBoundaryError(
    error,
    "portal-external-tour-managers",
    classifyPortalRouteError(error) === "unavailable"
  );
  return <PortalRouteError error={error} retry={retry} />;
}
