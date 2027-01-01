import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { until } from "@/components/portal/portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/sacred-bharat",
});
const originalFetch = globalThis.fetch;
const originalSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
const ROUTE_BUTTON = /Suggest a route with AI|Try again/;
let createRoot;
let isBoxShown = false;
let JourneyPlannerPanel;

beforeAll(async () => {
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "test-site-key";
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
  globalThis.fetch = mock(() => Promise.reject(new Error("nothing may be sent")));
  // A check that does not come.
  mock.module("@/components/ui/useSecurityTokens", () => ({
    useSecurityTokens: () => ({
      checkKey: 0,
      checkProps: {},
      isBoxShown: () => isBoxShown,
      takeSecurityToken: () => Promise.resolve(""),
    }),
  }));
  ({ createRoot } = await import("react-dom/client"));
  ({ default: JourneyPlannerPanel } = await import("./JourneyPlannerPanel"));
});

afterAll(() => {
  mock.restore();
  globalThis.fetch = originalFetch;
  if (originalSiteKey === undefined) {
    delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  } else {
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = originalSiteKey;
  }
  dom.window.close();
});

test.each([
  [
    "no box, it is a failed answer",
    false,
    "Sacred Bharat Journey Planner could not complete that response. Please try again.",
    "Try again",
  ],
  [
    "a box, it asks for the check",
    true,
    "Complete the security check first.",
    "Suggest a route with AI",
  ],
])("Without a token and with %s", async (_name, box, words, buttonLabel) => {
  isBoxShown = box;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<JourneyPlannerPanel visitedTempleIds={[]} />));
  const button = [...container.querySelectorAll("button")].find(({ textContent }) =>
    ROUTE_BUTTON.test(textContent)
  );
  await act(async () => button.click());
  const status = container.querySelector('div[role="status"]');
  await until(() => status.textContent === words);
  expect(button.textContent).toBe(buttonLabel);
  expect(button.disabled).toBe(false);
  expect(container.textContent.includes("Complete the security check")).toBe(box);
  expect(globalThis.fetch).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  container.remove();
});
