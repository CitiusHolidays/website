import { describe, expect, spyOn, test } from "bun:test";
import { options } from "./auth";

describe("Better Auth sign-in policy", () => {
  test("links Google into an email/password account only after its email is verified", () => {
    const linking = options.account.accountLinking;
    expect(linking.enabled).toBe(true);
    expect(linking.allowDifferentEmails).toBe(false);
    expect(linking.trustedProviders).toBeArray();
    expect(linking.requireLocalEmailVerified).toBe(true);
  });

  test("signs the person in when they open their verification link", () => {
    expect(options.emailVerification.autoSignInAfterVerification).toBe(true);
    expect(options.emailAndPassword.requireEmailVerification).toBe(true);
  });

  test("signs out every existing session when a password is reset", () => {
    expect(options.emailAndPassword.revokeSessionsOnPasswordReset).toBe(true);
  });

  test("logs what Better Auth says and the kind of error, never the account in it", () => {
    const log = spyOn(console, "error").mockImplementation(() => undefined);
    const cause = new TypeError("Could not save guest@example.invalid");
    options.logger.log("error", "Unable to create OAuth user", cause, {
      email: "guest@example.invalid",
    });
    expect(log.mock.calls).toEqual([["[Better Auth] Unable to create OAuth user TypeError"]]);
    log.mockRestore();
  });
});
