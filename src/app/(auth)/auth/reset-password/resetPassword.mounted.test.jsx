import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/auth/reset-password",
});
const noop = () => undefined;
const server = { answer: noop, asked: [] };

mock.module("@/lib/auth-client", () => ({
  authClient: {
    resetPassword: (details) => {
      server.asked.push(details);
      return server.answer();
    },
  },
}));
mock.module("next/image", () => ({ default: ({ alt }) => <span>{alt}</span> }));
mock.module("next/navigation", () => ({
  usePathname: () => "/auth/reset-password",
  useRouter: () => ({ push: noop, refresh: noop }),
  useSearchParams: () => new URLSearchParams("token=made-up-token"),
}));

let ResetPasswordPage;
let createRoot;
let unmount = noop;
beforeAll(async () => {
  Object.assign(globalThis, {
    document: dom.window.document,
    Element: dom.window.Element,
    Event: dom.window.Event,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    Node: dom.window.Node,
    window: dom.window,
  });
  dom.window.matchMedia = () => ({
    addEventListener: noop,
    matches: false,
    removeEventListener: noop,
  });
  globalThis.matchMedia = dom.window.matchMedia;
  ({ createRoot } = await import("react-dom/client"));
  ({ default: ResetPasswordPage } = await import("./page.client"));
});
afterEach(async () => {
  await unmount();
  server.asked.length = 0;
  document.body.replaceChildren();
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

function type(field, value) {
  Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
    field,
    value
  );
  field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
}

/** Fills in the form, presses "Set password", and gives back what the person then sees. */
async function choose(password, again = password) {
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  unmount = () => act(async () => root.unmount());
  await act(async () => root.render(<ResetPasswordPage />));
  const form = page.querySelector("form");
  act(() => {
    type(form.querySelector('[name="new-password"]'), password);
    type(form.querySelector('[name="confirm-new-password"]'), again);
  });
  await act(async () =>
    form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }))
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  return {
    button: page.querySelector('button[type="submit"]'),
    note: page.querySelector("#reset-password-status")?.textContent ?? "",
    page,
  };
}

test.each([
  ["two that differ", "long enough", "long enougt", "Passwords do not match."],
  ["one that is too short", "short", "short", "Password must be at least 8 characters."],
])("%s are refused in words, before anything is sent", async (_what, first, again, words) => {
  const { button, note } = await choose(first, again);
  expect(note).toBe(words);
  expect(button.disabled).toBe(false);
  expect(server.asked).toEqual([]);
});

test.each([
  ["refused by the server", async () => ({ error: { message: "INVALID_TOKEN" } })],
  ["lost on the way", () => Promise.reject(new Error("offline"))],
])("a new password %s says so and gives the form back", async (_what, answer) => {
  server.answer = answer;
  const { button, note } = await choose("long enough");
  expect(server.asked).toEqual([{ newPassword: "long enough", token: "made-up-token" }]);
  expect(note).not.toBe("");
  expect(button.disabled).toBe(false);
  expect(button.textContent).toBe("Set password");
});

test("a new password that was saved says so and shows the way to sign in", async () => {
  server.answer = async () => ({ data: { status: true }, error: null });
  const { note, page } = await choose("long enough");
  expect(note).toContain("Password reset successful");
  expect(page.querySelector("form")).toBeNull();
  const links = [...page.querySelectorAll("a")].map((link) => link.textContent);
  expect(links.some((words) => words.includes("Redirecting to sign in"))).toBe(true);
  expect(links.some((words) => words.includes("Request a new link"))).toBe(false);
});
