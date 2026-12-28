import { test } from "@playwright/test";

export function hasE2eCredentials() {
  return Boolean(process.env.E2E_STAFF_PASSWORD);
}

export function e2eStrictMode() {
  return process.env.E2E_STRICT === "1";
}

/** What a spec needs first. An optional run skips without it; a strict one, as in CI, fails. */
export function requirePrecondition(isMet: boolean, reason: string) {
  if (!isMet && e2eStrictMode()) {
    throw new Error(reason);
  }
  test.skip(!isMet, reason);
}

export const E2E_SKIP_REASON =
  "Set E2E_STAFF_PASSWORD and run convex e2e seed before interaction specs.";
