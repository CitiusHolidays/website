import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { fakeConvex } from "./dashboard/homeReads.fixture";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal",
});
const convex = fakeConvex();
let auth = { isAuthenticated: true, isLoading: false };
mock.module("convex/react", () => ({
  useConvex: () => convex.client,
  useConvexAuth: () => auth,
  usePaginatedQuery: () => ({ results: [], status: "Exhausted" }),
  useQuery: () => undefined,
}));

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

async function mount(draw) {
  const { createRoot } = await import("react-dom/client");
  const node = document.createElement("div");
  const root = createRoot(node);
  const render = () => act(async () => root.render(draw()));
  await render();
  return { node, render, unmount: () => act(async () => root.unmount()) };
}

test("a page whose sign-in has ended says so, and a page that is still signing in does not", async () => {
  const { PortalSignInLost } = await import("./PortalSignInLost");
  auth = { isAuthenticated: false, isLoading: true };
  const view = await mount(() => <PortalSignInLost />);
  expect(view.node.textContent).toBe("");
  auth = { isAuthenticated: true, isLoading: false };
  await view.render();
  expect(view.node.textContent).toBe("");
  auth = { isAuthenticated: false, isLoading: false };
  await view.render();
  expect(view.node.querySelector("[role=alert]")?.textContent).toContain("no longer signed in");
  expect(view.node.querySelector("button")?.textContent).toBe("Reload page");
  await view.unmount();
});

test("the home asks nothing once the sign-in has ended, and keeps what it showed", async () => {
  const { useHomeData } = await import("./dashboard/useHomeData");
  let signedIn = true;
  let data;
  function Home() {
    data = useHomeData({
      blocks: new Set(["changes", "decisions", "departures", "trend", "workload"]),
      dateRange: { from: null, to: null },
      personaId: "director",
      signedIn,
      today: "2026-12-31",
    });
    return null;
  }
  convex.answer("getHomeDecisions", { complete: true, rows: [], total: 0 });
  const view = await mount(() => <Home />);
  expect(convex.watched()).toEqual([
    "getHomeDecisions",
    "getHomeDepartures",
    "getHomeTrend",
    "getPortalDashboardActivity",
    "getPortalDashboardCapacity",
  ]);
  signedIn = false;
  await view.render();
  expect(convex.watched()).toEqual([]);
  expect(data.decisions.data).toEqual({ complete: true, rows: [], total: 0 });
  signedIn = true;
  await view.render();
  expect(convex.watched()).toHaveLength(5);
  await view.unmount();
});
