"use client";

import PublicRouteError from "@/components/layout/PublicRouteError";
import { useReportBoundaryError } from "@/lib/observability/reportBoundaryError";

export default function PublicError({ error, retry }) {
  useReportBoundaryError(error, "public");
  return <PublicRouteError error={error} retry={retry} underPublicHeader />;
}
