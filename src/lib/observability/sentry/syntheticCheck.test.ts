import { describe, expect, test } from "bun:test";
import { syntheticCheckAllowed } from "./syntheticCheck";

const DSN = "https://0123456789abcdef@o123.ingest.sentry.io/4567";
const SECRET = "s".repeat(32);

describe("Synthetic next-server check gate", () => {
  test("Runs only in Preview or development with the secret and a server DSN", () => {
    expect(
      syntheticCheckAllowed({ secret: SECRET, serverDsn: DSN, vercelEnv: "preview" }, SECRET)
    ).toBe(true);
    expect(
      syntheticCheckAllowed({ secret: SECRET, serverDsn: DSN, vercelEnv: "development" }, SECRET)
    ).toBe(true);
  });

  test("Can never run in Production or when VERCEL_ENV is unset", () => {
    for (const vercelEnv of ["production", undefined, "", "Production", "staging"]) {
      expect(
        syntheticCheckAllowed({ secret: SECRET, serverDsn: DSN, vercelEnv }, SECRET),
        String(vercelEnv)
      ).toBe(false);
    }
  });

  test("Refuses a missing, short, or wrong secret and a missing DSN", () => {
    const base = { serverDsn: DSN, vercelEnv: "preview" };
    expect(syntheticCheckAllowed({ ...base, secret: undefined }, null)).toBe(false);
    expect(syntheticCheckAllowed({ ...base, secret: "short" }, "short")).toBe(false);
    expect(syntheticCheckAllowed({ ...base, secret: SECRET }, `${SECRET}x`)).toBe(false);
    expect(syntheticCheckAllowed({ ...base, secret: SECRET }, null)).toBe(false);
    expect(
      syntheticCheckAllowed({ secret: SECRET, serverDsn: undefined, vercelEnv: "preview" }, SECRET)
    ).toBe(false);
  });
});
