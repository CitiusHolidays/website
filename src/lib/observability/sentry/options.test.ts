import { describe, expect, test } from "bun:test";
import type { breadcrumbsIntegration } from "@sentry/nextjs";
import {
  BROWSER_BREADCRUMBS,
  buildSentryOptions,
  SENTRY_DATA_COLLECTION,
  withoutExcludedIntegrations,
} from "./options";

const DSN = "https://0123456789abcdef@o123.ingest.sentry.io/4567";

function browserOptions() {
  const requested: Parameters<typeof breadcrumbsIntegration>[0][] = [];
  const fakeBreadcrumbs: typeof breadcrumbsIntegration = (breadcrumbOptions) => {
    requested.push(breadcrumbOptions);
    return { name: "Breadcrumbs" };
  };
  const options = buildSentryOptions({
    breadcrumbsIntegration: fakeBreadcrumbs,
    dsn: DSN,
    environment: "preview",
    release: undefined,
    runtime: "browser",
  });
  return { options, requested };
}

function serverOptions() {
  return buildSentryOptions({
    dsn: DSN,
    environment: "preview",
    release: undefined,
    runtime: "server",
  });
}

function integrationNames(options: ReturnType<typeof serverOptions>) {
  const { integrations } = options;
  if (!integrations || Array.isArray(integrations)) {
    throw new Error("Expected an integrations function");
  }
  return integrations([{ name: "Breadcrumbs" }, { name: "GlobalHandlers" }]).map(
    (integration) => integration.name
  );
}

describe("Sentry runtime options", () => {
  test("Collects errors only: tracing is off by omission, so no span is ever sampled", () => {
    const options = serverOptions();
    expect(options.sampleRate).toBe(1);
    // `tracesSampleRate: 0` would turn tracing on and let an incoming sampled trace through.
    expect("tracesSampleRate" in options).toBe(false);
    expect("tracesSampler" in options).toBe(false);
    expect(options.traceLifecycle).toBe("static");
    expect(options.tracePropagationTargets).toEqual([]);
    expect(options.beforeSendTransaction?.({ type: "transaction" }, {})).toBeNull();
    expect(options.sendClientReports).toBe(false);
  });

  test("Turns off every personal-data collection setting except the user agent", () => {
    expect(SENTRY_DATA_COLLECTION.userInfo).toBe(false);
    expect(SENTRY_DATA_COLLECTION.cookies).toBe(false);
    expect(SENTRY_DATA_COLLECTION.urlQueryParams).toBe(false);
    expect(SENTRY_DATA_COLLECTION.httpBodies).toEqual([]);
    expect(SENTRY_DATA_COLLECTION.httpHeaders).toEqual({
      request: { allow: ["user-agent"] },
      response: false,
    });
    expect(SENTRY_DATA_COLLECTION.stackFrameVariables).toBe(false);
    expect(SENTRY_DATA_COLLECTION.frameContextLines).toBe(0);
  });

  test("Removes tracing, session, Replay, Feedback, and default breadcrumb integrations", () => {
    const kept = withoutExcludedIntegrations([
      { name: "GlobalHandlers" },
      { name: "Breadcrumbs" },
      { name: "BrowserTracing" },
      { name: "BrowserSession" },
      { name: "Replay" },
      { name: "Feedback" },
      { name: "Dedupe" },
    ]);
    expect(kept.map((integration) => integration.name)).toEqual(["GlobalHandlers", "Dedupe"]);
  });

  test("The browser records navigation breadcrumbs only; DOM breadcrumbs are off at collection", () => {
    const { options, requested } = browserOptions();
    expect(integrationNames(options)).toEqual([
      "GlobalHandlers",
      "CitiusEnvelopeGuard",
      "Breadcrumbs",
    ]);
    expect(requested).toEqual([BROWSER_BREADCRUMBS]);
    expect(BROWSER_BREADCRUMBS).toEqual({
      console: false,
      dom: false,
      fetch: false,
      history: true,
      sentry: false,
      xhr: false,
    });
  });

  test("Every runtime runs the envelope guard", () => {
    expect(integrationNames(serverOptions())).toEqual(["GlobalHandlers", "CitiusEnvelopeGuard"]);
  });

  test("Only the browser uses the same-origin tunnel and extension filters", () => {
    const { options: browser } = browserOptions();
    const server = serverOptions();
    expect(browser.tunnel).toBe("/monitoring");
    expect(browser.denyUrls?.length).toBe(3);
    expect(server.tunnel).toBeUndefined();
    expect(server.denyUrls).toBeUndefined();
  });

  test("Each runtime gets its own rate limiter", () => {
    const first = serverOptions();
    const second = serverOptions();
    for (let index = 0; index < 10; index += 1) {
      expect(first.beforeSend?.({ message: "x", type: undefined }, {})).not.toBeNull();
    }
    expect(first.beforeSend?.({ message: "x", type: undefined }, {})).toBeNull();
    expect(second.beforeSend?.({ message: "x", type: undefined }, {})).not.toBeNull();
  });
});
