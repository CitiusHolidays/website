"use client";

import PrivateAuthError from "@/components/auth/PrivateAuthError";
import { useReportBoundaryError } from "@/lib/observability/reportBoundaryError";

export default function AuthenticatedError({ error, reset }) {
  useReportBoundaryError(error, "customer-account");
  return <PrivateAuthError loginHref="/auth/guest" reset={reset} />;
}
