import { parseSentryDsn } from "@/lib/observability/sentry/policy.mjs";
import { relaySentryEnvelope } from "@/lib/observability/sentry/tunnel";

/**
 * Same-origin Sentry tunnel (SENTRY_TUNNEL_PATH). Relays only envelopes for the browser DSN and
 * returns 404 when none is configured. See src/lib/observability/sentry/tunnel.ts.
 */
export function POST(request: Request) {
  return relaySentryEnvelope(request, {
    allowedDsn: parseSentryDsn(process.env.NEXT_PUBLIC_SENTRY_DSN),
    fetch,
  });
}
