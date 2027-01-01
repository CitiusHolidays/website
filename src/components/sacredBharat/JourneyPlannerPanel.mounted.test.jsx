import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { until } from "@/components/portal/portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/sacred-bharat",
});
let createRoot;
let JourneyPlannerPanel;
const requests = [];
let answer = {
  parts: [{ id: "answer", text: "Day one in Purang", type: "text" }],
  terminalState: "complete",
};

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
  globalThis.Event = dom.window.Event;
  mock.module("@/lib/sacredBharat/journeyPlannerStream", () => ({
    streamJourneyPlannerResponse: ({ onMessage, ...request }) => {
      requests.push(request);
      const message = { id: "journey-planner-test", ...answer };
      onMessage(message);
      return Promise.resolve(message);
    },
  }));
  ({ createRoot } = await import("react-dom/client"));
  ({ default: JourneyPlannerPanel } = await import("./JourneyPlannerPanel"));
});

afterAll(() => {
  mock.restore();
  dom.window.close();
});

describe("Mounted Sacred Bharat Journey Planner handoff", () => {
  test("Offers Sales contact only after a plan completes and binds the selected temple", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<JourneyPlannerPanel visitedTempleIds={["kedarnath"]} />));
    expect(container.textContent).not.toContain("Plan this route with Citius");

    const plannerButton = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Suggest a route with AI")
    );
    expect(plannerButton).toBeDefined();
    await act(async () => {
      plannerButton.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    await until(() => container.textContent.includes("Day one in Purang"));
    expect(container.querySelector('div[role="status"]').textContent).toBe(
      "Journey details prepared"
    );
    // The page promises that a passport is not sent.
    expect(container.textContent.replaceAll(/\s+/g, " ")).toContain(
      "We send it the place you pick, and the trail if you came from one, not your passport."
    );
    expect(requests).toMatchObject([{ focusTempleId: "kailash-mansarovar", visitedTempleIds: [] }]);
    const handoffButton = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Plan this route with Citius")
    );
    expect(handoffButton).toBeDefined();
    expect(container.querySelector("form")).toBeNull();
    await act(async () => handoffButton.click());
    expect(container.querySelector('input[name="destination"]')?.value).toBe(
      "Kailash Mansarovar, Tibet Autonomous Region, China"
    );

    await act(async () => root.unmount());
    container.remove();
  });

  test("A failure is announced from a place that was there before it", async () => {
    answer = {
      parts: [{ id: "error", text: "Please try again shortly.", type: "error" }],
      terminalState: "failed",
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<JourneyPlannerPanel visitedTempleIds={[]} />));
    const status = container.querySelector('div[role="status"]');
    expect(status.textContent).toBe("");
    const plannerButton = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Suggest a route with AI")
    );
    await act(async () => plannerButton.click());
    await until(() => status.textContent !== "");
    expect(status.isConnected).toBe(true);
    expect(status.textContent).toBe("Please try again shortly.");
    await act(async () => root.unmount());
    container.remove();
  });
});
