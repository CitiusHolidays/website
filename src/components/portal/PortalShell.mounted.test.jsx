// biome-ignore-all lint/performance/noJsxPropsBind: mounted test mocks and callbacks are intentionally local.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { PORTAL_PERMISSIONS as P, ROLE_PERMISSIONS } from "@/lib/portal/constants";
import { guardPageLeave } from "@/lib/portal/pageLeave";
import { getAccessibleNavGroups, getPermissionsForRoles } from "@/lib/portal/permissions";
import { getPortalNavAreas, usesPlainSidebar } from "@/lib/portal/portalNavAreas";
import { updatePortalNavPreference } from "@/lib/portal/portalNavPersistence";
import { queriesFrom } from "../../../test-helpers/queriesFrom";
import { aMoment, dialogIsGone, dialogIsIn, until } from "./portalTestWaits";

const pushed = [];
const prefetched = [];
const readCalls = [];
const DEFAULT_BELL_STATE = {
  coverage: "complete",
  notifications: [
    {
      body: "Review the linked proposal",
      entityId: "proposal-1",
      entityType: "proposal",
      id: "notification-1",
      readAt: null,
      title: "Proposal ready",
    },
  ],
  unreadCount: 1,
};
let bellState = DEFAULT_BELL_STATE;
let failing = false;
let pathname = "/portal";
let boothAccess;
let stopGuarding;
const NO_BOOTH = { canManage: false, canManageAssignments: false, canParticipateWhenClosed: false };
/** What the menu's links push to. Without it a link in a test does nothing. */
const linkRouter = { prefetch: async () => undefined, push: (href) => pushed.push(href) };

mock.module("@convex/_generated/api", () => ({
  api: {
    crm: {
      activity: {
        markAllNotificationsRead: "markAllNotificationsRead",
        markNotificationRead: "markNotificationRead",
        notificationBellState: "notificationBellState",
      },
      navShortcuts: {
        acknowledgeActivity: "acknowledgeActivity",
        list: "navShortcuts",
        workState: "workState",
      },
      paymentReview: { isOpen: "paymentReviewIsOpen" },
    },
    eventPhotoBooth: { getMyAccess: "boothAccess" },
  },
}));

const useQuery = (query) => {
  if (query === "workState") {
    return { byHref: {}, viewerKey: "staff-test" };
  }
  if (query === "boothAccess") {
    return boothAccess;
  }
  if (query === "paymentReviewIsOpen") {
    return false;
  }
  if (failing) {
    throw new Error("Function execution timed out");
  }
  if (query === "notificationBellState") {
    return bellState;
  }
  return { recentJobCards: [], recentProposals: [], recentQueries: [], recentTickets: [] };
};
mock.module("convex/react", () => ({
  useConvex: () => ({ query: () => new Promise(() => undefined) }),
  useConvexAuth: () => ({ isAuthenticated: true }),
  useMutation: () => (args) => {
    readCalls.push(args);
    return Promise.resolve();
  },
  usePaginatedQuery: () => ({ results: [], status: "Exhausted" }),
  useQueries: queriesFrom(useQuery),
  useQuery,
}));

mock.module("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({
    prefetch: (href) => prefetched.push(href),
    push: (href) => pushed.push(href),
  }),
}));

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal",
});

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.Event = dom.window.Event;
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.KeyboardEvent = dom.window.KeyboardEvent;
  globalThis.PointerEvent = dom.window.PointerEvent;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.localStorage = dom.window.localStorage;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  const noop = () => undefined;
  const matchMedia = (query) => ({
    addEventListener: noop,
    addListener: noop,
    dispatchEvent: () => false,
    matches: false,
    media: String(query),
    onchange: null,
    removeEventListener: noop,
    removeListener: noop,
  });
  dom.window.matchMedia = matchMedia;
  globalThis.matchMedia = matchMedia;
});

afterAll(() => {
  mock.restore();
  dom.window.close();
});

// Also after a failed test, whose guard would hold every later click.
afterEach(() => {
  stopGuarding?.();
  stopGuarding = undefined;
});

beforeEach(() => {
  prefetched.length = 0;
  pushed.length = 0;
  readCalls.length = 0;
  bellState = DEFAULT_BELL_STATE;
  failing = false;
  boothAccess = NO_BOOTH;
  pathname = "/portal";
  updatePortalNavPreference("collapsedPanels", new Set());
});

// Four pages come with every login; each list below adds to them.
const TEN_PAGES = [
  P.VIEW_DASHBOARD,
  P.REQUEST_LEAVE,
  P.VIEW_EXPENSES,
  P.VIEW_FINANCE,
  P.VIEW_TEAM,
  P.VIEW_APPROVALS,
  P.VIEW_PROPOSALS,
];
const ELEVEN_PAGES = [...TEN_PAGES, P.MANAGE_JOB_CARDS];

/** A mouse press, which also tells the workspace that the pointer was used last. */
const press = (element, init) =>
  act(() => {
    element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    element.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, ...init })
    );
  });

/** A key press, and the click that the browser makes from Enter. */
const pressKey = (element, key) =>
  act(() => {
    element.focus();
    element.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key }));
    if (key === "Enter") {
      element.click();
    }
  });

const flyout = () => document.querySelector('[role="dialog"]');
const hrefsIn = (root) => [...root.querySelectorAll("a")].map((link) => link.getAttribute("href"));

async function mountShell(permissions, roles = ["Any"]) {
  const { default: PortalShell } = await import("./PortalShell");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = () =>
    act(async () =>
      root.render(
        <RouterContext value={linkRouter}>
          <PortalShell access={{ allowed: true, permissions, roles }}>
            <p>Workspace</p>
          </PortalShell>
        </RouterContext>
      )
    );
  await render();
  return {
    /** An area of the rail, whatever element it is. */
    area: (name) =>
      [...container.querySelectorAll('nav[aria-label="Workspace areas"] li')].find((entry) =>
        entry.textContent.startsWith(name)
      )?.firstElementChild,
    button: (name) =>
      [...container.querySelectorAll("aside button")].find(
        (button) => (button.getAttribute("aria-label") ?? button.textContent.trim()) === name
      ),
    close: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
    form: () => container.querySelector(".portal-shell").dataset.sidebar,
    links: () =>
      [...container.querySelectorAll('aside nav[aria-label$="pages"] a')].map((link) =>
        link.getAttribute("href")
      ),
    render,
    sidebar: () => container.querySelector("aside"),
  };
}

describe("Desktop sidebar", () => {
  test("Ten visible pages get one plain sidebar and eleven get the rail", async () => {
    const ten = await mountShell(TEN_PAGES);
    expect(ten.form()).toBe("plain");
    expect(ten.links()).toHaveLength(10);
    await ten.close();

    const eleven = await mountShell(ELEVEN_PAGES);
    expect(eleven.form()).toBe("panel");
    expect(eleven.area("Finance")).toBeDefined();
    await eleven.close();
  });

  test("An area's pages show from the click on, and the list then follows the page", async () => {
    pathname = "/portal/finance";
    const shell = await mountShell(ELEVEN_PAGES);
    expect(shell.links()).toEqual(["/portal/finance", "/portal/expenses", "/portal/approvals"]);

    await press(shell.area("Me"));
    expect(pushed).toEqual(["/portal/activity"]);
    expect(shell.links()).toContain("/portal/travel-schedule");
    expect(shell.area("Me").className).toContain(" bg-brand-dark/5");
    expect(shell.area("Me").getAttribute("aria-current")).toBeNull();
    expect(shell.area("Finance").getAttribute("aria-current")).toBe("page");

    pathname = "/portal/activity";
    await shell.render();
    expect(shell.area("Me").getAttribute("aria-current")).toBe("page");
    pathname = "/portal/finance";
    await shell.render();
    expect(shell.links()).toContain("/portal/finance");
    await shell.close();
  });

  test("From another page of its area, an area opens its first page", async () => {
    pathname = "/portal/expenses";
    const shell = await mountShell(ELEVEN_PAGES);
    expect(shell.area("Finance").getAttribute("aria-current")).toBe("true");
    await press(shell.area("Finance"));
    expect(pushed).toEqual(["/portal/finance"]);
    await shell.close();
  });

  test.each([false, true])(
    "A click for a new tab changes nothing here (list hidden: %p)",
    async (hidden) => {
      updatePortalNavPreference("collapsedPanels", new Set(hidden ? ["panel"] : []));
      const shell = await mountShell(ELEVEN_PAGES);
      const before = shell.links();
      const area = shell.area("Finance");
      expect(area.tagName).toBe("A");
      expect(area.getAttribute("role")).toBeNull();
      expect(area.getAttribute("href")).toBe("/portal/finance");
      // The browser opens the tab, which this page cannot do.
      const stay = (event) => event.preventDefault();
      window.addEventListener("click", stay);
      await press(area, { metaKey: true });
      await press(area, { ctrlKey: true });
      window.removeEventListener("click", stay);
      expect(pushed).toEqual([]);
      expect(shell.links()).toEqual(before);
      expect(flyout()).toBeNull();
      await shell.close();
    }
  );

  test.each([false, true])(
    "Unsaved work is asked about first, and keeping it changes nothing (list hidden: %p)",
    async (hidden) => {
      updatePortalNavPreference("collapsedPanels", new Set(hidden ? ["panel"] : []));
      const shell = await mountShell(ELEVEN_PAGES);
      const before = shell.links();
      const asked = [];
      stopGuarding = guardPageLeave({
        ask: (move) => asked.push(move),
        check: () => "ask",
        discard: () => undefined,
      });
      await press(shell.area("Finance"));
      expect(asked).toHaveLength(1);
      expect(pushed).toEqual([]);
      expect(shell.links()).toEqual(before);
      expect(flyout()).toBeNull();

      await act(async () => asked[0]());
      expect(pushed).toEqual(["/portal/finance"]);
      expect(hrefsIn(hidden ? flyout() : shell.sidebar())).toContain("/portal/expenses");
      await shell.close();
    }
  );

  test("Opening an area by keyboard opens its page and leaves the focus alone", async () => {
    const shell = await mountShell(ELEVEN_PAGES);
    await pressKey(shell.area("Finance"), "Enter");
    expect(pushed).toEqual(["/portal/finance"]);
    expect(shell.links()).toContain("/portal/expenses");
    expect(document.activeElement).toBe(shell.area("Finance"));
    await shell.close();
  });

  test("A collapsed panel is remembered and keeps its switch focused", async () => {
    const first = await mountShell(ELEVEN_PAGES);
    first.button("Hide page list").focus();
    await act(async () => first.button("Hide page list").click());
    expect(first.form()).toBe("rail");
    expect(first.links()).toEqual([]);
    expect(document.activeElement).toBe(first.button("Show page list"));
    expect(dom.window.localStorage.getItem("portal-nav-panel-collapsed")).toBe('["panel"]');
    await first.close();

    const second = await mountShell(ELEVEN_PAGES);
    expect(second.form()).toBe("rail");
    await act(async () => second.button("Show page list").click());
    expect(second.form()).toBe("panel");
    await second.close();
  });

  test("With the panel collapsed, every page is reachable by keyboard", async () => {
    updatePortalNavPreference("collapsedPanels", new Set(["panel"]));
    const shell = await mountShell(ELEVEN_PAGES);
    const reached = hrefsIn(shell.sidebar());
    const showPages = [...shell.sidebar().querySelectorAll('button[aria-label$=" pages"]')];
    expect(showPages.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Show Job Cards pages",
      "Show Finance pages",
      "Show Me pages",
      "Show Admin pages",
    ]);
    for (const button of showPages) {
      expect(button.tabIndex).toBe(0);
      // biome-ignore lint/performance/noAwaitInLoops: one flyout is open at a time.
      await pressKey(button, "Enter");
      await until(dialogIsIn);
      expect(flyout().contains(document.activeElement)).toBe(true);
      reached.push(...hrefsIn(flyout()));
      await pressKey(document.activeElement, "Escape");
      await until(() => dialogIsGone(button));
      expect(flyout()).toBeNull();
      expect(document.activeElement).toBe(button);
    }
    expect(pushed).toEqual([]);
    expect(new Set(reached)).toEqual(
      new Set([
        "/portal",
        "/portal/accounts/job-cards",
        "/portal/activity",
        "/portal/approvals",
        "/portal/expenses",
        "/portal/finance",
        "/portal/office-check-in",
        "/portal/post-tour-feedback",
        "/portal/proposals",
        "/portal/recovery",
        "/portal/team",
        "/portal/travel-schedule",
      ])
    );
    await shell.close();
  });

  test("With the panel collapsed, a click shows the area's pages and leaves focus to the new page", async () => {
    updatePortalNavPreference("collapsedPanels", new Set(["panel"]));
    const shell = await mountShell(ELEVEN_PAGES);
    const main = document.getElementById("portal-main");
    await press(shell.area("Finance"));
    await aMoment();
    expect(hrefsIn(flyout())).toEqual(["/portal/finance", "/portal/expenses", "/portal/approvals"]);
    expect(flyout().contains(document.activeElement)).toBe(false);

    // The new page's heading takes the focus when it is ready. The pages stay on show.
    pathname = "/portal/finance";
    await shell.render();
    await act(async () => main.focus());
    await aMoment();
    expect(flyout()).not.toBeNull();
    await press(shell.area("Finance"));
    await aMoment();
    expect(flyout()).not.toBeNull();

    await pressKey(main, "Escape");
    await until(dialogIsGone);
    expect(flyout()).toBeNull();
    expect(document.activeElement).toBe(main);

    await press(shell.area("Me"));
    await until(() => flyout());
    await press(main);
    await until(dialogIsGone);
    expect(flyout()).toBeNull();

    await press(shell.area("Me"));
    await until(() => flyout());
    await press(flyout().querySelector('a[href="/portal/travel-schedule"]'));
    await until(dialogIsGone);
    expect(flyout()).toBeNull();
    expect(pushed.at(-1)).toBe("/portal/travel-schedule");
    await shell.close();
  });

  test("With the panel collapsed, Enter on an area opens its page and no flyout", async () => {
    updatePortalNavPreference("collapsedPanels", new Set(["panel"]));
    const shell = await mountShell(ELEVEN_PAGES);
    await pressKey(shell.area("Finance"), "Enter");
    await aMoment();
    expect(pushed).toEqual(["/portal/finance"]);
    expect(flyout()).toBeNull();
    await shell.close();
  });
});

const EVERYTHING = "a person who sees everything";
const PEOPLE = [EVERYTHING, ...Object.keys(ROLE_PERMISSIONS)];

/** Clicks every area as this person and gives what each opened beside what it lists first. */
async function openEveryArea(shell, areas, hidden) {
  const opened = [];
  for (const { items, label } of areas) {
    pathname = "/portal/elsewhere";
    // biome-ignore lint/performance/noAwaitInLoops: one page is open at a time.
    await shell.render();
    pushed.length = 0;
    await press(shell.area(label));
    opened.push([label, ...pushed]);
    if (!hidden) {
      expect(shell.links()).toEqual(items.map((item) => item.href));
      pathname = items[0].href;
      await shell.render();
      expect(shell.links()).toEqual(items.map((item) => item.href));
    }
  }
  return opened;
}

describe("Every area opens the first page it lists", () => {
  test.each(PEOPLE.flatMap((person) => [false, true].map((hidden) => [person, hidden])))(
    "For %s (list hidden: %p)",
    async (person, hidden) => {
      const roles = person === EVERYTHING ? ["Admin"] : [person];
      const permissions =
        person === EVERYTHING ? Object.values(P) : getPermissionsForRoles([person]);
      boothAccess = { ...NO_BOOTH, canManage: person === EVERYTHING };
      updatePortalNavPreference("collapsedPanels", new Set(hidden ? ["panel"] : []));
      const groups = getAccessibleNavGroups({ allowed: true, permissions, roles }, boothAccess);
      const areas = getPortalNavAreas(groups);
      const shell = await mountShell(permissions, roles);
      if (usesPlainSidebar(groups)) {
        expect(shell.form()).toBe("plain");
        const pages = areas.flatMap((area) => area.items.map((item) => item.href));
        expect(shell.links()).toEqual(pages);
        for (const href of pages) {
          // biome-ignore lint/performance/noAwaitInLoops: one page is open at a time.
          await press(shell.sidebar().querySelector(`nav a[href="${href}"]`));
        }
        expect(pushed).toEqual(pages);
      } else {
        expect(shell.form()).toBe(hidden ? "rail" : "panel");
        expect(await openEveryArea(shell, areas, hidden)).toEqual(
          areas.map((area) => [area.label, area.items[0].href])
        );
      }
      await shell.close();
    }
  );
});

describe("PortalShell menu and notification contracts", () => {
  test("Prefetches performance routes when a navigation area shows intent", async () => {
    const shell = await mountShell(ELEVEN_PAGES);
    await act(async () =>
      shell.area("Finance").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
    );
    expect(new Set(prefetched)).toEqual(
      new Set(["/portal/finance", "/portal/expenses", "/portal/approvals"])
    );
    await shell.close();
  });

  test("Opening and closing performs zero reads; item activation reads once and deep-links once", async () => {
    const { default: PortalShell } = await import("./PortalShell");
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () =>
      root.render(
        <PortalShell access={{ allowed: true, permissions: ["view:proposals"], roles: ["Sales"] }}>
          <p>Workspace</p>
        </PortalShell>
      )
    );

    const trigger = container.querySelector('button[aria-label="Open notifications"]');
    await act(async () => trigger.click());
    expect(readCalls).toEqual([]);
    expect(document.body.textContent).toContain("Proposal ready");

    await act(async () =>
      document.querySelector('button[aria-label="Close notifications"]').click()
    );
    expect(readCalls).toEqual([]);

    await act(async () => trigger.click());
    const notification = [...document.querySelectorAll("button")].find((button) =>
      button.textContent.includes("Proposal ready")
    );
    await act(async () => notification.click());
    expect(readCalls).toEqual([{ notificationId: "notification-1" }]);
    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toContain("/portal/proposals");
    expect(pushed[0]).toContain("open=proposal");
    expect(pushed[0]).toContain("id=proposal-1");

    await act(async () => root.unmount());
    container.remove();
  });

  test("The bell says how many unread updates it shows when the list is truncated", async () => {
    const { default: PortalShell } = await import("./PortalShell");
    const renderBell = async () => {
      const container = document.createElement("div");
      document.body.append(container);
      const root = createRoot(container);
      await act(async () =>
        root.render(
          <PortalShell access={{ allowed: true, permissions: [], roles: ["Sales"] }}>
            <p>Workspace</p>
          </PortalShell>
        )
      );
      await act(async () =>
        container.querySelector('button[aria-label="Open notifications"]').click()
      );
      const header = document.querySelector('[aria-label="notifications"] .font-heading')
        ?.parentElement?.textContent;
      await act(async () => root.unmount());
      container.remove();
      return header;
    };

    expect(await renderBell()).toBe("Notifications");

    bellState = {
      coverage: "complete",
      notifications: Array.from({ length: 8 }, (_, index) => ({
        body: `Body ${index}`,
        entityId: `query-${index}`,
        entityType: "query",
        id: `notification-${index}`,
        readAt: null,
        title: `Update ${index}`,
      })),
      unreadCount: 23,
    };
    expect(await renderBell()).toBe("Notifications8 of 23 unread");

    bellState = { ...bellState, coverage: "partial", hasMoreUnread: true, unreadCount: 40 };
    expect(await renderBell()).toBe("Notifications8 of 40+ unread");
    expect(readCalls).toEqual([]);
  });

  test("When the shell's own reads fail, the page stays and the bell says it could not load", async () => {
    failing = true;
    const view = await mountShell(TEN_PAGES);
    expect(document.body.textContent).toContain("Workspace");
    const bell = [...document.querySelectorAll("button")].find((button) =>
      button.getAttribute("aria-label")?.startsWith("Open notifications")
    );
    await press(bell);
    await until(() => document.querySelector('[role="alert"]'));
    expect(document.querySelector('[role="alert"]').textContent).toBe(
      "Notifications could not be loaded"
    );
    await view.close();
  });

  test("The bell offers Clear all while older updates are unread, even if the newest are read", async () => {
    const { default: PortalShell } = await import("./PortalShell");
    bellState = {
      ...DEFAULT_BELL_STATE,
      notifications: DEFAULT_BELL_STATE.notifications.map((item) => ({ ...item, readAt: 1 })),
      unreadCount: 12,
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () =>
      root.render(
        <PortalShell access={{ allowed: true, permissions: [], roles: ["Sales"] }}>
          <p>Workspace</p>
        </PortalShell>
      )
    );
    await act(async () =>
      container.querySelector('button[aria-label="Open notifications"]').click()
    );
    const clearAll = [...document.querySelectorAll('[aria-label="notifications"] button')].find(
      (button) => button.textContent === "Clear all"
    );
    await act(async () => clearAll.click());
    expect(readCalls).toEqual([{}]);
    await act(async () => root.unmount());
    container.remove();
  });

  test("Notifications close on Escape and restore bell focus without marking anything read", async () => {
    const { default: PortalShell } = await import("./PortalShell");
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () =>
      root.render(
        <PortalShell access={{ allowed: true, permissions: [], roles: ["Sales"] }}>
          <p>Workspace</p>
        </PortalShell>
      )
    );

    const trigger = container.querySelector('button[aria-label="Open notifications"]');
    await act(async () => trigger.click());
    const popup = document.querySelector('[aria-label="notifications"]');
    expect(popup).not.toBeNull();
    expect(popup.className).toContain("portal-shell-surface");
    expect(popup.className).toContain("w-[min(23rem,calc(100vw-1rem))]");

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(document.querySelector('[aria-label="notifications"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(readCalls).toEqual([]);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Account menu preserves copy and restores trigger focus after Escape", async () => {
    const { default: PortalShell } = await import("./PortalShell");
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () =>
      root.render(
        <PortalShell
          access={{
            allowed: true,
            email: "nina@example.com",
            name: "Nina Shah",
            permissions: [],
            roles: ["Sales"],
          }}
        >
          <p>Workspace</p>
        </PortalShell>
      )
    );

    const trigger = container.querySelector('button[aria-label="Open account menu for Nina Shah"]');
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      trigger.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const menu = document.querySelector('[role="menu"][aria-label="Account"]');
    expect(menu).not.toBeNull();
    expect(
      [...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent.trim())
    ).toEqual(["Back to site", "Sign out"]);

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);

    await act(async () => root.unmount());
    container.remove();
  });
});
