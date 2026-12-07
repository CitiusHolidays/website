"use client";

import { useEffect } from "react";
import { isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";

/**
 * Reports an error shown by a React error boundary to Sentry. Without NEXT_PUBLIC_SENTRY_DSN it
 * does nothing and never loads the SDK. It changes no UI: the boundary renders exactly as before.
 */

interface BoundaryCapture {
  captureException: (
    cause: unknown,
    hint: {
      captureContext: { tags: Record<string, string> };
      mechanism: { handled: boolean; type: string };
    }
  ) => string;
}

export interface BoundaryReportDependencies {
  dsn: string | undefined;
  load: () => Promise<BoundaryCapture>;
}

const defaultDependencies: BoundaryReportDependencies = {
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  // The DSN is inlined at build time, so without one this folds to the rejecting loader and the
  // build contains no Sentry SDK chunk at all.
  load: process.env.NEXT_PUBLIC_SENTRY_DSN
    ? () => import("@sentry/nextjs")
    : () => Promise.reject(new Error("Sentry is not configured")),
};

/**
 * Errors from server rendering reach the browser with only a `digest`; the server already
 * reported the original through `onRequestError`, so reporting the redacted copy would duplicate it.
 */
function isServerDigestError(cause: unknown) {
  return isRuntimeObject(cause) && "digest" in cause && isRuntimeString(cause.digest);
}

export async function reportBoundaryError(
  cause: unknown,
  boundary: string,
  dependencies: BoundaryReportDependencies = defaultDependencies
) {
  if (!dependencies.dsn?.trim() || isServerDigestError(cause)) {
    return false;
  }
  try {
    const sentry = await dependencies.load();
    sentry.captureException(cause, {
      captureContext: { tags: { boundary, source: "react-boundary" } },
      mechanism: { handled: true, type: "react-boundary" },
    });
    return true;
  } catch {
    // Monitoring must never break the error screen itself.
    return false;
  }
}

/**
 * Call from an error boundary component. `shouldReport` lets a boundary skip expected outcomes,
 * such as the Staff Workspace's forbidden and missing pages.
 */
export function useReportBoundaryError(cause: unknown, boundary: string, shouldReport = true) {
  useEffect(() => {
    if (shouldReport) {
      reportBoundaryError(cause, boundary).catch(() => undefined);
    }
  }, [boundary, cause, shouldReport]);
}
