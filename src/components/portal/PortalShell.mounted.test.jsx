// biome-ignore-all lint/performance/noJsxPropsBind: mounted test mocks and callbacks are intentionally local.
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { updatePortalNavPreference } from "@/lib/portal/portalNavPersistence";
import { dialogIsGone, dialogIsIn, until } from "./portalTestWaits";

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
let pathname = "/portal";

mock.module("@convex/_generated/api", () => ({
  api: {
    crm: {
      activity: {
        markNotificationRead: "markNotificationRead",
        notificationBellState: "notificationBellState",
      },
      navShortcuts: {
        acknowledgeActivity: "acknowledgeActivity",
        list: "navShortcuts",
        workState: "workState",
      },
    },
    eventPhotoBooth: { getMyAccess: "boothAccess" },
  },
}));

mock.module("convex/react", () => ({
  useConvex: () => ({ query: () => new Promise(() => undefined) }),
  useConvexAuth: () => ({ isAuthenticated: true }),
  useMutation: () => (args) => {
    readCalls.push(args);
    return Promise.resolve();
  },
  usePaginatedQuery: () => ({ results: [], status: "Exhausted" }),
  useQuery: (query) => {
    if (query === "workState") {
      return { byHref: {}, viewerKey: "staff-test" };
    }
    if (query === "boothAccess") {
      return { canManage: false, canManageAssignments: false, canParticipateWhenClosed: false };
    }
    if (query === "notificationBellState") {
      return bellState;
    }
    return { recentJobCards: [], recentProposals: [], recentQueries: [], recentTickets: [] };
  },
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

beforeEach(() => {
  prefetched.length = 0;
  pushed.length = 0;
  readCalls.length = 0;
  bellState = DEFAULT_BELL_STATE;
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

async function mountShell(permissions) {
  const { default: PortalShell } = await import("./PortalShell");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = () =>
    act(async () =>
      root.render(
        <PortalShell access={{ allowed: true, permissions, roles: ["Any"] }}>
          <p>Workspace</p>
        </PortalShell>
      )
    );
  await render();
  return {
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
    expect(eleven.button("Finance").getAttribute("aria-expanded")).toBe("false");
    await eleven.close();
  });

  test("Looking into another area keeps the current page marked until the page changes", async () => {
    pathname = "/portal/finance";
    const shell = await mountShell(ELEVEN_PAGES);
    expect(shell.links()).toEqual(["/portal/finance", "/portal/expenses", "/portal/approvals"]);

    await act(async () => shell.button("Me").click());
    expect(shell.links()).toContain("/portal/travel-schedule");
    expect(shell.button("Me").getAttribute("aria-expanded")).toBe("true");
    expect(shell.button("Finance").getAttribute("aria-current")).toBe("true");
    expect(pushed).toEqual([]);

    pathname = "/portal/expenses";
    await shell.render();
    pathname = "/portal/finance";
    await shell.render();
    expect(shell.links()).toContain("/portal/finance");
    await shell.close();
  });

  test("Choosing an area by keyboard moves focus to its first page", async () => {
    const shell = await mountShell(ELEVEN_PAGES);
    shell.button("Finance").focus();
    // A click the browser makes from Enter or Space carries detail 0.
    await act(async () => shell.button("Finance").click());
    expect(document.activeElement.getAttribute("href")).toBe("/portal/finance");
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
    const reached = [...shell.sidebar().querySelectorAll("nav a")].map((link) =>
      link.getAttribute("href")
    );
    const flyouts = [...shell.sidebar().querySelectorAll("button[data-area]")];
    expect(flyouts.every((trigger) => trigger.tabIndex === 0)).toBe(true);
    for (const trigger of flyouts) {
      trigger.focus();
      // biome-ignore lint/performance/noAwaitInLoops: one flyout is open at a time.
      await act(() => {
        trigger.click();
      });
      await until(dialogIsIn);
      const flyout = document.querySelector('[role="dialog"]');
      expect(flyout.contains(document.activeElement)).toBe(true);
      reached.push(...[...flyout.querySelectorAll("a")].map((link) => link.getAttribute("href")));
      await act(() => {
        document.activeElement.dispatchEvent(
          new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })
        );
      });
      await until(() => dialogIsGone(trigger));
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(document.activeElement).toBe(trigger);
    }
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
        "/portal/team",
        "/portal/travel-schedule",
      ])
    );
    await shell.close();
  });
});

describe("PortalShell menu and notification contracts", () => {
  test("Prefetches performance routes when a navigation area shows intent", async () => {
    const shell = await mountShell(ELEVEN_PAGES);
    await act(async () =>
      shell.button("Finance").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
    );
    expect(prefetched).toContain("/portal/finance");
    await shell.close();
  });

  test("Opening and closing performs zero reads; item activation reads once and deep-links once", async () => {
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
