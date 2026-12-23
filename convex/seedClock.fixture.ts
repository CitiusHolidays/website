import { vi } from "vitest";

const EARLIER_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * convex-test starts no transaction before its last commit. After two commits on a frozen clock the
 * next one runs 1 ms late, and a clock that is set back does not go back for the server.
 * Call this before seeding and the function it returns after, so the test itself runs on its exact time.
 */
export function seedEarlier() {
  if (!vi.isFakeTimers()) {
    return () => undefined;
  }
  const now = Date.now();
  vi.setSystemTime(now - EARLIER_MS);
  return () => {
    vi.setSystemTime(now);
  };
}
