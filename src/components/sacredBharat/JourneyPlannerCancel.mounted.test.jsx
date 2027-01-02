import { afterAll, beforeAll, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/sacred-bharat",
});
const NOTHING_VISITED = [];
const signals = [];
const originalFetch = globalThis.fetch;
let createRoot;
let JourneyPlannerPanel;

beforeAll(async () => {
  Object.assign(globalThis, {
    document: dom.window.document,
    Event: dom.window.Event,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    Node: dom.window.Node,
    window: dom.window,
  });
  // A plan that stays on its way until somebody stops it, as a browser's own request does.
  globalThis.fetch = (_address, { signal }) => {
    signals.push(signal);
    return new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    });
  };
  ({ createRoot } = await import("react-dom/client"));
  ({ default: JourneyPlannerPanel } = await import("./JourneyPlannerPanel"));
});
afterAll(() => {
  globalThis.fetch = originalFetch;
  dom.window.close();
});

test("Cancel stops a plan that is on its way and gives the button back", async () => {
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  const button = (words) =>
    [...page.querySelectorAll("button")].find((each) => each.textContent.endsWith(words));
  await act(async () => root.render(<JourneyPlannerPanel visitedTempleIds={NOTHING_VISITED} />));
  await act(async () => button("with AI").click());
  expect(button("with AI")).toBeUndefined();
  expect(signals.map(({ aborted }) => aborted)).toEqual([false]);
  await act(async () => button("Cancel").click());
  expect(signals.map(({ aborted }) => aborted)).toEqual([true]);
  expect(button("Cancel")).toBeUndefined();
  expect(page.textContent).toContain("Journey planning cancelled.");
  expect(button("Try again").disabled).toBe(false);
  await act(async () => button("Try again").click());
  expect(signals.map(({ aborted }) => aborted)).toEqual([true, false]);
  expect(button("Cancel")).toBeDefined();
  await act(async () => root.unmount());
});
