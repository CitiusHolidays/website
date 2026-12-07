import { describe, expect, test } from "bun:test";
import {
  checkOAuthState,
  newOAuthStateToken,
  OAUTH_STATE_TTL_MS,
  oauthStateDigest,
} from "./googleDriveOAuthState";

const NOW = Date.UTC(2026, 11, 6, 9, 0, 0);
const BASE64URL_32_BYTES = /^[A-Za-z0-9_-]{43}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const record = { expiresAt: NOW + OAUTH_STATE_TTL_MS, staffId: "admin-1" };

describe("OAuth state tokens", () => {
  test("are 256-bit, URL-safe and different every time", () => {
    const first = newOAuthStateToken();
    const second = newOAuthStateToken();
    expect(first).toMatch(BASE64URL_32_BYTES);
    expect(first).not.toBe(second);
  });

  test("are stored only as a SHA-256 digest", async () => {
    const digest = await oauthStateDigest("state-token");
    expect(digest).toMatch(SHA256_HEX);
    expect(digest).not.toContain("state-token");
    expect(await oauthStateDigest("state-token")).toBe(digest);
    expect(await oauthStateDigest("state-token2")).not.toBe(digest);
  });
});

describe("checkOAuthState", () => {
  test("accepts a fresh state whose Admin still holds Admin", () => {
    expect(checkOAuthState(record, { boundStaffIsAdmin: true, now: NOW })).toEqual({
      ok: true,
      staffId: "admin-1",
    });
  });

  test("lasts ten minutes and no longer", () => {
    expect(
      checkOAuthState(record, { boundStaffIsAdmin: true, now: NOW + OAUTH_STATE_TTL_MS - 1 }).ok
    ).toBe(true);
    expect(
      checkOAuthState(record, { boundStaffIsAdmin: true, now: NOW + OAUTH_STATE_TTL_MS })
    ).toEqual({ ok: false, reason: "expired_state" });
  });

  test("refuses an unknown or already-used state", () => {
    expect(checkOAuthState(null, { boundStaffIsAdmin: true, now: NOW })).toEqual({
      ok: false,
      reason: "unknown_state",
    });
  });

  test("refuses when the Admin who started it no longer holds Admin", () => {
    expect(checkOAuthState(record, { boundStaffIsAdmin: false, now: NOW })).toEqual({
      ok: false,
      reason: "admin_changed",
    });
  });
});
