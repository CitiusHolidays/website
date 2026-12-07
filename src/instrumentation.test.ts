import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const SOURCE_ROOT = import.meta.dir;
const STATIC_SENTRY_IMPORT = /^import .*@sentry\/nextjs/m;
const originalServerDsn = process.env.SENTRY_DSN;

afterEach(() => {
  if (originalServerDsn === undefined) {
    delete process.env.SENTRY_DSN;
  } else {
    process.env.SENTRY_DSN = originalServerDsn;
  }
});

describe("Error monitoring without a DSN", () => {
  test("Server hooks return without loading the Sentry SDK", async () => {
    delete process.env.SENTRY_DSN;
    const { onRequestError, register } = await import("./instrumentation");
    // Loading @sentry/nextjs under Bun would throw (its bun build needs @sentry/bun), so a clean
    // return proves the SDK was never imported.
    expect(await register()).toBeUndefined();
    const result = await onRequestError(
      new Error("boom"),
      { headers: {}, method: "GET", path: "/" },
      {
        renderSource: "react-server-components",
        revalidateReason: undefined,
        routePath: "/",
        routerKind: "App Router",
        routeType: "render",
      }
    );
    expect(result).toBeUndefined();
  });

  test("The browser entry gates the SDK import behind the inlined DSN check", () => {
    const source = readFileSync(resolve(SOURCE_ROOT, "instrumentation-client.ts"), "utf8");
    expect(source).toContain("if (process.env.NEXT_PUBLIC_SENTRY_DSN) {");
    expect(source).not.toMatch(STATIC_SENTRY_IMPORT);
  });
});
