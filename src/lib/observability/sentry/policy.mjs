/**
 * The approved error-monitoring policy, shared by the Sentry runtime configs, the build
 * configuration, and the readiness gate in config/release/error-monitoring-readiness.json.
 * A test keeps the two in step; change both together.
 *
 * Plain .mjs so next.config.mjs can import it without a TypeScript loader.
 */

/** Stamped on every event as the `redaction_policy_version` tag. */
export const SENTRY_REDACTION_POLICY_VERSION = "2026-12-06.1";

/** Larger events are trimmed, then dropped if still too large. */
export const SENTRY_MAX_EVENT_BYTES = 16_384;

/** Per page (browser) or per server instance, per error source. */
export const SENTRY_PER_SOURCE_EVENTS_PER_MINUTE = 10;

/** Every error that passes the scrubber and the rate cap is sent. */
export const SENTRY_ERROR_SAMPLE_RATE = 1;

/** Same-origin path the browser posts events to, so the CSP needs no ingest origin. */
export const SENTRY_TUNNEL_PATH = "/monitoring";

const ENVIRONMENTS = new Set(["development", "preview", "production"]);
const DSN_PROTOCOLS = new Set(["http:", "https:"]);

/**
 * Sentry environment from Vercel's `VERCEL_ENV`. Anything else, including unset, is development.
 *
 * @param {string | undefined} vercelEnv
 */
export function resolveSentryEnvironment(vercelEnv) {
  const value = vercelEnv?.trim() ?? "";
  return ENVIRONMENTS.has(value) ? value : "development";
}

/**
 * The DSN when it is a well-formed Sentry DSN (a URL with a public key and a project id),
 * otherwise undefined. An unset, blank, or malformed DSN turns monitoring off rather than
 * failing the build or the request.
 *
 * @param {string | undefined} value
 */
export function normalizeSentryDsn(value) {
  const trimmed = value?.trim() ?? "";
  const url = parseUrl(trimmed);
  const projectId = url?.pathname.split("/").filter(Boolean).at(-1);
  return url && DSN_PROTOCOLS.has(url.protocol) && url.username && projectId ? trimmed : undefined;
}

/** @param {string} value */
function parseUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}
