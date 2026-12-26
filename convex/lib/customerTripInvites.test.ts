import { describe, expect, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import {
  emailedInviteToken,
  hashTripInviteToken,
  TRIP_INVITE_TOKEN_PATTERN,
} from "./customerTripInvites";

const SECRET = "auth-secret-for-tests";

describe("the token of an invite the server emails", () => {
  test("is HMAC-SHA256 of the invite id under a key made from the auth secret", async () => {
    const key = createHash("sha256")
      .update(`citius-customer-trip-invite-email-v1:${SECRET}`)
      .digest();
    const ids = ["k57invite0001", "k57invite0002", "k57invite0003", "x".repeat(200)];
    const tokens = await Promise.all(ids.map((id) => emailedInviteToken(SECRET, id)));
    expect(tokens).toEqual(
      ids.map((id) => createHmac("sha256", key).update(id).digest("base64url"))
    );
    expect(new Set(tokens).size).toBe(ids.length);
    expect(tokens.every((token) => TRIP_INVITE_TOKEN_PATTERN.test(token))).toBe(true);
  });

  test("changes with the secret, and is never made without one", async () => {
    const [token, other] = await Promise.all([
      emailedInviteToken(SECRET, "k57invite0001"),
      emailedInviteToken("another-secret", "k57invite0001"),
    ]);
    expect(await hashTripInviteToken(token)).not.toBe(await hashTripInviteToken(other));
    await expect(emailedInviteToken("", "k57invite0001")).rejects.toThrow("BETTER_AUTH_SECRET");
  });
});
