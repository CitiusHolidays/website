import { describe, expect, test } from "bun:test";
import { measuredAddress, withoutPrivateParams } from "./privateAddress";

const SITE = "https://www.citiusholidays.com";
const clean = (path: string) => withoutPrivateParams(new URL(path, SITE)).href.slice(SITE.length);

describe("An address without anything private", () => {
  test.each([
    ["/auth/guest?email=asha%40example.test&password=secret", "/auth/guest"],
    ["/auth/connect?returnTo=%2Fportal&email=a&password=b", "/auth/connect?returnTo=%2Fportal"],
    ["/auth/vendor?otp=123456&unknown=words", "/auth/vendor"],
    ["/auth/reset-password?new-password=a&confirm-new-password=b", "/auth/reset-password"],
    ["/contact?company=&name=Asha&email=a&phone=9&subject=x&message=y", "/contact"],
    ["/contact?intent=mice-proposal&message=y", "/contact?intent=mice-proposal"],
  ])("%s", (path, expected) => {
    expect(clean(path)).toBe(expected);
  });

  test.each([
    "/auth/guest?mode=signup",
    "/auth/guest?error=INVALID_TOKEN&returnTo=%2Faccount%3Ftab%3Dsettings",
    "/auth/forgot-password?from=connect",
    "/auth/reset-password?from=guest&token=abc123",
    "/auth/email-verified?from=guest&next=%2Faccount",
    "/auth/error?error=access_denied&from=guest",
    "/auth?callbackUrl=%2Fportal&error=Callback",
    "/auth/guest?utm_source=mail",
    "/contact?intent=trip-like-this&destination=bali",
    "/sacred-bharat/places?search=Kashi&state=Kerala",
  ])("%s stays as it is", (path) => {
    expect(clean(path)).toBe(path);
  });
});

describe("What the visitor counters are told", () => {
  test.each([
    ["/auth/guest?email=asha%40example.test&password=secret", "/auth/guest"],
    ["/auth/reset-password?from=guest&token=abc123", "/auth/reset-password"],
    ["/portal/travellers?search=Asha+Rao#row", "/portal/travellers"],
    ["/contact?name=Asha&utm_source=mail", "/contact?utm_source=mail"],
    ["/?utm_campaign=goa", "/?utm_campaign=goa"],
  ])("%s", (path, expected) => {
    expect(measuredAddress(`${SITE}${path}`)).toBe(`${SITE}${expected}`);
  });

  test("An address that cannot be read loses everything after the page", () => {
    expect(measuredAddress("/auth/guest?password=secret")).toBe("/auth/guest");
  });
});
