import { describe, expect, test } from "bun:test";
import { resolveSentryBuildPlan, sentryBuildOptions } from "./buildConfig.mjs";
import { normalizeSentryDsn, resolveSentryEnvironment } from "./policy.mjs";

const DSN = "https://0123456789abcdef@o123.ingest.sentry.io/4567";
const REVISION = "a".repeat(40);

describe("Sentry DSN and environment", () => {
  test("Accepts only well-formed DSNs", () => {
    expect(normalizeSentryDsn(` ${DSN} `)).toBe(DSN);
    for (const value of [
      undefined,
      "",
      "   ",
      "not a url",
      "https://o1.ingest.sentry.io/1",
      "ftp://k@h/1",
      "https://k@h/",
    ]) {
      expect(normalizeSentryDsn(value), String(value)).toBeUndefined();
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
