import { afterAll, beforeAll, expect, test } from "bun:test";

const PAGE = "https://citius.test/auth/connect";
const VERIFIED = "/auth/email-verified?from=connect";
const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;
const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL;
const requests = [];

beforeAll(() => {
  process.env.NEXT_PUBLIC_APP_URL = "https://citius.test";
  globalThis.window = {
    addEventListener: () => undefined,
    location: { href: PAGE, origin: "https://citius.test" },
    removeEventListener: () => undefined,
  };
  globalThis.fetch = (url, init) => {
    requests.push({ body: init?.body ? JSON.parse(init.body) : null, url: String(url) });
    // What Better Auth answers when a sign-in carries a callback URL.
    return Promise.resolve(
      Response.json({ redirect: true, token: "t", url: VERIFIED, user: { id: "u" } })
    );
  };
});

afterAll(() => {
  globalThis.fetch = originalFetch;
  globalThis.window = originalWindow;
  if (originalAppUrl === undefined) {
    delete process.env.NEXT_PUBLIC_APP_URL;
  } else {
    process.env.NEXT_PUBLIC_APP_URL = originalAppUrl;
  }
});

test("Password sign-in leaves the page change to the form and keeps the verification address", async () => {
  const { signInWithEmail } = await import("./auth-client.js");
  const result = await signInWithEmail({
    callbackURL: VERIFIED,
    email: "staff@example.invalid",
    password: "not-a-real-password",
  });
  expect(result.error).toBeNull();
  expect(result.data.user.id).toBe("u");
  const request = requests.find(({ url }) => url.includes("/sign-in/email"));
  expect(request.body.callbackURL).toBe(VERIFIED);
  expect(window.location.href).toBe(PAGE);
});
