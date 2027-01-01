import { expect, test } from "bun:test";
import { RETURN_PATH_HEADER } from "@/lib/requestReturnPath";
import { config, proxy } from "./proxy";

const SITE = "https://www.citiusholidays.com";
const ask = (path) => proxy(new Request(`${SITE}${path}`));

test("An old address with a password leads to the same page without it, and is kept nowhere", () => {
  const answer = ask("/auth/guest?returnTo=%2Faccount&email=asha%40example.test&password=secret");
  expect(answer.status).toBe(303);
  expect(answer.headers.get("location")).toBe(`${SITE}/auth/guest?returnTo=%2Faccount`);
  expect(answer.headers.get("cache-control")).toBe("no-store");
  expect(answer.headers.get("referrer-policy")).toBe("no-referrer");
  expect(JSON.stringify([...answer.headers])).not.toContain("secret");
});

test.each(["/auth/guest", "/auth/reset-password?from=guest&token=abc", "/auth/guest?mode=signup"])(
  "%s opens without a detour",
  (path) => {
    const answer = ask(path);
    expect(answer.headers.get("x-middleware-next")).toBe("1");
    expect(answer.headers.get("location")).toBeNull();
  }
);

test("The Staff Workspace still learns which page was asked for", () => {
  const answer = ask("/portal/queries?search=Asha");
  expect(answer.headers.get(`x-middleware-request-${RETURN_PATH_HEADER}`)).toBe(
    "/portal/queries?search=Asha"
  );
});

test("It runs for sign-in pages, and for Contact only when a form wrote the address", () => {
  expect(config.matcher).toContain("/auth/:path*");
  expect(config.matcher).toContainEqual({
    has: [{ key: "message", type: "query" }],
    source: "/contact",
  });
});
