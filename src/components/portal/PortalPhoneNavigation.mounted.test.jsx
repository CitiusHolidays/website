// biome-ignore-all lint/performance/noJsxPropsBind: mounted test mocks and callbacks are intentionally local.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { ROLE_PERMISSIONS } from "@/lib/portal/constants";
import { markPortalNavigationFirstContent } from "@/lib/portal/navigationPerformance";
import { getAccessibleNavGroups } from "@/lib/portal/permissions";
import {
  PORTAL_DUE_SOON_SECTION,
  updatePortalNavPreference,
} from "@/lib/portal/portalNavPersistence";
import { queriesFrom } from "../../../test-helpers/queriesFrom";
import { aMoment, dialogIsGone, dialogIsIn, until } from "./portalTestWaits";

const DEPARTURE = {
  clientName: "Harbourline Holidays",
  code: "JC-0101",
  date: "2027-02-04",
  destination: "Singapore",
  href: "/portal/job-cards/jc1",
  id: "jc1",
  jobCardId: "jc1",
  kind: "departure",
  overdue: false,
};
const OVERDUE_INVOICE = {
  balanceAmount: 3_562_000,
  clientName: "Vindhya Electricals",
  code: "INV-0007",
  date: "2027-01-30",
  href: "/portal/finance",
  id: "inv7",
  jobCode: "JC-0088",
  kind: "invoice",
  overdue: true,
};
const answer = (over) => ({
  complete: true,
  gaps: [],
  moreExist: false,
  rows: [OVERDUE_INVOICE, DEPARTURE],
  sources: ["departures", "queries", "invoices"],
  ...over,
});

const pushed = [];
let authenticated = true;
let dueSoon = answer();
let dueSoonReads = [];
let pathname = "/portal";
let filtersActive = false;
let navShortcuts = {};
let savedViews = [];
/** A new person for each test: the rows of Due soon outlive the shell for the same one. */
let viewerKey = "";
let viewers = 0;
let wide = false;
const mediaListeners = new Set();

mock.module("@convex/_generated/api", () => ({
  api: {
    crm: {
      activity: {
        markNotificationRead: "markNotificationRead",
        notificationBellState: "notificationBellState",
      },
      navShortcuts: {
        acknowledgeActivity: "acknowledgeActivity",
        dueSoon: "dueSoon",
        list: "navShortcuts",
        workState: "workState",
      },
      paymentReview: { isOpen: "paymentReviewIsOpen" },
    },
    eventPhotoBooth: { getMyAccess: "boothAccess" },
  },
}));

const convex = {
  query: (reference, args) => {
    if (reference === "paymentReviewIsOpen") {
      return Promise.resolve(false);
    }
    dueSoonReads.push(args);
    return Promise.resolve(dueSoon);
  },
};
const useQuery = (query, args) => {
  if (args === "skip") {
    return;
  }
  if (query === "workState") {
    return { byHref: {}, viewerKey };
  }
  if (query === "boothAccess") {
    return { canManage: false, canManageAssignments: false, canParticipateWhenClosed: false };
  }
  if (query === "notificationBellState") {
    return { coverage: "complete", notifications: [], unreadCount: 4 };
  }
  return navShortcuts;
};
mock.module("convex/react", () => ({
  useConvex: () => convex,
  useConvexAuth: () => ({ isAuthenticated: authenticated }),
  useMutation: () => () => Promise.resolve(),
  usePaginatedQuery: () => ({ results: [], status: "Exhausted" }),
  useQueries: queriesFrom(useQuery),
  useQuery,
}));

mock.module("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ prefetch: () => undefined, push: (href) => pushed.push(href) }),
}));

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/portal",
});

const SHORTCUT_NAME = /⌘K|Ctrl\+K/;
const OVERDUE = /overdue/i;

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  for (const name of [
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "KeyboardEvent",
    "PointerEvent",
    "localStorage",
  ]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  const matchMedia = (query) => ({
    addEventListener: (_type, listener) => mediaListeners.add(listener),
    get matches() {
      return wide && query.includes("min-width");
    },
    media: String(query),
    removeEventListener: (_type, listener) => mediaListeners.delete(listener),
  });
  dom.window.matchMedia = matchMedia;
  globalThis.matchMedia = matchMedia;
});

afterAll(() => {
  mock.restore();
  dom.window.close();
});

let mounted = null;

beforeEach(() => {
  authenticated = true;
  dueSoon = answer();
  dueSoonReads = [];
  pathname = "/portal";
  pushed.length = 0;
  filtersActive = false;
  navShortcuts = { jobCards: [], proposals: [], queries: [], tickets: [] };
  savedViews = [];
  for (const preference of ["expandedGroups", "expandedSections", "expandedShortcuts"]) {
    updatePortalNavPreference(preference, new Set());
  }
  viewers += 1;
  viewerKey = `staff-${viewers}`;
  wide = false;
});

afterEach(async () => {
  await mounted?.close();
  mounted = null;
  document.body.replaceChildren();
});

async function mountAs(role) {
  const [{ default: PortalShell }, { usePortalChrome }] = await Promise.all([
    import("./PortalShell"),
    import("./portalChromeState"),
  ]);
  // What a workspace page registers with the shell: its palette and its saved views.
  function Page() {
    const { setCommandSearch, setSavedViewActions } = usePortalChrome();
    useEffect(() => {
      setCommandSearch({
        open: () => {
          document.body.dataset.palette = "open";
        },
      });
      setSavedViewActions({
        applySavedView: (view) => {
          document.body.dataset.applied = view.id;
        },
        filtersActive,
        saveCurrentView: async () => undefined,
        savedViews,
      });
    }, [setCommandSearch, setSavedViewActions]);
    return <input aria-label="Guest name" />;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const access = {
    allowed: true,
    name: "Nina Shah",
    permissions: ROLE_PERMISSIONS[role],
    roles: [role],
  };
  const render = () =>
    act(async () =>
      root.render(
        <PortalShell access={access}>
          <Page />
        </PortalShell>
      )
    );
  await render();
  const bar = () => container.querySelector('nav[aria-label="Main pages"]');
  const more = () => bar()?.querySelector("button");
  mounted = {
    access,
    bar,
    close: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
    container,
    more,
    openSheet: async () => {
      await act(() => {
        more().focus();
        more().click();
      });
      await until(dialogIsIn);
    },
    render,
    sheet: () => document.querySelector('[role="dialog"][aria-label="Menu"]'),
  };
  return mounted;
}

const hrefs = (root) =>
  [...root.querySelectorAll("a[href]")].map((link) => link.getAttribute("href"));

/** The page behind the sheet can be scrolled again. */
const pageScrolls = () => !document.documentElement.hasAttribute("data-base-ui-scroll-locked");

async function press(key) {
  await act(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key }));
  });
}

async function follow(link) {
  link.addEventListener("click", (event) => event.preventDefault(), { once: true });
  await act(() => {
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

describe("Phone bottom bar", () => {
  test("Shows the four main pages in quick-navigation order and marks the current one", async () => {
    pathname = "/portal/queries";
    const shell = await mountAs("Admin");
    expect(hrefs(shell.bar())).toEqual([
      "/portal",
      "/portal/queries",
      "/portal/proposals",
      "/portal/accounts/job-cards",
    ]);
    const current = shell.bar().querySelectorAll('[aria-current="page"]');
    expect([...current].map((link) => link.getAttribute("href"))).toEqual(["/portal/queries"]);
    expect(shell.more().dataset.current).toBeUndefined();
  });

  test("Marks More when the current page is only in the menu", async () => {
    pathname = "/portal/settings";
    const shell = await mountAs("Admin");
    expect(shell.bar().querySelector('a[aria-current="page"]')).toBeNull();
    expect(shell.more().dataset.current).toBe("true");
  });

  test("Leaves while the on-screen keyboard is open and returns after it", async () => {
    const listeners = new Set();
    const viewport = {
      addEventListener: (_type, listener) => listeners.add(listener),
      height: 844,
      removeEventListener: (_type, listener) => listeners.delete(listener),
      scale: 1,
      width: 390,
    };
    dom.window.visualViewport = viewport;
    const shell = await mountAs("Sales");
    const resize = (height) =>
      act(() => {
        viewport.height = height;
        for (const listener of listeners) {
          listener();
        }
      });
    // The address bar sliding in is not a keyboard, and neither is a short window with no field in use.
    await resize(760);
    expect(shell.bar()).not.toBeNull();
    await resize(480);
    expect(shell.bar()).not.toBeNull();
    await resize(844);
    shell.container.querySelector('input[aria-label="Guest name"]').focus();
    await resize(480);
    expect(shell.bar()).toBeNull();
    await resize(844);
    expect(shell.bar()).not.toBeNull();
    dom.window.visualViewport = undefined;
  });
});

describe("Phone menu sheet", () => {
  test.each(Object.keys(ROLE_PERMISSIONS))("%s reaches every page they may see", async (role) => {
    const shell = await mountAs(role);
    await shell.openSheet();
    for (const area of shell.sheet().querySelectorAll('button[aria-expanded="false"]')) {
      act(() => area.click());
    }
    const reachable = new Set(hrefs(shell.sheet()));
    const pages = getAccessibleNavGroups(shell.access).flatMap((group) =>
      group.items.map((item) => item.href)
    );
    expect(pages.filter((href) => !reachable.has(href))).toEqual([]);
    // Notifications has its own row above the pages, so it is not listed again among them.
    expect(hrefs(shell.sheet()).filter((href) => href === "/portal/activity")).toHaveLength(1);
  });

  test("Marks Notifications as the current page on its one row", async () => {
    pathname = "/portal/activity";
    const shell = await mountAs("Admin");
    await shell.openSheet();
    const current = shell.sheet().querySelectorAll('[aria-current="page"]');
    expect([...current].map((link) => link.getAttribute("href"))).toEqual(["/portal/activity"]);
  });

  test("Locks the page, closes on Escape and puts focus back on More", async () => {
    const shell = await mountAs("Admin");
    await shell.openSheet();
    expect(document.documentElement.hasAttribute("data-base-ui-scroll-locked")).toBe(true);
    await press("Escape");
    await until(() => dialogIsGone(shell.more()) && pageScrolls());
    expect(shell.sheet()).toBeNull();
    expect(document.documentElement.hasAttribute("data-base-ui-scroll-locked")).toBe(false);
    expect(document.activeElement).toBe(shell.more());
  });

  test("Choosing a page closes the sheet and moves focus to the content, not to More", async () => {
    const shell = await mountAs("Sales");
    await shell.openSheet();
    await follow(shell.sheet().querySelector('a[href="/portal/queries"]'));
    await until(() => dialogIsGone() && document.activeElement.id === "portal-main");
    expect(document.activeElement.id).toBe("portal-main");
    expect(shell.sheet()).toBeNull();
  });

  test("Going back to another page closes it", async () => {
    const shell = await mountAs("Sales");
    await shell.openSheet();
    pathname = "/portal/proposals";
    await shell.render();
    await until(() => dialogIsGone());
    expect(shell.sheet()).toBeNull();
  });

  test("The Android Back gesture closes it", async () => {
    const watchers = [];
    dom.window.CloseWatcher = class {
      constructor() {
        watchers.push(this);
      }
      destroy() {
        this.destroyed = true;
      }
    };
    const shell = await mountAs("Sales");
    expect(watchers).toEqual([]);
    await shell.openSheet();
    await act(() => {
      watchers.at(-1).onclose();
    });
    await until(() => dialogIsGone());
    expect(shell.sheet()).toBeNull();
    expect(watchers.every((watcher) => watcher.destroyed)).toBe(true);
    dom.window.CloseWatcher = undefined;
  });

  test("Closes when the window grows to the desktop layout", async () => {
    const shell = await mountAs("Admin");
    await shell.openSheet();
    await act(() => {
      wide = true;
      for (const listener of mediaListeners) {
        listener();
      }
    });
    await until(() => dialogIsGone() && pageScrolls());
    expect(shell.sheet()).toBeNull();
    expect(document.documentElement.hasAttribute("data-base-ui-scroll-locked")).toBe(false);
  });

  test("Search closes the sheet before the palette opens, with no keyboard shortcut shown", async () => {
    const shell = await mountAs("Admin");
    await shell.openSheet();
    expect(shell.sheet().textContent).not.toMatch(SHORTCUT_NAME);
    const search = [...shell.sheet().querySelectorAll("button")].find(
      (button) => button.textContent.trim() === "Search"
    );
    await act(() => {
      search.click();
    });
    await until(() => dialogIsGone() && document.body.dataset.palette);
    expect(shell.sheet()).toBeNull();
    expect(document.body.dataset.palette).toBe("open");
    delete document.body.dataset.palette;
  });

  test("Lists every pinned and saved view, and applies one", async () => {
    savedViews = Array.from({ length: 7 }, (_, index) => ({
      id: `view-${index}`,
      isFavorite: index === 0,
      name: `View ${index}`,
    }));
    const shell = await mountAs("Admin");
    await shell.openSheet();
    const labels = [...shell.sheet().querySelectorAll("button")].map((button) =>
      button.textContent.trim()
    );
    expect(labels.filter((label) => label.startsWith("View "))).toHaveLength(7);
    await act(() => {
      [...shell.sheet().querySelectorAll("button")]
        .find((button) => button.textContent.trim() === "View 6")
        .click();
    });
    await until(() => dialogIsGone() && document.body.dataset.applied);
    expect(document.body.dataset.applied).toBe("view-6");
    expect(shell.sheet()).toBeNull();
  });

  test("Shows who is signed in, unread notifications and sign out", async () => {
    const shell = await mountAs("Admin");
    await shell.openSheet();
    const text = shell.sheet().textContent;
    expect(text).toContain("Nina Shah");
    expect(text).toContain("Sign out");
    expect(text).toContain("Back to site");
    expect(
      [...shell.sheet().querySelectorAll('a[href="/portal/activity"]')].some((link) =>
        link.textContent.includes("4 unread")
      )
    ).toBe(true);
  });
});

describe("Due soon", () => {
  const section = (root) => root.querySelector('section[aria-label="Due soon"]');

  const leaveOpen = () =>
    updatePortalNavPreference("expandedSections", new Set([PORTAL_DUE_SOON_SECTION]));

  /** Due soon waits for the list of the page it opened on. */
  const mountOnList = async (role) => {
    pathname = "/portal/queries";
    const shell = await mountAs(role);
    await act(async () => markPortalNavigationFirstContent("queries", "row"));
    return shell;
  };

  test("Is read once, only while it is on screen", async () => {
    leaveOpen();
    const phone = await mountOnList("Admin");
    await aMoment();
    expect(dueSoonReads).toEqual([]);
    await phone.openSheet();
    expect(dueSoonReads).toHaveLength(1);
    expect(document.querySelectorAll('section[aria-label="Due soon"]')).toHaveLength(1);
    await press("Escape");
    await until(dialogIsGone);
    await phone.openSheet();
    expect(section(phone.sheet()).textContent).toContain("Harbourline Holidays");
    expect(dueSoonReads).toHaveLength(1);
  });

  test("Is not read while signing in, nor for a person with nothing to be shown", async () => {
    wide = true;
    authenticated = false;
    const signingIn = await mountOnList("Admin");
    await aMoment();
    expect(dueSoonReads).toEqual([]);
    await signingIn.close();
    mounted = null;

    authenticated = true;
    const hr = await mountOnList("HR");
    await aMoment();
    expect(dueSoonReads).toEqual([]);
    expect(section(hr.container)).toBeNull();
  });

  test("Shows the client, what it is, the amount and the day, with overdue in words", async () => {
    wide = true;
    leaveOpen();
    const shell = await mountOnList("Admin");
    const links = [...section(shell.container).querySelectorAll("li a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/portal/finance",
      "/portal/job-cards/jc1",
    ]);
    expect(links[0].textContent).toContain("Vindhya Electricals");
    expect(links[0].textContent).toContain("Invoice, INR 35.62 L");
    expect(links[0].textContent).toMatch(OVERDUE);
    expect(links[1].textContent).toContain("Harbourline Holidays");
    expect(links[1].textContent).toContain("Singapore");
    expect(links[1].textContent).not.toMatch(OVERDUE);
  });

  test("On a phone, gives the invoice number and the full amount", async () => {
    leaveOpen();
    const shell = await mountOnList("Admin");
    await shell.openSheet();
    expect(section(shell.sheet()).querySelector("li a").textContent).toContain(
      "Invoice INV-0007, INR 35,62,000"
    );
  });

  const WHOLE_LISTS = {
    departures: "/portal/job-cards?f_show=departing",
    invoices: "/portal/finance?f_show=unpaid",
    queries: "/portal/queries?f_show=active",
  };
  test.each([
    ["no sources", answer({ rows: [], sources: [] }), null, null],
    ["nothing due", answer({ rows: [] }), "Due soon 0", "Nothing due"],
    [
      "nothing found in an unfinished list",
      answer({ complete: false, gaps: ["scanLimit"], rows: [] }),
      "Due soon This list could not be completed.",
      "",
    ],
    [
      "rows from an unfinished list",
      answer({ complete: false, gaps: ["unreadableDate"], rows: [DEPARTURE] }),
      "Due soon 1Some work may be missing here.",
      "Harbourline Holidays",
    ],
    [
      "more than fits",
      answer({ moreExist: true }),
      "Due soon 2+something is overdue",
      "Vindhya Electricals",
    ],
  ])("With %s the closed row says what it must", async (_name, result, closed, opened) => {
    wide = true;
    dueSoon = result;
    const shell = await mountOnList("Admin");
    const shown = section(shell.container);
    if (closed === null) {
      await aMoment();
      expect(shown).toBeNull();
      return;
    }
    const toggle = shown.querySelector("button");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(shown.textContent).toBe(closed);
    await act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(shown.textContent.startsWith(closed)).toBe(true);
    expect(shown.textContent).toContain(opened);
    expect(shown.textContent.includes("Nothing due")).toBe(opened === "Nothing due");
    expect(shown.querySelector("p a")).toBeNull();
    const rest = [...shown.querySelectorAll("a")].filter((link) =>
      ["Departures", "Open queries", "Unpaid invoices"].includes(link.textContent)
    );
    expect(rest.map((link) => link.getAttribute("href"))).toEqual(
      result.moreExist ? result.sources.map((source) => WHOLE_LISTS[source]) : []
    );
  });
});

describe("Sidebar on a list page", () => {
  const button = (root, label) =>
    [...root.querySelectorAll("aside button")].find(
      (candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent) === label
    );

  test("The latest records start closed and hold no room, and stay open for who opens them", async () => {
    wide = true;
    pathname = "/portal/queries";
    navShortcuts = undefined;
    const shell = await mountAs("Admin");
    const link = shell.container.querySelector('aside a.portal-nav-link[href="/portal/queries"]');
    const page = link.parentElement.parentElement;
    expect(page.children).toHaveLength(1);
    navShortcuts = {
      jobCards: [],
      proposals: [],
      queries: [{ href: "/portal/queries?open=query&id=q9", id: "q9", label: "Q-0009 Asha" }],
      tickets: [],
    };
    await shell.render();
    expect(page.children).toHaveLength(1);
    await act(() => page.querySelector('button[aria-label^="Show latest"]').click());
    expect(page.textContent).toContain("Q-0009 Asha");
    expect(JSON.parse(localStorage.getItem("portal-nav-expanded-shortcuts"))).toEqual([
      "/portal/queries",
    ]);
    await act(() => page.querySelector('button[aria-label^="Hide latest"]').click());
    expect(page.children).toHaveLength(1);
  });

  test("Save view is there for the first view too, and only while filters are on", async () => {
    wide = true;
    savedViews = [];
    filtersActive = true;
    const filtered = await mountAs("Admin");
    expect(button(filtered.container, "Save view")).toBeDefined();
    await filtered.close();
    filtersActive = false;
    const plain = await mountAs("Admin");
    expect(button(plain.container, "Save view")).toBeUndefined();
    expect(plain.container.querySelector('section[aria-label="Saved views"]')).toBeNull();
  });

  test("Save view shows only while filters or a search are on, and the heading keeps its height", async () => {
    wide = true;
    savedViews = [{ id: "view-1", isFavorite: true, name: "My open queries" }];
    const plain = await mountAs("Admin");
    const heading = () =>
      plain.container.querySelector('section[aria-label="Pinned views"]').firstElementChild;
    const look = heading().className;
    expect(button(plain.container, "Save view")).toBeUndefined();
    await plain.close();

    filtersActive = true;
    const filtered = await mountAs("Admin");
    expect(button(filtered.container, "Save view")).toBeDefined();
    expect(
      filtered.container.querySelector('section[aria-label="Pinned views"]').firstElementChild
        .className
    ).toBe(look);
  });
});
