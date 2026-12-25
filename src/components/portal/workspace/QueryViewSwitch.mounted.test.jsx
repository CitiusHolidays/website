import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import { act, useEffect, useState } from "react";
import { queryViewHrefs } from "@/lib/portal/queryViews";

const START = "https://citius.test";
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: `${START}/portal/queries`,
});
const VIEWS = ["list", "board", "calendar"];
const hrefs = queryViewHrefs({
  dateRange: { from: "2026-12-01", to: "" },
  jobCardFilter: "",
  listFilters: { queryType: "MICE" },
  search: "Kerala",
});
let QueryViewSwitch;
/** Pages the router was asked for. */
let visits = [];

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of [
    "window",
    "document",
    "location",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "PointerEvent",
    "KeyboardEvent",
    "MutationObserver",
  ]) {
    globalThis[key] = key === "window" ? dom.window : dom.window[key];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  // Base UI and next/link look for the document when they load.
  ({ QueryViewSwitch } = await import("./QueryViewSwitch"));
});

beforeEach(() => {
  visits = [];
});

afterAll(() => dom.window.close());

/**
 * The portal as Next.js runs it: the router alone changes the page. Rewriting the address reaches the
 * page that is open, which can follow it, and never opens another one.
 */
function Portal() {
  const [page, setPage] = useState(window.location.pathname);
  const [search, setSearch] = useState(window.location.search);
  useEffect(() => {
    const { pushState } = window.history;
    window.history.pushState = (...entry) => {
      pushState.apply(window.history, entry);
      setSearch(window.location.search);
    };
    return () => {
      window.history.pushState = pushState;
    };
  }, []);
  const router = {
    push: (href) => {
      visits.push(href);
      window.history.pushState(null, "", href);
      setPage(window.location.pathname);
    },
  };
  const listPage = new URLSearchParams(search).get("tab") === "calendar" ? "calendar" : "list";
  const shown = page === "/portal/pipeline" ? "board" : listPage;
  return (
    <RouterContext.Provider value={router}>
      <main data-shown={shown}>
        <QueryViewSwitch current={shown} hrefs={hrefs} showBoard />
      </main>
    </RouterContext.Provider>
  );
}

async function open(view) {
  window.history.replaceState(null, "", hrefs[view]);
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<Portal />));
  const click = (target, init) =>
    act(async () => {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      await new Promise((resolve) => setTimeout(resolve, 0));
      return event;
    });
  return {
    address: () => `${window.location.pathname}${window.location.search}`,
    click,
    /** The desktop row of three links. */
    link: (name) => container.querySelector(`nav a[aria-label="${name}"]`),
    /** The phone's View menu, opened. */
    menuItem: async (name) => {
      await click(container.querySelector('button[aria-label^="View:"]'));
      return [...document.querySelectorAll('[role="menuitem"], [role="menu"] a')].find(
        (item) => item.textContent === name
      );
    },
    shown: () => container.querySelector("main").dataset.shown,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

const LABEL = { board: "Board", calendar: "Calendar", list: "List" };
const PAIRS = VIEWS.flatMap((from) => VIEWS.map((to) => [from, to]));
const onePage = (from, to) => from !== "board" && to !== "board";

for (const [place, find] of [
  ["the row of links", async (portal, name) => portal.link(name)],
  ["the phone's View menu", (portal, name) => portal.menuItem(name)],
]) {
  test.each(PAIRS)(`From %s, ${place} opens the %s`, async (from, to) => {
    const portal = await open(from);
    expect(portal.shown()).toBe(from);
    await portal.click(await find(portal, LABEL[to]));
    expect(portal.shown()).toBe(to);
    // Search and filters come along.
    expect(portal.address()).toBe(hrefs[to]);
    // List and calendar are one page, so nothing is asked of the server between them.
    expect(visits).toEqual(onePage(from, to) ? [] : [hrefs[to]]);
    await portal.unmount();
  });
}

test.each(PAIRS)("From %s, a new tab for %s leaves this page as it is", async (from, to) => {
  const portal = await open(from);
  window.addEventListener("click", (event) => event.preventDefault(), { once: true });
  const link = portal.link(LABEL[to]);
  await portal.click(link, { ctrlKey: true });
  expect(link.getAttribute("href")).toBe(hrefs[to]);
  expect([portal.shown(), portal.address(), visits]).toEqual([from, hrefs[from], []]);
  await portal.unmount();
});
