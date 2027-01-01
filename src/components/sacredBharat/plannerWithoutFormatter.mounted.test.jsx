import { afterAll, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { until } from "@/components/portal/portalTestWaits";

const dom = new JSDOM("<!doctype html><main></main>", {
  url: "https://citiusholidays.com/sacred-bharat/planner",
});
const printed = spyOn(console, "error").mockImplementation(() => undefined);
let JourneyPlannerPanel;
let root;
let say;
let finish;

beforeAll(async () => {
  Object.assign(globalThis, {
    document: dom.window.document,
    Event: dom.window.Event,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    Node: dom.window.Node,
    window: dom.window,
  });
  mock.module("@/components/ai-elements/message", () => {
    throw new Error("Failed to load chunk");
  });
  mock.module("@/lib/sacredBharat/journeyPlannerStream", () => ({
    streamJourneyPlannerResponse: ({ onMessage }) => {
      const messageOf = (text, terminalState) => ({
        id: "plan",
        parts: [{ id: "answer", text, type: "text" }],
        terminalState,
      });
      say = (text) => onMessage(messageOf(text));
      return new Promise((resolve) => {
        finish = (text) => {
          onMessage(messageOf(text, "complete"));
          resolve(messageOf(text, "complete"));
        };
      });
    },
  }));
  const { createRoot } = await import("react-dom/client");
  ({ default: JourneyPlannerPanel } = await import("./JourneyPlannerPanel"));
  root = createRoot(document.querySelector("main"));
});
afterAll(async () => {
  await act(() => root.unmount());
  mock.restore();
  dom.window.close();
});

test("Without its formatter the plan is plain text, also while it is being written", async () => {
  const page = document.querySelector("main");
  await act(() => root.render(<JourneyPlannerPanel visitedTempleIds={[]} />));
  const ask = [...page.querySelectorAll("button")].find(({ textContent }) =>
    textContent.includes("Suggest a route with AI")
  );
  await act(() => ask.click());
  await act(() => say("## Best season\n\n**May** to"));
  await until(() => page.textContent.includes("Best season"));
  const plan = () =>
    [...page.querySelectorAll("p")].find(({ textContent }) =>
      textContent.startsWith("Best season")
    );
  expect(plan()?.textContent).toBe("Best season\n\nMay to");
  expect(page.textContent).not.toContain("Formatting your route details");

  await act(() => finish("## Best season\n\n**May** to June\n- Day one: <b>arrive</b>"));
  expect(plan().textContent).toBe("Best season\n\nMay to June\n• Day one: arrive");
  expect(plan().className).toContain("whitespace-pre-wrap");
  expect(plan().children).toHaveLength(0);
  expect(printed.mock.calls[0][0]).toBe("Did not load: the formatting of the plan.");
});
