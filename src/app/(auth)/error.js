"use client";

import PrivateAuthError from "@/components/auth/PrivateAuthError";
import { useReportBoundaryError } from "@/lib/observability/reportBoundaryError";

export default function AuthError({ error, reset }) {
  useReportBoundaryError(error, "auth");
  return <PrivateAuthError loginHref="/auth/guest" reset={reset} scenic />;
}
