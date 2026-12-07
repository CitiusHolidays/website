import type { init } from "@sentry/nextjs";
import {
  SENTRY_ERROR_SAMPLE_RATE,
  SENTRY_PER_SOURCE_EVENTS_PER_MINUTE,
  SENTRY_TUNNEL_PATH,
} from "./policy.mjs";
import { createBeforeSend, createSourceRateLimiter } from "./scrub";

/**
 * The one place Sentry runtime options are decided. The browser, Node, and edge `Sentry.init`
 * calls all use these builders, so every runtime gets the same privacy settings and scrubber.
 *
 * Kept free of runtime Sentry imports so it is unit-testable and costs nothing without a DSN.
 */

type SentryInitOptions = NonNullable<Parameters<typeof init>[0]>;

export type SentryRuntime = "browser" | "server";

export interface SentryRuntimeSettings {
  dsn: string;
  environment: string;
  release: string | undefined;
  runtime: SentryRuntime;
}

/**
 * Integrations that record more than errors: page and navigation tracing, session health
 * pings, Session Replay, and the user Feedback widget. None is wanted, even when a later SDK
 * version adds one to the defaults.
 */
const EXCLUDED_INTEGRATIONS = new Set([
  "BrowserSession",
  "BrowserTracing",
  "Feedback",
  "Replay",
  "ReplayCanvas",
]);

/**
 * Browser noise with no diagnostic value: the ResizeObserver loop notice is a spec-defined
 * benign warning that browsers surface as an error event.
 */
const IGNORED_ERRORS = [
  "ResizeObserver loop completed with undelivered notifications.",
  "ResizeObserver loop limit exceeded",
];

/** Errors thrown by browser extensions injected into the page, not by this site. */
const EXTENSION_URLS = [
  /^chrome-extension:\/\//i,
  /^moz-extension:\/\//i,
  /^safari-(web-)?extension:\/\//i,
];

export function withoutExcludedIntegrations<IntegrationType extends { name: string }>(
  integrations: IntegrationType[]
) {
  return integrations.filter((integration) => !EXCLUDED_INTEGRATIONS.has(integration.name));
}

/**
 * Sentry v11 replaced `sendDefaultPii` with `dataCollection`, whose defaults collect cookies,
 * headers, query strings, and user details. Everything is turned off except the user agent.
 */
export const SENTRY_DATA_COLLECTION = {
  cookies: false,
  databaseQueryData: false,
  frameContextLines: 0,
  genAI: { inputs: false, outputs: false },
  graphQL: { document: false, variables: false },
  httpBodies: [],
  httpHeaders: { request: { allow: ["user-agent"] }, response: false },
  mcp: { inputs: false, outputs: false },
  queues: false,
  stackFrameVariables: false,
  urlQueryParams: false,
  userInfo: false,
} satisfies SentryInitOptions["dataCollection"];

export function buildSentryOptions(settings: SentryRuntimeSettings): SentryInitOptions {
  const beforeSend = createBeforeSend(createSourceRateLimiter(SENTRY_PER_SOURCE_EVENTS_PER_MINUTE));
  return {
    beforeSend,
    // Performance monitoring is off, so a transaction is never sent.
    beforeSendTransaction: () => null,
    dataCollection: SENTRY_DATA_COLLECTION,
    denyUrls: settings.runtime === "browser" ? EXTENSION_URLS : undefined,
    dsn: settings.dsn,
    environment: settings.environment,
    ignoreErrors: IGNORED_ERRORS,
    integrations: withoutExcludedIntegrations,
    maxBreadcrumbs: 30,
    release: settings.release,
    sampleRate: SENTRY_ERROR_SAMPLE_RATE,
    sendClientReports: false,
    tracePropagationTargets: [],
    tracesSampleRate: 0,
    tunnel: settings.runtime === "browser" ? SENTRY_TUNNEL_PATH : undefined,
  };
}
