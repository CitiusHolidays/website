import { NextResponse } from "next/server";
import { withApiRequestLogging } from "@/lib/observability/api-log";
import {
  SYNTHETIC_CHECK_HEADER,
  SYNTHETIC_CHECK_MESSAGE,
  syntheticCheckAllowed,
} from "@/lib/observability/sentry/syntheticCheck";

/**
 * Throws a known server error so the Preview gate can prove that `next-server` errors reach
 * Sentry. Answers 404 everywhere the gate in syntheticCheck.ts refuses, including Production.
 */
function handleSyntheticError(request: Request) {
  const allowed = syntheticCheckAllowed(
    {
      secret: process.env.SENTRY_SYNTHETIC_CHECK_SECRET,
      serverDsn: process.env.SENTRY_DSN,
      vercelEnv: process.env.VERCEL_ENV,
    },
    request.headers.get(SYNTHETIC_CHECK_HEADER)
  );
  if (!allowed) {
    return Promise.resolve(new NextResponse(null, { status: 404 }));
  }
  throw new Error(SYNTHETIC_CHECK_MESSAGE);
}

export async function POST(request: Request) {
  return await withApiRequestLogging(request, "/api/monitoring/synthetic-error", () =>
    handleSyntheticError(request)
  );
}
