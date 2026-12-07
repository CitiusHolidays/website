import { normalizeSentryDsn } from "@/lib/observability/sentry/policy.mjs";

/**
 * Browser error monitoring. Without a valid NEXT_PUBLIC_SENTRY_DSN this file does nothing: the
 * Sentry SDK is never downloaded, no global handler is installed, and no request is made.
 *
 * With a DSN, the SDK loads as a separate chunk so it never blocks hydration, then reports
 * window errors, unhandled rejections, and React boundary errors through the shared scrubber.
 * An error thrown before the chunk arrives is not captured; that is the cost of keeping the
 * SDK off the critical path.
 */
function startSentry(dsn: string) {
  Promise.all([import("@sentry/nextjs"), import("@/lib/observability/sentry/options")])
    .then(([sentry, { buildSentryOptions }]) => {
      sentry.init(
        buildSentryOptions({
          breadcrumbsIntegration: sentry.breadcrumbsIntegration,
          dsn,
          environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? "development",
          release: process.env.NEXT_PUBLIC_SENTRY_RELEASE,
          runtime: "browser",
        })
      );
    })
    // Monitoring must never break the page; a blocked or failed SDK load means no reports.
    .catch(() => undefined);
}

// The bare check is inlined at build time, so a build without a DSN drops this branch and the
// SDK chunk entirely.
if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
  const dsn = normalizeSentryDsn(process.env.NEXT_PUBLIC_SENTRY_DSN);
  if (dsn) {
    startSentry(dsn);
  }
}
