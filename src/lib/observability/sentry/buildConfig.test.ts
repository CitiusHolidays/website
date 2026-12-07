import { describe, expect, test } from "bun:test";
import { resolveSentryBuildPlan, sentryBuildOptions } from "./buildConfig.mjs";
import { normalizeSentryDsn, parseSentryDsn, resolveSentryEnvironment } from "./policy.mjs";

const DSN = "https://0123456789abcdef@o123.ingest.sentry.io/4567";
const REVISION = "a".repeat(40);

describe("Sentry DSN and environment", () => {
  test("Parses a DSN into one canonical string and its envelope endpoint", () => {
    expect(parseSentryDsn(` ${DSN} `)).toEqual({
      dsn: DSN,
      envelopeUrl: "https://o123.ingest.sentry.io/api/4567/envelope/",
      projectId: "4567",
      publicKey: "0123456789abcdef",
    });
    const relayed = "http://key@relay.internal:9000/sentry/proxy/42";
    expect(parseSentryDsn(relayed)).toEqual({
      dsn: relayed,
      envelopeUrl: "http://relay.internal:9000/sentry/proxy/api/42/envelope/",
      projectId: "42",
      publicKey: "key",
    });
    expect(normalizeSentryDsn(` ${DSN} `)).toBe(DSN);
  });

  test("Rejects every DSN the SDK would reject or quietly rewrite", () => {
    for (const value of [
      undefined,
      "",
      "   ",
      "not a url",
      "https://o1.ingest.sentry.io/1",
      "ftp://k@h/1",
      "https://k@h/",
      // The SDK drops a password, keeps `1` of `1?x=1` or `12a`, and fetch lowercases a host.
      "https://key:secret@o1.ingest.sentry.io/1",
      "https://key@o1.ingest.sentry.io/1?x=1",
      "https://key@o1.ingest.sentry.io/1#x",
      "https://key@o1.ingest.sentry.io/12a",
      "https://key@o1.ingest.sentry.io/abc",
      "https://key@O1.Ingest.Sentry.io/1",
      "https://key@o1.ingest.sentry.io:0443/1",
      "https://key@o1.ingest.sentry.io:70000/1",
      "https://key@o1.ingest.sentry.io/../1",
      "https://key@o1.ingest.sentry.io//1",
      "https://key@[::1]/1",
      "https://ke-y@o1.ingest.sentry.io/1",
      "https://@o1.ingest.sentry.io/1",
    ]) {
      expect(parseSentryDsn(value), String(value)).toBeUndefined();
      expect(normalizeSentryDsn(value), String(value)).toBeUndefined();
    }
  });

  test("Accepts only DNS host names whose DSN survives URL parsing unchanged", () => {
    for (const value of [
      // Not a host name at all, or an IP address in a form URL parsing would rewrite.
      "https://key@example.123/1",
      "https://key@127.1/1",
      "https://key@127.0.0.1/1",
      "https://key@0x7f.0.0.1/1",
      "https://key@2130706433/1",
      "https://key@1.2.3/1",
      // Malformed labels, and a default port that URL parsing drops.
      "https://key@-sentry.example.com/1",
      "https://key@sentry-.example.com/1",
      "https://key@sentry..example.com/1",
      `https://key@${"a".repeat(64)}.example.com/1`,
      "https://key@sentry.example.com:443/1",
      "http://key@sentry.example.com:80/1",
    ]) {
      expect(parseSentryDsn(value), value).toBeUndefined();
    }
    for (const value of [
      "https://key@sentry.example.com/1",
      "http://key@localhost:9000/1",
      "https://key@o1.ingest.us.sentry.io/4500000000000011",
      "https://key@sentry-1.example.co.in:8443/relay/2",
    ]) {
      const parsed = parseSentryDsn(value);
      expect(parsed?.dsn, value).toBe(value);
      expect(new URL(parsed?.dsn ?? "").href).toBe(value);
    }
  });

  test("Maps VERCEL_ENV to a Sentry environment and defaults to development", () => {
    expect(resolveSentryEnvironment("production")).toBe("production");
    expect(resolveSentryEnvironment("preview")).toBe("preview");
    expect(resolveSentryEnvironment(undefined)).toBe("development");
    expect(resolveSentryEnvironment("staging")).toBe("development");
  });
});

describe("Sentry build plan", () => {
  test("Is a complete no-op without a DSN", () => {
    const plan = resolveSentryBuildPlan({
      SENTRY_AUTH_TOKEN: "token",
      SENTRY_ORG: "citius",
      SENTRY_PROJECT: "website",
    });
    expect(plan.enabled).toBe(false);
    expect(plan.invalidDsnKeys).toEqual([]);
  });

  test("Reports a malformed DSN instead of failing the build", () => {
    const plan = resolveSentryBuildPlan({ NEXT_PUBLIC_SENTRY_DSN: "oops", SENTRY_DSN: DSN });
    expect(plan.enabled).toBe(true);
    expect(plan.invalidDsnKeys).toEqual(["NEXT_PUBLIC_SENTRY_DSN"]);
    // The browser bundle gets an empty string, so its Sentry imports are compiled out.
    expect(plan.browserDsn).toBe("");
    expect(resolveSentryBuildPlan({ NEXT_PUBLIC_SENTRY_DSN: ` ${DSN} ` }).browserDsn).toBe(DSN);
  });

  test("Never publishes a DSN to the browser that the SDK would rewrite", () => {
    const plan = resolveSentryBuildPlan({
      NEXT_PUBLIC_SENTRY_DSN: "https://key:secret@o1.ingest.sentry.io/1",
      SENTRY_DSN: "https://key@o1.ingest.sentry.io/1?x=1",
    });
    expect(plan.browserDsn).toBe("");
    expect(plan.enabled).toBe(false);
    expect(plan.invalidDsnKeys).toEqual(["NEXT_PUBLIC_SENTRY_DSN", "SENTRY_DSN"]);
  });

  test("Plans a source-map upload only when token, org, and project are all set", () => {
    expect(
      resolveSentryBuildPlan({ SENTRY_AUTH_TOKEN: "t", SENTRY_DSN: DSN, SENTRY_ORG: "o" })
        .sourceMapUpload
    ).toBeNull();
    expect(
      resolveSentryBuildPlan({
        SENTRY_AUTH_TOKEN: "t",
        SENTRY_DSN: DSN,
        SENTRY_ORG: "o",
        SENTRY_PROJECT: "p",
      }).sourceMapUpload
    ).toEqual({ authToken: "t", org: "o", project: "p" });
  });

  test("Without upload credentials: no source maps, no release, no tunnel route, no telemetry", () => {
    const options = sentryBuildOptions(resolveSentryBuildPlan({ SENTRY_DSN: DSN }), REVISION);
    expect(options.sourcemaps).toEqual({ deleteSourcemapsAfterUpload: false, disable: true });
    expect(options.release).toEqual({ create: false, finalize: false, name: REVISION });
    expect(options.authToken).toBeUndefined();
    expect(options.tunnelRoute).toBe(false);
    expect(options.telemetry).toBe(false);
    expect(options.automaticVercelMonitors).toBe(false);
  });

  test("With upload credentials: uploads privately and deletes the maps from the output", () => {
    const options = sentryBuildOptions(
      resolveSentryBuildPlan({
        SENTRY_AUTH_TOKEN: "t",
        SENTRY_DSN: DSN,
        SENTRY_ORG: "o",
        SENTRY_PROJECT: "p",
      }),
      REVISION
    );
    expect(options.sourcemaps).toEqual({ deleteSourcemapsAfterUpload: true });
    expect(options.release).toEqual({ create: true, finalize: true, name: REVISION });
    expect(options.widenClientFileUpload).toBe(false);
  });
});
