import type { Instrumentation } from "next";
import {
  normalizeSentryDsn,
  resolveSentryEnvironment,
} from "@/lib/observability/sentry/policy.mjs";

/**
 * Server error monitoring for the Node and edge runtimes. Without a valid SENTRY_DSN both hooks
 * return immediately and the Sentry SDK is never loaded. The package's export conditions pick
 * the Node or edge build, so one file serves both runtimes.
 */

function serverDsn() {
  return normalizeSentryDsn(process.env.SENTRY_DSN);
}

export async function register() {
  const dsn = serverDsn();
  if (!dsn) {
    return;
  }
  const [sentry, { buildSentryOptions }] = await Promise.all([
    import("@sentry/nextjs"),
    import("@/lib/observability/sentry/options"),
  ]);
  sentry.init(
    buildSentryOptions({
      dsn,
      environment: resolveSentryEnvironment(process.env.VERCEL_ENV),
      release: process.env.NEXT_PUBLIC_SENTRY_RELEASE,
      runtime: "server",
    })
  );
}

export const onRequestError: Instrumentation.onRequestError = async (...args) => {
  if (!serverDsn()) {
    return;
  }
  const { captureRequestError } = await import("@sentry/nextjs");
  captureRequestError(...args);
};
