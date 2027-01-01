import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { getPortalDataDependencies } from "@/lib/portal/portalDataDependencies";
import {
  getPortalRouteAccessibilityMetadata,
  PORTAL_ROUTES,
  resolvePortalRoutePagination,
} from "@/lib/portal/portalRouteManifest";
import { PortalLoadingAnnouncement } from "../PortalLoadingAnnouncement";
import { aMoment, until } from "../portalTestWaits";
import { WorkspacePagination } from "./PortalWorkspaceHeader";
import {
  createPortalRouteModel,
  PortalRouteAccessibility,
  PortalRouteLifecycleBoundary,
  renderPortalRoute,
} from "./portalRouteLifecycle";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/dashboard",
});

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
});

afterAll(() => dom.window.close());

async function mount(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(element));
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

function RouteLifecycleHarness({ deepLinkOpen, gate, modal, pagination, view }) {
  const dependencies = [...getPortalDataDependencies({ deepLinkOpen, modal, view })].sort();
  const activePagination = resolvePortalRoutePagination(view, pagination);
  return (
    <PortalRouteLifecycleBoundary gate={gate} view={view}>
      <output data-testid="dependencies">{dependencies.join(",")}</output>
      <span>Ready route: {view}</span>
      <WorkspacePagination pagination={activePagination} />
    </PortalRouteLifecycleBoundary>
  );
}

const PAGINATION = {
  activity: {},
  approvals: {},
  expenses: {},
  flightOperations: {},
  invoices: {},
  jobCards: {},
  leaves: {},
  proposals: {},
  queries: {
    canLoadMore: true,
    isLoadingMore: false,
    loadedCount: 50,
    loadMore: () => undefined,
  },
  seats: {},
  staff: {},
  team: {},
  tickets: {},
};

describe("Mounted portal route lifecycle", () => {
  test("Gives every route a unique title and one forward-navigation focus target", async () => {
    const titles = Object.keys(PORTAL_ROUTES).map(
      (view) => getPortalRouteAccessibilityMetadata(view).documentTitle
    );
    expect(new Set(titles).size).toBe(titles.length);

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    globalThis.requestAnimationFrame = (callback) => {
      callback();
      return 1;
    };
    globalThis.cancelAnimationFrame = () => undefined;

    await act(async () =>
      root.render(
        <>
          <button type="button">Before route</button>
          <PortalRouteAccessibility gate="ready" view="queries" />
        </>
      )
    );
    const priorControl = container.querySelector("button");
    priorControl.focus();
    expect(document.title).toBe("All Sales Queries | Citius Connect");
    expect(container.querySelectorAll("h1")).toHaveLength(1);

    await act(() => {
      root.render(
        <>
          <button type="button">Before route</button>
          <PortalRouteAccessibility gate="ready" view="proposals" />
        </>
      );
    });
    const heading = container.querySelector("h1");
    expect(document.title).toBe("Proposals | Citius Connect");
    expect(heading?.textContent).toBe("Proposals");
    expect(document.activeElement?.id).toBe("portal-page-heading");

    container.querySelector("button").focus();
    window.dispatchEvent(new window.PopStateEvent("popstate"));
    await act(() => {
      root.render(
        <>
          <button type="button">Before route</button>
          <PortalRouteAccessibility gate="ready" view="queries" />
        </>
      );
    });
    expect(document.activeElement?.tagName).toBe("BUTTON");

    await act(async () => root.unmount());
    container.remove();
  });

  test("Separate page mounts focus the new heading going forward, not on a return to a seen entry", async () => {
    let entry = "first";
    window.navigation = {
      get currentEntry() {
        return { key: entry };
      },
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const visit = async (view, key, focused) => {
      entry = key;
      await act(async () =>
        root.render(<PortalRouteAccessibility gate="ready" key={key} view={view} />)
      );
      await (focused ? until(() => document.activeElement === focused()) : aMoment());
    };
    const heading = () => container.querySelector("h1");
    await visit("visa", "first");
    await visit("tickets", "second", heading);
    expect(document.activeElement).toBe(container.querySelector("h1"));
    await visit("visa", "first");
    expect(document.activeElement).toBe(document.body);
    await visit("expenses", "third", heading);
    expect(document.activeElement).toBe(container.querySelector("h1"));

    window.navigation = undefined;
    await act(async () => root.unmount());
    container.remove();
  });

  test("Renders loading and denied gates before ready route content", async () => {
    const loading = await mount(
      <>
        <PortalLoadingAnnouncement />
        <RouteLifecycleHarness gate="loading" pagination={PAGINATION} view="queries" />
      </>
    );
    expect(loading.container.textContent).not.toContain("Ready route");
    expect(loading.container.textContent).toContain("Loading portal data");
    expect(loading.container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(loading.container.querySelectorAll("[data-portal-loading-announcer]")).toHaveLength(1);
    expect(loading.container.querySelector("[data-portal-loading-announcer]")?.textContent).toBe(
      "Loading Staff Workspace view"
    );
    await loading.unmount();

    const denied = await mount(
      <RouteLifecycleHarness gate="denied" pagination={PAGINATION} view="queries" />
    );
    expect(denied.container.textContent).toContain("You do not have access to this page");
    expect(denied.container.textContent).not.toContain("Ready route");
    expect(denied.container.querySelector('a[href="/portal"]')?.textContent).toBe(
      "Go to your workspace"
    );
    await denied.unmount();

    // A denied dashboard redirects to the login's first page, so it offers no link back to itself.
    const deniedDashboard = await mount(
      <RouteLifecycleHarness gate="denied" pagination={PAGINATION} view="dashboard" />
    );
    expect(deniedDashboard.container.querySelector('a[href="/portal"]')).toBeNull();
    await deniedDashboard.unmount();
  });

  test("Renders a ready lifecycle for every route family and exposes its lazy component identity", async () => {
    const representativeRoutes = Object.entries(PORTAL_ROUTES).filter(
      ([, route], index, entries) =>
        entries.findIndex(([, candidate]) => candidate.family === route.family) === index
    );
    expect(representativeRoutes).toHaveLength(6);

    // The shared JSDOM root must be mounted and unmounted serially to prevent cross-route leakage.
    for (const [view, route] of representativeRoutes) {
      // biome-ignore lint/performance/noAwaitInLoops: serial DOM lifecycle is the behavior under test
      const mounted = await mount(
        <RouteLifecycleHarness gate="ready" pagination={PAGINATION} view={view} />
      );
      const boundary = mounted.container.querySelector("[data-portal-route-family]");
      expect(boundary?.getAttribute("data-portal-route-family")).toBe(route.family);
      expect(boundary?.getAttribute("data-portal-route-component")).toBe(route.component);
      expect(mounted.container.textContent).toContain(`Ready route: ${view}`);
      await mounted.unmount();
    }
  });

  test("Renders a production route component through the manifest-owned lifecycle", async () => {
    const report = {
      locationHeadcount: [{ count: 4, id: "Delhi", location: "Delhi" }],
      revenueByType: [{ count: 3, queryType: "MICE", revenue: 250_000 }],
      summary: {
        confirmedQueries: 2,
        confirmedRevenue: 180_000,
        lostQueries: 1,
        totalPipelineBudget: 250_000,
      },
    };
    const mounted = await mount(
      <PortalRouteLifecycleBoundary gate="ready" view="reports">
        <Suspense fallback={<span>Loading report route</span>}>
          {renderPortalRoute(
            createPortalRouteModel("reports", {
              dateRange: { from: null, to: null },
              pagination: {},
              reports: report,
              rowsRequest: { listFilters: {} },
              search: "",
            })
          )}
        </Suspense>
      </PortalRouteLifecycleBoundary>
    );
    await until(() => mounted.container.textContent.includes("Pipeline Budget"));

    expect(mounted.container.textContent).toContain("Pipeline Budget");
    expect(mounted.container.textContent).toContain("Total revenue");
    expect(mounted.container.textContent).toContain("Pipeline budget by query type");
    expect(
      mounted.container.querySelector('[data-portal-route-component="ReportsView"]')
    ).not.toBeNull();
    await mounted.unmount();
  });

  for (const [view, placesPagination] of [
    // Its staff are loaded for every tab, so under Live controls the button would load the wrong thing.
    ["settings", true],
    ["accounts-job-cards", true],
    ["queries", false],
    ["flights", false],
    ["tickets", false],
  ]) {
    test(`${view}: ${placesPagination ? "its tabs load more themselves" : "the page loads more"}`, () => {
      const route = createPortalRouteModel(view, {
        access: { permissions: [], roles: [] },
        dateRange: { from: null, to: null },
        has: () => false,
        listFilters: {},
        pagination: { staff: { canLoadMore: false, loadedCount: 14 } },
        periodFiltered: {},
        rowsRequest: { dateRange: { from: null, to: null }, listFilters: {}, search: "" },
      });
      expect(route.placesPagination).toBe(placesPagination);
    });
  }

  test("Names the row behind a decision form only while that form saves", () => {
    const savingRowOn = (view, workspace) =>
      createPortalRouteModel(view, {
        dateRange: {},
        pagination: {},
        rowsRequest: { listFilters: {} },
        ...workspace,
      }).content.props.formSavingRowId;
    const approval = { form: { approvalId: "apr-1" }, modal: "approvalDecide" };
    const expense = { form: { expenseId: "exp-1" }, modal: "expenseReject" };
    expect(savingRowOn("approvals", { ...approval, isSaving: true })).toBe("apr-1");
    expect(savingRowOn("dashboard", { ...approval, isSaving: true })).toBe("apr-1");
    expect(savingRowOn("expenses", { ...expense, isSaving: true })).toBe("exp-1");
    expect(savingRowOn("expenses", { ...expense, isSaving: false })).toBeUndefined();
    const editing = { form: { expenseId: "exp-1" }, isSaving: true, modal: "expense" };
    expect(savingRowOn("expenses", editing)).toBeUndefined();
  });

  test("Keeps deep-link subscriptions and active pagination inside the ready lifecycle", async () => {
    const mounted = await mount(
      <RouteLifecycleHarness
        deepLinkOpen="approval"
        gate="ready"
        modal="ticket"
        pagination={PAGINATION}
        view="queries"
      />
    );
    expect(mounted.container.querySelector('[data-testid="dependencies"]')?.textContent).toBe(
      "approvals,expenses,jobCards,pnrs,queries,tickets,travellers"
    );
    expect(mounted.container.textContent).toContain("Load more records");
    await mounted.unmount();
  });

  test("A personal inbox does not announce an unrelated empty activity-log count", async () => {
    const mounted = await mount(
      <RouteLifecycleHarness gate="ready" pagination={PAGINATION} view="activity" />
    );
    expect(mounted.container.textContent).toContain("Ready route: activity");
    expect(mounted.container.textContent).not.toContain("Load more records");
    await mounted.unmount();
  });

  test("An empty loaded page keeps its control when more authorized records are available", async () => {
    const mounted = await mount(
      <WorkspacePagination pagination={{ canLoadMore: true, loadedCount: 0 }} />
    );
    // Nothing but the button: how much is loaded is for the page to say, once.
    expect(mounted.container.textContent).toBe("Load more records");
    await mounted.unmount();
  });

  test("A page with everything loaded has nothing under it", async () => {
    const mounted = await mount(
      <WorkspacePagination pagination={{ canLoadMore: false, loadedCount: 14 }} />
    );
    expect(mounted.container.textContent).toBe("");
    await mounted.unmount();
  });
});
