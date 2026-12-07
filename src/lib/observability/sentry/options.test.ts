import { describe, expect, test } from "bun:test";
import { buildSentryOptions, SENTRY_DATA_COLLECTION, withoutExcludedIntegrations } from "./options";

const DSN = "https://0123456789abcdef@o123.ingest.sentry.io/4567";

describe("Sentry runtime options", () => {
  test("Collects errors only: every error sampled, no tracing, no transactions", () => {
    const options = buildSentryOptions({
      dsn: DSN,
      environment: "preview",
      release: "r",
      runtime: "server",
    });
    expect(options.sampleRate).toBe(1);
    expect(options.tracesSampleRate).toBe(0);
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

  test("Removes tracing, session, Replay, and Feedback integrations", () => {
    const kept = withoutExcludedIntegrations([
      { name: "GlobalHandlers" },
      { name: "BrowserTracing" },
      { name: "BrowserSession" },
      { name: "Replay" },
      { name: "Feedback" },
      { name: "Dedupe" },
    ]);
    expect(kept.map((integration) => integration.name)).toEqual(["GlobalHandlers", "Dedupe"]);
  });

  test("Only the browser uses the same-origin tunnel and extension filters", () => {
    const browser = buildSentryOptions({
      dsn: DSN,
      environment: "preview",
      release: undefined,
      runtime: "browser",
    });
    const server = buildSentryOptions({
      dsn: DSN,
      environment: "preview",
      release: undefined,
      runtime: "server",
    });
    expect(browser.tunnel).toBe("/monitoring");
    expect(browser.denyUrls?.length).toBe(3);
    expect(server.tunnel).toBeUndefined();
    expect(server.denyUrls).toBeUndefined();
  });

  test("Each runtime gets its own rate limiter", () => {
    const first = buildSentryOptions({
      dsn: DSN,
      environment: "preview",
      release: undefined,
      runtime: "server",
    });
    const second = buildSentryOptions({
      dsn: DSN,
      environment: "preview",
      release: undefined,
      runtime: "server",
    });
    for (let index = 0; index < 10; index += 1) {
      expect(first.beforeSend?.({ message: "x", type: undefined }, {})).not.toBeNull();
    }
    expect(first.beforeSend?.({ message: "x", type: undefined }, {})).toBeNull();
    expect(second.beforeSend?.({ message: "x", type: undefined }, {})).not.toBeNull();
  });
});
