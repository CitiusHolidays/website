/**
 * The approved error-monitoring policy, shared by the Sentry runtime configs, the build
 * configuration, and the readiness gate in config/release/error-monitoring-readiness.json.
 * A test keeps the two in step; change both together.
 *
 * Plain .mjs so next.config.mjs can import it without a TypeScript loader.
 */

/** Stamped on every event as the `redaction_policy_version` tag. */
export const SENTRY_REDACTION_POLICY_VERSION = "2026-12-06.2";

/** Larger events are trimmed, then dropped if still too large. */
export const SENTRY_MAX_EVENT_BYTES = 16_384;

/** Per page (browser) or per server instance, per error source. */
export const SENTRY_PER_SOURCE_EVENTS_PER_MINUTE = 10;

/** Every error that passes the scrubber and the rate cap is sent. */
export const SENTRY_ERROR_SAMPLE_RATE = 1;

/** Same-origin path the browser posts events to, so the CSP needs no ingest origin. */
export const SENTRY_TUNNEL_PATH = "/monitoring";

const ENVIRONMENTS = new Set(["development", "preview", "production"]);
/**
 * The only DSN shape accepted. It is stricter than the SDK's own parser, which quietly drops a
 * password, cuts a project id such as `123?x` down to `123`, and accepts hosts that fetch would
 * rewrite (upper case, IPv6 zones). Anything the SDK would reject or rewrite is refused here,
 * before the value is published to the browser, so the build, `Sentry.init`, and the tunnel
 * allowlist all hold the same string.
 *
 *   protocol :// public key @ host [:port] / [path/] numeric project id
 */
const DSN_PATTERN =
  /^(https?):\/\/(\w+)@([a-z0-9-]+(?:\.[a-z0-9-]+)*)(?::([1-9]\d{0,4}))?\/((?:[\w.~-]+\/)*)(\d+)$/;
const DOT_SEGMENT = /^\.+$/;
const MAX_PORT = 65_535;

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
 * @typedef {object} SentryDsn
 * @property {string} dsn The canonical DSN, the same string the SDK serializes for it.
 * @property {string} envelopeUrl Sentry's envelope endpoint for the project.
 * @property {string} projectId
 * @property {string} publicKey
 */

/**
 * The one DSN parser. Build validation, `Sentry.init`, and the tunnel allowlist all use it.
 * Returns undefined for an unset, blank, or malformed DSN, which turns monitoring off rather
 * than failing the build or the request.
 *
 * @param {string | undefined} value
 * @returns {SentryDsn | undefined}
 */
export function parseSentryDsn(value) {
  const match = DSN_PATTERN.exec(value?.trim() ?? "");
  if (!match) {
    return;
  }
  const [, protocol, publicKey, host, port = "", pathWithSlash = "", projectId] = match;
  const path = pathWithSlash.slice(0, -1);
  if (Number(port) > MAX_PORT || path.split("/").some((segment) => DOT_SEGMENT.test(segment))) {
    return;
  }
  const hostAndPort = port ? `${host}:${port}` : host;
  const prefix = path ? `/${path}` : "";
  return {
    dsn: `${protocol}://${publicKey}@${hostAndPort}${prefix}/${projectId}`,
    envelopeUrl: `${protocol}://${hostAndPort}${prefix}/api/${projectId}/envelope/`,
    projectId,
    publicKey,
  };
}

/**
 * The canonical DSN string, or undefined. See {@link parseSentryDsn}.
 *
 * @param {string | undefined} value
 */
export function normalizeSentryDsn(value) {
  return parseSentryDsn(value)?.dsn;
}
