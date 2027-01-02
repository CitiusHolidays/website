import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/auth/connect",
});
const noop = () => undefined;
const google = { start: noop };
const email = { signIn: noop, signUp: noop };
const pushed = [];

mock.module("@/lib/auth-client", () => ({
  signInWithEmail: (details) => email.signIn(details),
  signInWithGoogle: () => google.start(),
  signUpWithEmail: (details) => email.signUp(details),
}));
// Bun hands a static image over as its path, which next/image refuses without a size.
mock.module("next/image", () => ({ default: ({ alt }) => <span>{alt}</span> }));
mock.module("next/navigation", () => ({
  useRouter: () => ({ push: (to) => pushed.push(to), refresh: noop }),
}));

let AuthLoginCredentials;
let createRoot;
let unmount = noop;
beforeAll(async () => {
  Object.assign(globalThis, {
    document: dom.window.document,
    Element: dom.window.Element,
    Event: dom.window.Event,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    Node: dom.window.Node,
    window: dom.window,
  });
  ({ createRoot } = await import("react-dom/client"));
  ({ AuthLoginCredentials } = await import("./AuthLoginCredentials"));
});
afterEach(async () => {
  await unmount();
  document.body.replaceChildren();
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

async function open(variant = {}) {
  const page = document.createElement("div");
  document.body.append(page);
  const root = createRoot(page);
  unmount = () => act(async () => root.unmount());
  await act(async () =>
    root.render(
      <AuthLoginCredentials
        copy={{ submitSignIn: "Sign in", submitSignUp: "Sign up" }}
        variant={{
          allowSignup: false,
          authPath: "/auth/connect",
          href: "/portal",
          id: "connect",
          ...variant,
        }}
      />
    )
  );
  return page;
}

async function pressGoogle(start) {
  google.start = start;
  const page = await open();
  const button = [...page.querySelectorAll("button")].find((candidate) =>
    candidate.textContent.includes("Continue with Google")
  );
  await act(async () => button.click());
  return { button, status: page.querySelector('[role="alert"]') };
}

test("A refused Google sign-in says so and gives the form back", async () => {
  const { button, status } = await pressGoogle(async () => ({
    data: null,
    error: { code: "PROVIDER_NOT_FOUND", status: 404 },
  }));
  expect(button.disabled).toBe(false);
  expect(status.textContent).toContain("Google sign-in is not available right now.");
});

test("A Google sign-in that never reached the server blames the connection", async () => {
  const { button, status } = await pressGoogle(() => Promise.reject(new Error("offline")));
  expect(button.disabled).toBe(false);
  expect(status.textContent).toContain("Check your connection");
});

test("A Google sign-in that started stays busy until the page leaves", async () => {
  const { button, status } = await pressGoogle(async () => ({
    data: { redirect: true, url: "https://accounts.google.test" },
    error: null,
  }));
  expect(button.disabled).toBe(true);
  expect(status.textContent).toBe("");
});

/** From signing in to making an account, or back. */
const change = (page) =>
  act(async () =>
    [...page.querySelectorAll('button[type="button"]')]
      .findLast((button) => !button.getAttribute("aria-label"))
      .click()
  );
const send = (page) =>
  act(async () =>
    page
      .querySelector("form")
      .dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }))
  );

test.each([
  ["signing in", "signIn", {}],
  ["making an account", "signUp", { allowSignup: true, authPath: "/auth/login", id: "guest" }],
])("%s that is refused says so and gives the form back", async (_what, how, variant) => {
  email[how] = async () => ({ data: null, error: { code: "INVALID", message: "Refused" } });
  const page = await open(variant);
  if (how === "signUp") {
    await change(page);
  }
  await send(page);
  expect(page.querySelector('[role="alert"]').textContent).not.toBe("");
  expect(page.querySelector('button[type="submit"]').disabled).toBe(false);
});

test("Signing in with email opens the page the person came for", async () => {
  email.signIn = async () => ({ data: {}, error: null });
  const page = await open();
  await send(page);
  expect(pushed).toEqual(["/portal"]);
});

test("A guest can change from signing in to making an account, and back", async () => {
  const page = await open({ allowSignup: true, authPath: "/auth/login", id: "guest" });
  const asksForName = () => page.querySelector('input[name="name"]') !== null;
  expect(asksForName()).toBe(false);
  await change(page);
  expect(asksForName()).toBe(true);
  await change(page);
  expect(asksForName()).toBe(false);
});
