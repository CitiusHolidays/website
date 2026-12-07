import { describe, expect, test } from "bun:test";
import { reportBoundaryError } from "./reportBoundaryError";

interface Captured {
  exception: unknown;
  tags: Record<string, string>;
  type: string;
}

function recorder() {
  const captured: Captured[] = [];
  let loads = 0;
  return {
    captured,
    load: () => {
      loads += 1;
      return Promise.resolve({
        captureException: (
          cause: unknown,
          hint: { captureContext: { tags: Record<string, string> }; mechanism: { type: string } }
        ) => {
          captured.push({
            exception: cause,
            tags: hint.captureContext.tags,
            type: hint.mechanism.type,
          });
          return "event-id";
        },
      });
    },
    loads: () => loads,
  };
}

describe("reportBoundaryError", () => {
  test("Is a no-op without a DSN and never loads the SDK", async () => {
    const sentry = recorder();
    const results = await Promise.all(
      [undefined, "", "  "].map((dsn) =>
        reportBoundaryError(new Error("x"), "root", { dsn, load: sentry.load })
      )
    );
    expect(results).toEqual([false, false, false]);
    expect(sentry.loads()).toBe(0);
  });

  test("Reports a client-side boundary error with its boundary and source tags", async () => {
    const sentry = recorder();
    const error = new Error("render failed");
    expect(
      await reportBoundaryError(error, "customer-account", {
        dsn: "https://k@h/1",
        load: sentry.load,
      })
    ).toBe(true);
    expect(sentry.captured).toEqual([
      {
        exception: error,
        tags: { boundary: "customer-account", source: "react-boundary" },
        type: "react-boundary",
      },
    ]);
  });

  test("Skips server errors that arrive with only a digest, which the server already reported", async () => {
    const sentry = recorder();
    const serverError = Object.assign(new Error("hidden"), { digest: "123" });
    expect(
      await reportBoundaryError(serverError, "public", { dsn: "https://k@h/1", load: sentry.load })
    ).toBe(false);
    expect(sentry.loads()).toBe(0);
  });

  test("Never throws when the SDK fails to load", async () => {
    const result = await reportBoundaryError(new Error("x"), "root", {
      dsn: "https://k@h/1",
      load: () => Promise.reject(new Error("blocked")),
    });
    expect(result).toBe(false);
  });
});
