import { configuredSentryDsns, relaySentryEnvelope } from "@/lib/observability/sentry/tunnel";

/**
 * Same-origin Sentry tunnel (SENTRY_TUNNEL_PATH). Returns 404 unless a Sentry DSN is
 * configured. See src/lib/observability/sentry/tunnel.ts.
 */
export function POST(request: Request) {
  return relaySentryEnvelope(request, {
    allowedDsns: configuredSentryDsns(process.env.NEXT_PUBLIC_SENTRY_DSN, process.env.SENTRY_DSN),
    fetch,
  });
}
