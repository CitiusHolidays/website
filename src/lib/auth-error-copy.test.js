import { describe, expect, it } from "bun:test";
import { authErrorCopy, authErrorRetryHref } from "./auth-error-copy";

describe("authErrorCopy", () => {
  it("explains a cancelled Google sign-in", () => {
    const copy = authErrorCopy("access_denied");
    expect(copy.title).toBe("Google sign-in was cancelled");
    expect(copy.code).toBe("access_denied");
  });

  it("groups expired-state codes under one message", () => {
    expect(authErrorCopy("state_mismatch").title).toBe(authErrorCopy("no_code").title);
  });

  it("sends unverified-email linking failures to the confirm-email message", () => {
    expect(authErrorCopy("email_not_verified").title).toBe("Confirm your email first");
    expect(authErrorCopy("unable_to_link_account").title).toBe("Confirm your email first");
  });

  it("falls back for unknown codes and refuses unsafe ones", () => {
    expect(authErrorCopy("something_new").title).toBe("We couldn't sign you in");
    expect(authErrorCopy("<script>").code).toBeNull();
    expect(authErrorCopy(undefined).code).toBeNull();
    expect(authErrorCopy("constructor").title).toBe("We couldn't sign you in");
  });
});

describe("authErrorRetryHref", () => {
  it("returns to the sign-in page the person started from", () => {
    expect(authErrorRetryHref("connect")).toBe("/auth/connect");
    expect(authErrorRetryHref("vendor")).toBe("/auth/vendor");
  });

  it("defaults to the traveller sign-in page", () => {
    expect(authErrorRetryHref(undefined)).toBe("/auth/guest");
    expect(authErrorRetryHref("../evil")).toBe("/auth/guest");
    expect(authErrorRetryHref("constructor")).toBe("/auth/guest");
  });
});
