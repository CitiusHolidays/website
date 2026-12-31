import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act, Suspense } from "react";
import { until } from "@/components/portal/portalTestWaits";
import { isRuntimeFunction } from "@/lib/runtimeValues";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/queries",
});
const noop = () => undefined;
const mutation = async () => undefined;
/** The line beside a title that says how much of its list is loaded. */
const AMOUNT = /\d (?:records?|loaded|of )/;
const NO_MATCHES = "No matches. Adjust or clear filters.";
const LOADING = { loadMore: noop, results: [], status: "LoadingFirstPage" };
const EMPTY = { loadMore: noop, results: [], status: "Exhausted" };
const READINESS = {
  tables: { jobCards: true, proposals: true, queries: true, travellers: true },
};

/** What the backend answers: every list is loading, or holds the rows a test gives it. */
const server = { asked: [], loading: false, queries: {}, rows: {}, signedIn: true };

function useMockPaginatedQuery(reference, args) {
  if (args === "skip" || server.loading) {
    return LOADING;
  }
  const name = getFunctionName(reference);
  server.asked.push({ args, name });
  const results = server.rows[name];
  return results ? { ...EMPTY, results } : EMPTY;
}

function useMockQuery(reference, args) {
  if (args === "skip") {
    return;
  }
  const name = getFunctionName(reference);
  server.asked.push({ args, name });
  if (isRuntimeFunction(server.queries[name])) {
    return server.queries[name](args);
  }
  return name === "crm/listSearch:getReadiness" ? READINESS : server.queries[name];
}

/** Each page's own list: its address and what it says when it is really empty. */
const LISTS = [
  ["queries", "", "No active queries yet."],
  ["contracting", "", "No active contracting queries yet."],
  ["proposals", "", "No proposals yet."],
  ["accounts-job-cards", "", "No confirmed orders waiting for Job Card creation."],
  ["job-cards", "", "No Job Cards yet."],
  ["travellers", "", "No travellers yet."],
  ["passport", "", "No travellers on record."],
  ["visa", "", "No visa records yet."],
  ["hotels", "tab=hotels", "No hotel records yet."],
  ["hotels", "tab=rooming", "No rooming assignments yet."],
  ["tour-managers", "", "No Tour Managers yet."],
  ["tickets", "", "No tickets yet."],
  ["seat-allocation", "", "No stored seat allocations yet."],
  ["flights", "", "No flight itinerary imported yet."],
  ["flights", "tab=pnrs", "No PNRs yet."],
  ["finance", "", "No invoices yet."],
  ["expenses", "", "No expenses yet."],
  ["approvals", "", "No approvals waiting for you."],
  ["employees-on-leave", "", "No leave records yet."],
  ["team", "", "No active staff records."],
  ["settings", "", "No staff records yet."],
];

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of [
    "window",
    "document",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "HTMLInputElement",
    "InputEvent",
    "KeyboardEvent",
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
    usePaginatedQuery: useMockPaginatedQuery,
    useQuery: useMockQuery,
  }));
});

afterAll(() => {
  mock.restore();
  dom.window.close();
});

/** Mounts the real page header and route content over the mocked backend. */
async function mountPage(
  view,
  search = "",
  { loading = false, permissions, queries, rows, signedIn = true } = {}
) {
  server.asked = [];
  server.loading = loading;
  server.queries = queries ?? {};
  server.rows = rows ?? {};
  server.signedIn = signedIn;
  window.history.replaceState(null, "", `/portal/${view}${search ? `?${search}` : ""}`);
  const { createRoot } = await import("react-dom/client");
  const { PortalAccessProvider } = await import("@/components/portal/PortalAccessContext");
  const { PortalConfirmProvider } = await import("@/components/portal/PortalConfirmDialog");
  const { PortalFilterActionsProvider } = await import("@/components/portal/PortalFilterActions");
  const { PortalToastProvider } = await import("@/components/portal/PortalToast");
  const { usePortalWorkspaceState } = await import("@/components/portal/usePortalWorkspaceState");
  const { PortalWorkspaceHeader } = await import(
    "@/components/portal/workspace/PortalWorkspaceHeader"
  );
  const { renderPortalRoute } = await import("@/components/portal/workspace/portalRouteLifecycle");
  const { preloadPortalView } = await import("@/components/portal/workspace/portalLazyViews");
  const { getPortalRouteDefinition } = await import("@/lib/portal/portalRouteManifest");
  const { PORTAL_PERMISSIONS } = await import("@/lib/portal/constants");
  // The route's own fallback is a skeleton too, so the view's code must be there before mounting.
  await preloadPortalView(getPortalRouteDefinition(view).component);
  const access = {
    allowed: true,
    permissions: permissions ?? Object.values(PORTAL_PERMISSIONS),
    roles: ["Admin"],
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  function Page() {
    const model = usePortalWorkspaceState(view, new URLSearchParams(window.location.search));
    const { header } = model.chrome;
    return (
      <PortalFilterActionsProvider clearAllFilters={header.clearAllFilters}>
        <header data-open-window={header.modal ?? ""}>
          <PortalWorkspaceHeader workspace={header} />
        </header>
        <main>
          <Suspense fallback="Loading route">{renderPortalRoute(model.route)}</Suspense>
        </main>
        <button
          aria-label="Open the tour manager dialog"
          onClick={() => model.record.openModal("tourManager")}
          type="button"
        />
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
  const main = container.querySelector("main");
  await until(() => main.textContent !== "Loading route" && main.childElementCount > 0);
  return {
    clearButtons: () =>
      [...main.querySelectorAll("button")].filter(
        (button) => button.textContent === "Clear filters"
      ),
    container,
    header: () => container.querySelector("header").textContent,
    main,
    openTab: (label) =>
      act(async () =>
        [...main.querySelectorAll('[role="tab"]')]
          .find((tab) => tab.textContent.startsWith(label))
          .click()
      ),
    openTourManagerDialog: () =>
      act(async () =>
        container.querySelector('[aria-label="Open the tour manager dialog"]').click()
      ),
    text: () => main.textContent,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

const withParam = (search, param) => [search, param].filter(Boolean).join("&");

describe("Staff list states", () => {
  for (const [view, search, emptyMessage] of LISTS) {
    const name = withParam(view, search);

    for (const filter of ["", "q=Cedar"]) {
      test(`${withParam(name, filter)} shows loading, not an empty message, before its first page`, async () => {
        const page = await mountPage(view, withParam(search, filter), { loading: true });
        expect(page.text()).not.toContain(emptyMessage);
        expect(page.text()).not.toContain(NO_MATCHES);
        expect(page.main.querySelector('[aria-label="Loading records"]')).not.toBeNull();
        expect(page.header()).not.toMatch(AMOUNT);
        await page.unmount();
      });
    }

    test(`${name} shows loading while the browser is still signing in`, async () => {
      const page = await mountPage(view, search, { signedIn: false });
      expect(page.text()).not.toContain(emptyMessage);
      expect(page.header()).not.toMatch(AMOUNT);
      await page.unmount();
    });

    test(`${name} says nothing matches a search and clears back to its own message`, async () => {
      const page = await mountPage(view, withParam(search, "q=Cedar"));
      expect(page.text()).toContain(NO_MATCHES);
      expect(page.text()).not.toContain(emptyMessage);
      await act(async () => page.clearButtons()[0].click());
      if (view === "finance") {
        // Clearing goes back to what is owed, the table that was open before the search.
        await page.openTab("Invoices");
      }
      expect(page.text()).toContain(emptyMessage);
      expect(page.text()).not.toContain(NO_MATCHES);
      expect(page.clearButtons()).toHaveLength(0);
      await page.unmount();
    });
  }

  for (const filter of ["from=2026-10-01&to=2026-10-31", "jc=job-1"]) {
    test(`tickets with ${filter} says nothing matches and offers to clear`, async () => {
      const page = await mountPage("tickets", filter);
      expect(page.text()).toContain(NO_MATCHES);
      expect(page.clearButtons()).toHaveLength(1);
      await page.unmount();
    });
  }

  test("Rows hidden by a filter in the browser count as filtered, not as missing", async () => {
    const page = await mountPage("tickets", "q=Cedar", {
      rows: { "crm/ticketing:listTickets": [{ id: "ticket-1", ticketNumber: "T-1" }] },
    });
    expect(page.text()).toContain(NO_MATCHES);
    expect(page.header()).toContain("0 records");
    await page.unmount();
  });

  test("A deep-linked record the page hides does not make a loading list look empty", async () => {
    const page = await mountPage("queries", "open=query&id=query-1", {
      loading: true,
      queries: { "crm/queries:getDetail": { id: "query-1", salesStatus: "Order Lost" } },
    });
    expect(page.text()).not.toContain("No active queries yet.");
    expect(page.main.querySelector('[aria-label="Loading records"]')).not.toBeNull();
    await page.unmount();
  });

  test("A list this viewer may not load says it is empty instead of loading for ever", async () => {
    const { PORTAL_PERMISSIONS: P } = await import("@/lib/portal/constants");
    const page = await mountPage("passport", "", { permissions: [P.VIEW_VISA] });
    expect(page.text()).toContain("No travellers on record.");
    await page.unmount();
  });
});

describe("Tables beside a filtered list", () => {
  const cases = [
    ["tour-managers", "q=Cedar", "No travellers to call yet.", 1],
    // The rooming filters do not reach the hotel list.
    ["hotels", "tab=hotels&f_roomType=Twin", "No hotel records yet.", 0],
    // The dashboard preview follows dates only.
    ["ticketing", "q=Cedar", "No tickets yet.", 0],
  ];
  const teamButton = (page) =>
    [...page.main.querySelectorAll("button")].find((button) =>
      button.textContent.startsWith("Contracting team")
    );
  const queries = {
    "crm/finance:getFinanceOverview": { aggregateCoverage: { complete: true }, summary: {} },
    "crm/staff:listAccountsForJobCards": [],
    "crm/ticketing:dashboard": { preview: [] },
  };
  for (const [view, search, ownMessage, filteredLists] of cases) {
    test(`${view}: "${ownMessage}" stays when the filter does not affect that table`, async () => {
      const page = await mountPage(view, search, { queries });
      expect(page.text()).toContain(ownMessage);
      expect(page.clearButtons()).toHaveLength(filteredLists);
      expect(page.text().split(NO_MATCHES)).toHaveLength(filteredLists + 1);
      await page.unmount();
    });
  }

  test("Finance: what is owed keeps its own message when a search hides every invoice", async () => {
    const page = await mountPage("finance", "q=Cedar", { queries });
    expect(page.clearButtons()).toHaveLength(1);
    await page.openTab("Outstanding payments");
    expect(page.text()).toContain("No outstanding balances.");
    expect(page.text()).not.toContain(NO_MATCHES);
    expect(page.clearButtons()).toHaveLength(0);
    await page.unmount();
  });

  test("Job Card creators keep their own message when a filter hides every order", async () => {
    const page = await mountPage("accounts-job-cards", "q=Cedar", { queries });
    expect(page.clearButtons()).toHaveLength(1);
    const creators = [...page.main.querySelectorAll('[role="tab"]')].find((tab) =>
      tab.textContent.startsWith("Job Card creators")
    );
    await act(async () => creators.click());
    expect(page.text()).toContain("No Accounts staff found.");
    expect(page.text()).not.toContain(NO_MATCHES);
    await page.unmount();
  });

  test("The contracting team keeps its own message when a filter hides every query", async () => {
    const page = await mountPage("contracting", "q=Cedar", { queries });
    expect(page.clearButtons()).toHaveLength(1);
    await act(async () => teamButton(page).click());
    const team = document.querySelector('[role="dialog"][aria-label="Contracting team"]');
    expect(team.textContent).toBe("No contracting staff in the directory yet.");
    await page.unmount();
  });

  test("Side tables load on their own and answer to the dates they do follow", async () => {
    const loading = await mountPage("contracting", "", { loading: true });
    expect(teamButton(loading)).toBeUndefined();
    await loading.unmount();

    const dated = await mountPage("flights", "from=2026-10-01&to=2026-10-31");
    expect(dated.clearButtons()).toHaveLength(1);
    expect(dated.text()).not.toContain("No flight itinerary imported yet.");
    await dated.unmount();
  });
});

describe("Tour Managers calling board", () => {
  const BOARD = "crm/callingBoard:forTourManagers";
  const NO_GUESTS = "No travellers to call yet.";
  const COVERS = "These figures cover the travellers of the Tour Managers listed below.";
  const assignment = (id, fields) => ({
    callingStatus: "Pending",
    createdAt: "2026-10-05T00:00:00.000Z",
    id,
    name: `Manager ${id}`,
    status: "Assigned",
    ...fields,
  });
  const managers = [
    assignment("tm-1", { jobCardId: "job-1", jobCode: "JC-1" }),
    assignment("tm-2", { jobCardId: "job-2", jobCode: "JC-2" }),
    assignment("tm-free", { jobCardId: null, status: "Available" }),
  ];
  const rows = { "crm/ops:listTourManagers": managers };
  const guests = (count, total, complete = true) => ({
    complete,
    rows: Array.from({ length: count }, (_, index) => ({
      callingStatus: "Pending",
      fullName: `Guest ${index + 1}`,
      id: `guest-${index + 1}`,
      jobCardId: "job-1",
      jobCode: "JC-1",
    })),
    totals: { docsPending: 41, onboarded: 7, total },
  });
  /** A figure's label, then its value. */
  const figure = (page, label) =>
    [...page.main.querySelectorAll("dt")].find((node) => node.textContent === label).parentElement
      .textContent;
  const boardArgs = () => server.asked.filter((call) => call.name === BOARD).at(-1)?.args;
  const buttonNamed = (page, label) =>
    [...page.main.querySelectorAll("button")].find((button) => button.textContent === label);

  test("shows the travellers and whole-group figures of the listed Tour Managers", async () => {
    const page = await mountPage("tour-managers", "", {
      queries: { [BOARD]: guests(2, 130) },
      rows,
    });
    expect(boardArgs()).toEqual({ assignmentIds: ["tm-1", "tm-2"], rowLimit: 100 });
    expect(page.text()).toContain("Guest 2");
    expect(figure(page, "Total Pax")).toBe("Total Pax130");
    expect(figure(page, "Onboarded")).toBe("Onboarded7");
    expect(figure(page, "Docs Pending")).toBe("Docs Pending41");
    expect(page.text()).toContain(COVERS);
    expect(page.text()).not.toContain("Counting stops");
    await page.unmount();
  });

  test("asks only for the Tour Managers a filter leaves on screen", async () => {
    const page = await mountPage("tour-managers", "q=JC-2", {
      queries: { [BOARD]: guests(1, 1) },
      rows,
    });
    expect(boardArgs().assignmentIds).toEqual(["tm-2"]);
    await page.unmount();
  });

  test("a board still loading reads as loading: no zero, no empty message", async () => {
    const page = await mountPage("tour-managers", "", { rows });
    expect(page.text()).toContain("Manager tm-1");
    expect(page.text()).not.toContain(NO_GUESTS);
    expect(page.main.querySelector('[aria-label="Loading records"]')).not.toBeNull();
    for (const label of ["Total Pax", "Onboarded", "Docs Pending"]) {
      expect(figure(page, label)).toBe(`${label}—`);
    }
    await page.unmount();
  });

  for (const [state, options] of [
    ["the Tour Managers are loading", { loading: true }],
    ["the browser is still signing in", { rows, signedIn: false }],
  ]) {
    test(`says nothing about travellers while ${state}`, async () => {
      const page = await mountPage("tour-managers", "", options);
      expect(boardArgs()).toBeUndefined();
      expect(page.text()).not.toContain(NO_GUESTS);
      expect(figure(page, "Total Pax")).toBe("Total Pax—");
      await page.unmount();
    });
  }

  test("Tour Managers without a Job Card have no travellers, and nothing is asked", async () => {
    const page = await mountPage("tour-managers", "", {
      rows: { "crm/ops:listTourManagers": [managers[2]] },
    });
    expect(boardArgs()).toBeUndefined();
    expect(page.text()).toContain(NO_GUESTS);
    expect(figure(page, "Total Pax")).toBe("Total Pax0");
    await page.unmount();
  });

  test("at the limit the figures read as at least, and the page asks for one Job Card", async () => {
    const page = await mountPage("tour-managers", "", {
      queries: { [BOARD]: guests(100, 2000, false) },
      rows,
    });
    expect(figure(page, "Total Pax")).toBe("Total Pax2,000+");
    expect(figure(page, "Onboarded")).toBe("Onboarded7+");
    expect(figure(page, "Docs Pending")).toBe("Docs Pending41+");
    expect(page.text()).toContain(
      "Counting stops at 2,000 travellers. Choose one Job Card to see its own figures."
    );
    await page.unmount();
  });

  test("more than 200 assigned Tour Managers are cut, and the figures say so", async () => {
    const many = Array.from({ length: 201 }, (_, index) =>
      assignment(`tm-${index}`, { jobCardId: `job-${index}` })
    );
    const page = await mountPage("tour-managers", "", {
      queries: { [BOARD]: guests(1, 300) },
      rows: { "crm/ops:listTourManagers": many },
    });
    expect(boardArgs().assignmentIds).toHaveLength(200);
    expect(figure(page, "Total Pax")).toBe("Total Pax300+");
    expect(page.text()).toContain("Only the first 200 Tour Managers with a Job Card are counted.");
    await page.unmount();
  });

  test("showing more travellers keeps the ones on screen while the next rows load", async () => {
    let wide;
    const page = await mountPage("tour-managers", "", {
      queries: { [BOARD]: ({ rowLimit }) => (rowLimit === 100 ? guests(100, 130) : wide) },
      rows,
    });
    const nextPage = () =>
      act(async () => page.main.querySelector('[aria-label="Next page"]').click());
    await nextPage();
    await nextPage();
    await nextPage();
    await nextPage();
    expect(boardArgs().rowLimit).toBe(200);
    expect(page.text()).toContain("Guest 100");
    expect(figure(page, "Total Pax")).toBe("Total Pax130");
    expect(buttonNamed(page, "Loading more…").getAttribute("aria-disabled")).toBe("true");
    await page.unmount();

    wide = guests(130, 130);
    const all = await mountPage("tour-managers", "", { queries: { [BOARD]: wide }, rows });
    expect(all.text()).toContain("1–25 of 130");
    expect(buttonNamed(all, "Load more records")).toBeUndefined();
    await all.unmount();
  });

  test("another page that loads the Tour Managers list still does not subscribe", async () => {
    const page = await mountPage("job-cards", "", {
      queries: { [BOARD]: guests(1, 1) },
      rows,
    });
    await page.openTourManagerDialog();
    expect(server.asked.some((call) => call.name === "crm/ops:listTourManagers")).toBe(true);
    expect(boardArgs()).toBeUndefined();
    await page.unmount();
  });

  for (const view of new Set(LISTS.map(([listView]) => listView))) {
    const subscribes = view === "tour-managers";
    test(`${view} ${subscribes ? "subscribes" : "does not subscribe"} to the calling board`, async () => {
      const page = await mountPage(view, "", { queries: { [BOARD]: guests(1, 1) }, rows });
      expect(boardArgs() !== undefined).toBe(subscribes);
      await page.unmount();
    });
  }
});

describe("Page header", () => {
  test("Filter option counts use the current page's own search fields", async () => {
    const page = await mountPage("proposals", "q=Nisha", {
      rows: {
        "crm/proposals:listPage": [
          { clientName: "Acme", id: "p-1", preparedBy: "Nisha", proposalCode: "P-1" },
        ],
      },
    });
    expect(page.header()).toContain("1 record");
    await act(async () => page.container.querySelector("header [data-filters-trigger]").click());
    expect(document.querySelector('[role="dialog"][aria-label="Filters"]').textContent).toContain(
      "All statuses (1)"
    );
    await page.unmount();
  });

  const carriedFilters = [
    ["proposals", "jc=job-1", false],
    ["team", "from=2026-10-01&to=2026-10-31", false],
    ["tickets", "jc=job-1", true],
    ["proposals", "from=2026-10-01&to=2026-10-31", true],
  ];
  for (const [view, search, active] of carriedFilters) {
    test(`${view} with ${search} ${active ? "has" : "has no"} active filter`, async () => {
      const page = await mountPage(view, search);
      expect(page.header().includes("Clear filters")).toBe(active);
      expect(page.text().includes(NO_MATCHES)).toBe(active);
      await page.unmount();
    });
  }

  for (const [view, fields] of [
    ["reports", 0],
    ["ticketing", 0],
    ["tickets", 1],
  ]) {
    test(`${view} ${fields ? "has a search" : "shows totals, so it offers no search"}`, async () => {
      const page = await mountPage(view);
      expect(document.querySelectorAll('header input[type="search"]')).toHaveLength(fields);
      expect(page.header()).toContain("Filters");
      await page.unmount();
    });
  }

  test("The Ticket Dashboard shows tickets without a result count", async () => {
    const page = await mountPage("ticketing", "", {
      queries: {
        "crm/ticketing:dashboard": { preview: [{ id: "ticket-1", ticketNumber: "T-1" }] },
      },
    });
    expect(page.text()).toContain("T-1");
    expect(page.header()).not.toMatch(AMOUNT);
    await page.unmount();
  });

  test("The More menu is walked with the arrow keys, Home and End, and Enter runs its action", async () => {
    const page = await mountPage("travellers");
    const more = document.querySelector('header button[aria-haspopup="menu"]');
    // Every key here moves the focus.
    const press = async (key) => {
      const from = document.activeElement;
      await act(async () =>
        from.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key }))
      );
      await until(
        () => document.activeElement !== from && document.activeElement !== document.body
      );
    };
    const at = () => document.activeElement.textContent;
    more.focus();
    await press("ArrowDown");
    expect(at()).toBe("Export Traveller Master");
    await press("ArrowDown");
    expect(at()).toBe("Import Traveller Master");
    await press("ArrowUp");
    expect(at()).toBe("Export Traveller Master");
    await press("End");
    expect(at()).toBe("Import Traveller Master");
    await press("Home");
    expect(at()).toBe("Export Traveller Master");
    await press("Escape");
    expect(more.getAttribute("aria-expanded")).toBe("false");

    await press("ArrowDown");
    await act(async () => document.activeElement.click());
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(page.container.querySelector("header").dataset.openWindow).toBe("travellerExport");
    await page.unmount();
  });
});
