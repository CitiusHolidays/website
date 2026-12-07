import type { breadcrumbsIntegration, init } from "@sentry/nextjs";
import { envelopeGuardIntegration } from "./envelope";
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

interface SharedRuntimeSettings {
  dsn: string;
  environment: string;
  release: string | undefined;
}

interface BrowserRuntimeSettings extends SharedRuntimeSettings {
  /** The SDK's factory, passed in so this module never imports the SDK at runtime. */
  breadcrumbsIntegration: typeof breadcrumbsIntegration;
  runtime: "browser";
}

interface ServerRuntimeSettings extends SharedRuntimeSettings {
  runtime: "server";
}

export type SentryRuntimeSettings = BrowserRuntimeSettings | ServerRuntimeSettings;

/**
 * Integrations that record more than errors: page and navigation tracing, session health
 * pings, Session Replay, and the user Feedback widget. None is wanted, even when a later SDK
 * version adds one to the defaults. The default `Breadcrumbs` integration is replaced in the
 * browser by one configured with BROWSER_BREADCRUMBS.
 */
const EXCLUDED_INTEGRATIONS = new Set([
  "Breadcrumbs",
  "BrowserSession",
  "BrowserTracing",
  "Feedback",
  "Replay",
  "ReplayCanvas",
]);

/**
 * Browser breadcrumbs: navigation only. DOM breadcrumbs (`ui.click`, `ui.input`) describe the
 * element touched, including its `aria-label`, and staff screens label controls with a
 * traveller's name. Console, fetch, and XHR breadcrumbs carry free text and URLs, and `sentry`
 * breadcrumbs repeat earlier error messages. The scrubber drops all of these again.
 */
export const BROWSER_BREADCRUMBS = {
  console: false,
  dom: false,
  fetch: false,
  history: true,
  sentry: false,
  xhr: false,
} as const;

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

/**
 * Tracing is off by omission: neither `tracesSampleRate` nor `tracesSampler` is set, so the
 * SDK's `hasSpansEnabled` is false and no span is ever sampled, not even under an incoming
 * `sentry-trace` header that says "sampled". Setting `tracesSampleRate: 0` would not do this:
 * it enables tracing and lets a sampled parent through. `traceLifecycle: "static"` also stops
 * the server SDK adding its span-streaming integration, and the envelope guard drops any
 * non-error item that still appears.
 */
export function buildSentryOptions(settings: SentryRuntimeSettings): SentryInitOptions {
  // Only the server SDKs keep exact server build paths; the browser keeps client chunk paths.
  const buildSide = settings.runtime === "server" ? "server" : "client";
  const beforeSend = createBeforeSend(
    createSourceRateLimiter(SENTRY_PER_SOURCE_EVENTS_PER_MINUTE),
    buildSide
  );
  const added = [envelopeGuardIntegration(buildSide)];
  if (settings.runtime === "browser") {
    added.push(settings.breadcrumbsIntegration(BROWSER_BREADCRUMBS));
  }
  return {
    beforeSend,
    beforeSendTransaction: () => null,
    dataCollection: SENTRY_DATA_COLLECTION,
    denyUrls: settings.runtime === "browser" ? EXTENSION_URLS : undefined,
    dsn: settings.dsn,
    environment: settings.environment,
    ignoreErrors: IGNORED_ERRORS,
    integrations: (defaults) => [...withoutExcludedIntegrations(defaults), ...added],
    maxBreadcrumbs: 30,
    release: settings.release,
    sampleRate: SENTRY_ERROR_SAMPLE_RATE,
    sendClientReports: false,
    traceLifecycle: "static",
    tracePropagationTargets: [],
    tunnel: settings.runtime === "browser" ? SENTRY_TUNNEL_PATH : undefined,
  };
}
