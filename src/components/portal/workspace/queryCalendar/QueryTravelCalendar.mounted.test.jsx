import { afterAll, beforeAll, describe, expect, mock, setSystemTime, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act, Suspense, useSyncExternalStore } from "react";
import { until } from "@/components/portal/portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/queries",
});
const noop = () => undefined;
const mutation = async () => undefined;
const LIST = { loadMore: noop, results: [], status: "LoadingFirstPage" };
const READINESS = {
  tables: { jobCards: true, proposals: true, queries: true, travellers: true },
};
const NO_TRIP = /\bno trips?\b|\b0 trips\b/i;
const WEEKDAY_COMMA = /(?<=^\w+), /;
const NOTHING_UNDATED = { count: 0, moreExist: false };
const MORE = "Not every trip is shown. Narrow the filters.";

/** What the backend answers. A month without an answer is still loading. */
const server = { asked: [], month: undefined, signedIn: true, undated: undefined };
const serverListeners = new Set();
const subscribeToServer = (listener) => {
  serverListeners.add(listener);
  return () => serverListeners.delete(listener);
};
const readMonth = () => server.month;

function useMockQuery(reference, args) {
  const month = useSyncExternalStore(subscribeToServer, readMonth);
  if (args === "skip") {
    return;
  }
  const name = getFunctionName(reference);
  server.asked.push(name);
  switch (name) {
    case "crm/listSearch:getReadiness":
      return READINESS;
    case "crm/queries:travelCalendar":
      return month?.(args);
    case "crm/queries:travelCalendarUndated":
      return server.undated;
    default:
      return;
  }
}

const trip = (id, clientName, firstDay, lastDay = firstDay, fields = {}) => ({
  clientName,
  contractingStatus: "Pending",
  destination: "Bali",
  firstDay,
  id,
  lastDay,
  leadStage: "Proposal",
  paxCount: 40,
  queryCode: `Q-${id}`,
  queryType: "MICE",
  salesOwnerName: "Asha",
  salesStatus: "Pending",
  ...fields,
});

/** Answers like the server: trips that touch the asked days and match the search. */
const holds =
  (trips, { moreExist = false, unreadable = 0 } = {}) =>
  ({ from, search = "", to }) => ({
    moreExist,
    rows: trips.filter(
      (row) => row.firstDay <= to && row.lastDay >= from && row.clientName.includes(search)
    ),
    unreadable,
  });

const PAST = trip("past", "Aster", "2026-12-02", "2026-12-04");
const NEXT = trip("next", "Birch", "2026-12-15", "2026-12-18");
const LATER = trip("later", "Cedar", "2026-12-21");
const JANUARY = trip("january", "Dahlia", "2027-01-12", "2027-01-14");
const TRIPS = [PAST, NEXT, LATER, JANUARY];

const addressListeners = new Set();
const subscribeToAddress = (listener) => {
  addressListeners.add(listener);
  return () => addressListeners.delete(listener);
};
const readAddress = () => window.location.search;

beforeAll(() => {
  setSystemTime(new Date(2026, 11, 10, 12));
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of [
    "window",
    "document",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "KeyboardEvent",
    "MouseEvent",
    "HTMLInputElement",
    "InputEvent",
    "MutationObserver",
  ]) {
    globalThis[key] = key === "window" ? dom.window : dom.window[key];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  window.matchMedia = () => ({
    addEventListener: noop,
    addListener: noop,
    matches: false,
    removeEventListener: noop,
    removeListener: noop,
  });
  // Next renders again when the address changes; so does this page.
  const replaceState = window.history.replaceState.bind(window.history);
  window.history.replaceState = (...args) => {
    replaceState(...args);
    for (const listener of addressListeners) {
      listener();
    }
  };
  mock.module("next/navigation", () => ({
    usePathname: () => window.location.pathname,
    useRouter: () => ({ prefetch: noop, push: noop, replace: noop }),
    useSearchParams: () => new URLSearchParams(window.location.search),
  }));
  mock.module("convex/react", () => ({
    useAction: () => mutation,
    useConvex: () => undefined,
    useConvexAuth: () => ({ isAuthenticated: server.signedIn, isLoading: !server.signedIn }),
    useMutation: () => mutation,
    usePaginatedQuery: () => LIST,
    useQuery: useMockQuery,
  }));
});

afterAll(() => {
  setSystemTime();
  mock.restore();
  dom.window.close();
});

/** The month's answer arrives, or is still on its way. */
const answer = (month) =>
  act(() => {
    server.month = month;
    for (const listener of serverListeners) {
      listener();
    }
  });

/** Mounts Sales Queries on its calendar, with the page's own filters, over the mocked backend. */
async function mountCalendar({
  month,
  search = "",
  signedIn = true,
  undated = NOTHING_UNDATED,
} = {}) {
  Object.assign(server, { asked: [], month, signedIn, undated });
  const address = (extra) => `/portal/queries?tab=calendar${extra ? `&${extra}` : ""}`;
  window.history.replaceState(null, "", address(search));
  const { createRoot } = await import("react-dom/client");
  const { PortalAccessProvider } = await import("@/components/portal/PortalAccessContext");
  const { PortalConfirmProvider } = await import("@/components/portal/PortalConfirmDialog");
  const { PortalFilterActionsProvider } = await import("@/components/portal/PortalFilterActions");
  const { PortalToastProvider } = await import("@/components/portal/PortalToast");
  const { usePortalWorkspaceState } = await import("@/components/portal/usePortalWorkspaceState");
  const { renderPortalRoute } = await import("@/components/portal/workspace/portalRouteLifecycle");
  const { preloadPortalView } = await import("@/components/portal/workspace/portalLazyViews");
  const { PORTAL_PERMISSIONS } = await import("@/lib/portal/constants");
  await preloadPortalView("QueriesView");
  await import("./QueryTravelCalendar");
  const access = {
    allowed: true,
    permissions: Object.values(PORTAL_PERMISSIONS),
    roles: ["Admin"],
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  function Page() {
    const params = new URLSearchParams(useSyncExternalStore(subscribeToAddress, readAddress));
    const model = usePortalWorkspaceState("queries", params);
    return (
      <PortalFilterActionsProvider clearAllFilters={model.chrome.header.clearAllFilters}>
        <Suspense fallback="Loading route">{renderPortalRoute(model.route)}</Suspense>
      </PortalFilterActionsProvider>
    );
  }
  await act(async () =>
    root.render(
      <PortalAccessProvider access={access}>
        <PortalToastProvider>
          <PortalConfirmProvider>
            <Page />
          </PortalConfirmProvider>
        </PortalToastProvider>
      </PortalAccessProvider>
    )
  );
  await until(() => container.querySelector('[aria-label="Travel calendar"] [role="grid"]'));
  const calendar = container.querySelector('[aria-label="Travel calendar"]');
  const panel = calendar.querySelector('aside[aria-label="Trip details"]');
  const grid = calendar.querySelector('[role="grid"]');
  /** Does it, then waits for the calendar to answer. */
  const answered = async (run) => {
    const before = calendar.innerHTML;
    await act(async () => run());
    await until(() => calendar.innerHTML !== before);
  };
  const click = (button) => answered(() => button.click());
  const dayButton = (day) => grid.querySelector(`[data-day="${day}"]`);
  const buttonStarting = (scope, label) =>
    [...scope.querySelectorAll("button")].find((button) =>
      (button.getAttribute("aria-label") ?? button.textContent).startsWith(label)
    );
  return {
    announced: () => calendar.querySelector('[role="status"]').textContent,
    calendar,
    /** Browsers differ on the comma after the weekday. */
    dayLabel: (day) => dayButton(day).getAttribute("aria-label").replace(WEEKDAY_COMMA, " "),
    /** The page's filters and month, as a link or a filter control would set them. */
    goTo: (extra) => answered(() => window.history.replaceState(null, "", address(extra))),
    grid,
    notes: () =>
      [...calendar.querySelectorAll("ul:not([aria-label]) > li > span")].map(
        (note) => note.textContent
      ),
    openDay: (day) => click(dayButton(day)),
    panel,
    panelButton: (label) => buttonStarting(panel, label),
    press: (key) =>
      answered(() =>
        document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key }))
      ),
    select: (client) => click(buttonStarting(grid, client)),
    selected: () =>
      [...grid.querySelectorAll('[aria-pressed="true"]')].map((bar) => bar.textContent),
    step: (label) => click(buttonStarting(calendar, label)),
    text: () => calendar.textContent,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

const askedForTrips = () => server.asked.some((name) => name.includes("travelCalendar"));

describe("Travel calendar states", () => {
  test("signing in reads as loading, never as no trips, and asks for nothing", async () => {
    const page = await mountCalendar({ month: holds([]), signedIn: false });
    expect(askedForTrips()).toBe(false);
    expect(page.announced()).toBe("December 2026. Loading trips.");
    expect(page.panel.textContent).toBe("Loading trips");
    expect(page.dayLabel("2026-12-10")).toBe("Thursday 10 December 2026");
    expect(page.text()).not.toMatch(NO_TRIP);
    await page.unmount();
  });

  for (const search of ["", "q=Cedar"]) {
    test(`a month still loading${search && " with a search"} says so and claims nothing`, async () => {
      const page = await mountCalendar({ search, undated: undefined });
      expect(askedForTrips()).toBe(true);
      expect(page.announced()).toBe("December 2026. Loading trips.");
      expect(page.panel.textContent).toBe("Loading trips");
      expect(page.grid.getAttribute("aria-busy")).toBe("true");
      expect(page.notes()).toEqual([]);
      expect(page.dayLabel("2026-12-10")).toBe("Thursday 10 December 2026");
      expect(page.text()).not.toMatch(NO_TRIP);
      await page.unmount();
    });
  }

  test("a month without trips says so, and does not blame filters", async () => {
    const page = await mountCalendar({ month: holds([JANUARY]) });
    expect(page.announced()).toBe("December 2026. 0 trips.");
    expect(page.notes()).toEqual(["No trips in December 2026."]);
    expect(page.panel.textContent).toBe("There is no trip to show for December 2026.");
    expect(page.grid.getAttribute("aria-busy")).toBeNull();
    await page.unmount();
  });

  test("a month emptied by a search says the filters did it", async () => {
    const page = await mountCalendar({ month: holds(TRIPS), search: "q=Nobody" });
    expect(page.announced()).toBe("December 2026. 0 trips.");
    expect(page.notes()).toEqual(["No trips in December 2026 match these filters."]);
    await page.goTo("");
    expect(page.announced()).toBe("December 2026. 3 trips.");
    expect(page.notes()).toEqual([]);
    await page.unmount();
  });

  test("a cut-off month says trips are missing, in every count", async () => {
    const page = await mountCalendar({ month: holds([PAST, NEXT], { moreExist: true }) });
    expect(page.announced()).toBe("December 2026. 2 trips shown.");
    expect(page.notes()).toEqual([MORE]);
    expect(page.dayLabel("2026-12-25")).toBe("Friday 25 December 2026, 0 trips shown");
    await page.openDay("2026-12-16");
    expect(page.panel.querySelector("h3 + p").textContent).toBe("1 trip shown");
    await page.unmount();
  });

  test("a cut-off month never says that no trip starts later", async () => {
    const page = await mountCalendar({ month: holds([PAST], { moreExist: true }) });
    expect(page.panel.textContent).toBe(
      "None of the trips shown starts later in December 2026. Select one to see its details."
    );
    await page.unmount();
  });

  test("a cut-off month with nothing to show never says there are no trips", async () => {
    const page = await mountCalendar({ month: holds([], { moreExist: true }) });
    expect(page.announced()).toBe("December 2026. 0 trips shown.");
    expect(page.notes()).toEqual([MORE]);
    expect(page.panel.textContent).toBe(
      "No trip is shown for December 2026, but some may be missing."
    );
    await page.unmount();
  });

  for (const [unreadable, note] of [
    [1, "1 query has a date that cannot be read."],
    [3, "3 queries have a date that cannot be read."],
  ]) {
    test(`${unreadable} unreadable: "${note}"`, async () => {
      const page = await mountCalendar({ month: holds(TRIPS, { unreadable }) });
      expect(page.notes()).toEqual([note]);
      await page.unmount();
    });
  }

  for (const [undated, note] of [
    [{ count: 1, moreExist: false }, "1 query has no travel date."],
    [{ count: 5, moreExist: false }, "5 queries have no travel date."],
    [{ count: 400, moreExist: true }, "At least 400 queries have no travel date."],
  ]) {
    test(`${undated.count} without a travel date: "${note}"`, async () => {
      const page = await mountCalendar({ month: holds(TRIPS), undated });
      expect(page.notes()).toEqual([note]);
      await page.unmount();
    });
  }
});

describe("Travel calendar details panel", () => {
  test("starts on the next upcoming trip, says so, and marks no bar as selected", async () => {
    const page = await mountCalendar({ month: holds(TRIPS) });
    expect(page.panel.querySelector("h3").textContent).toBe("Next upcoming trip");
    expect(page.panel.textContent).toContain("Birch");
    expect(page.selected()).toEqual([]);
    expect(page.panelButton("Back to calendar")).toBeUndefined();
    await page.unmount();
  });

  test("a lost query is not called an upcoming trip", async () => {
    const page = await mountCalendar({
      month: holds(TRIPS),
      search: "f_salesStatus=Order+Lost",
    });
    expect(page.panel.querySelector("h3").textContent).toBe("Next by travel date");
    await page.unmount();
  });

  test("a month whose trips have all started asks for a selection", async () => {
    const page = await mountCalendar({ month: holds([PAST]) });
    expect(page.panel.textContent).toBe(
      "No trip starts later in December 2026. Select one to see its details."
    );
    await page.unmount();
  });

  test("shows the selected trip with its own details", async () => {
    const page = await mountCalendar({ month: holds(TRIPS) });
    await page.select("Aster");
    expect(page.panel.querySelector("h3").textContent).toBe("Trip details");
    expect(page.panel.textContent).toContain("Aster");
    expect(page.panel.textContent).not.toContain("Birch");
    expect(page.panel.querySelector("a").textContent).toBe("Open query Q-past");
    expect(page.selected()).toHaveLength(1);
    expect(page.selected()[0]).toContain("Aster");
    await page.unmount();
  });

  test("another month drops the selected trip, and coming back does not select it again", async () => {
    const page = await mountCalendar({ month: holds(TRIPS) });
    await page.select("Aster");
    await page.step("Next month");
    expect(page.panel.querySelector("h3").textContent).toBe("Next upcoming trip");
    expect(page.panel.textContent).toContain("Dahlia");
    expect(page.panel.textContent).not.toContain("Aster");
    expect(page.panelButton("Back to calendar")).toBeUndefined();
    await page.step("Previous month");
    expect(page.panel.querySelector("h3").textContent).toBe("Next upcoming trip");
    expect(page.panel.textContent).toContain("Birch");
    expect(page.selected()).toEqual([]);
    await page.unmount();
  });

  test("a search drops the selected trip, and clearing it does not select it again", async () => {
    const page = await mountCalendar({ month: holds(TRIPS) });
    await page.select("Aster");
    await page.goTo("q=Cedar");
    expect(page.panel.querySelector("h3").textContent).toBe("Next upcoming trip");
    expect(page.panel.textContent).toContain("Cedar");
    expect(page.panel.textContent).not.toContain("Aster");
    expect(page.panelButton("Back to calendar")).toBeUndefined();
    await page.goTo("");
    expect(page.selected()).toEqual([]);
    expect(page.panel.textContent).toContain("Birch");
    await page.unmount();
  });

  test("a selected trip stays selected while a search still holds it", async () => {
    const page = await mountCalendar({ month: holds(TRIPS) });
    await page.select("Aster");
    await page.goTo("q=Aster");
    expect(page.panel.querySelector("h3").textContent).toBe("Trip details");
    expect(page.selected()).toHaveLength(1);
    await page.unmount();
  });

  test("a trip kept across months offers no way back to a day that is off screen", async () => {
    const across = trip("across", "Elm", "2026-12-20", "2027-01-03");
    const page = await mountCalendar({ month: holds([across]) });
    await page.openDay("2026-12-20");
    await act(async () => page.panelButton("Elm").click());
    await until(() => page.panelButton("All trips on"));
    expect(page.panelButton("All trips on")).toBeDefined();
    await page.step("Next month");
    expect(page.panel.querySelector("h3").textContent).toBe("Trip details");
    expect(page.panelButton("All trips on")).toBeUndefined();
    await page.unmount();
  });
});

describe("Travel calendar month changes", () => {
  test("announces the new month as it loads and once it is there", async () => {
    const page = await mountCalendar({ month: holds(TRIPS) });
    const region = page.calendar.querySelector('[role="status"]');
    expect(region.getAttribute("aria-atomic")).toBe("true");
    expect(page.announced()).toBe("December 2026. 3 trips.");
    await answer(undefined);
    await page.step("Next month");
    expect(page.announced()).toBe("January 2027. Loading trips.");
    expect(page.text()).not.toMatch(NO_TRIP);
    await answer(holds(TRIPS));
    expect(page.announced()).toBe("January 2027. 1 trip.");
    // A replaced region would not be read out.
    expect(page.calendar.querySelector('[role="status"]')).toBe(region);
    await page.unmount();
  });

  test("Page Down moves the keyboard to the same day of the next month", async () => {
    const page = await mountCalendar({ month: holds(TRIPS) });
    await act(async () => page.grid.querySelector('[data-day="2026-12-10"]').focus());
    await page.press("PageDown");
    await until(() => document.activeElement.dataset.day === "2027-01-10");
    expect(page.announced()).toStartWith("January 2027.");
    expect(document.activeElement.dataset.day).toBe("2027-01-10");
    await page.unmount();
  });

  test("the month buttons leave the keyboard where it is", async () => {
    const page = await mountCalendar({ month: holds(TRIPS) });
    const next = page.calendar.querySelector('[aria-label^="Next month"]');
    await act(async () => next.focus());
    await page.step("Next month");
    expect(document.activeElement).toBe(next);
    await page.unmount();
  });
});
