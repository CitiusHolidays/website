import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { PORTAL_PERMISSIONS } from "@/lib/portal/constants";
import { PORTAL_ROUTES } from "@/lib/portal/portalRouteManifest";
import { queriesFrom } from "../../../test-helpers/queriesFrom";

const VIEW_MODULE_PATHS = {
  AccountsJobCardView: "@/components/portal/workspace/accounts/AccountsJobCardView",
  ActivityView: "@/components/portal/workspace/admin/ActivityView",
  ApprovalsView: "@/components/portal/workspace/admin/ApprovalsView",
  ContractingView: "@/components/portal/workspace/ContractingView",
  DashboardView: "@/components/portal/dashboard/DashboardView",
  EventPhotoBoothView: "@/components/portal/workspace/EventPhotoBoothView",
  ExpensesView: "@/components/portal/workspace/admin/ExpensesView",
  FinanceView: "@/components/portal/workspace/admin/FinanceView",
  HotelRoomingView: "@/components/portal/workspace/operations/HotelRoomingView",
  InboundLeadsView: "@/components/portal/workspace/InboundLeadsView",
  JobCardsView: "@/components/portal/workspace/operations/JobCardsView",
  LeaveView: "@/components/portal/workspace/admin/LeaveView",
  OfficeCheckInView: "@/components/portal/workspace/officeCheckIn/OfficeCheckInView",
  PassportDocumentsView: "@/components/portal/workspace/operations/PassportDocumentsView",
  PipelineView: "@/components/portal/pipeline/PipelineView",
  PnrView: "@/components/portal/workspace/ticketing/PnrView",
  ProposalsView: "@/components/portal/workspace/ProposalsView",
  QueriesView: "@/components/portal/workspace/QueriesView",
  ReportsView: "@/components/portal/workspace/admin/ReportsView",
  SeatView: "@/components/portal/workspace/ticketing/SeatView",
  SettingsView: "@/components/portal/workspace/admin/SettingsView",
  TeamView: "@/components/portal/workspace/admin/TeamView",
  TicketDashboardView: "@/components/portal/workspace/ticketing/TicketDashboardView",
  TicketsView: "@/components/portal/workspace/ticketing/TicketsView",
  TourManagersView: "@/components/portal/workspace/operations/TourManagersView",
  TravellersView: "@/components/portal/workspace/operations/TravellersView",
  VisaTrackingView: "@/components/portal/workspace/operations/VisaTrackingView",
};
const loadedViews = new Set();
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal",
});
const noop = () => undefined;
let container;
let root;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of ["document", "Element", "Event", "HTMLElement", "MouseEvent", "Node"]) {
    globalThis[key] = dom.window[key];
  }
  globalThis.window = dom.window;
  globalThis.localStorage = dom.window.localStorage;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  dom.window.matchMedia = () => ({
    addEventListener: noop,
    addListener: noop,
    matches: false,
    removeEventListener: noop,
    removeListener: noop,
  });
  // The bundler swaps `next/dynamic` for this implementation in the App Router. The file Node
  // resolves is the Pages Router one, which has a `.preload()` that never reaches the browser.
  const appDynamic = createRequire(import.meta.url)("next/dist/shared/lib/app-dynamic");
  mock.module("next/dynamic", () => ({ default: appDynamic.default }));
  for (const [name, path] of Object.entries(VIEW_MODULE_PATHS)) {
    mock.module(path, () => {
      loadedViews.add(name);
      return { [name]: () => null };
    });
  }
  mock.module("next/navigation", () => ({
    usePathname: () => "/portal/elsewhere",
    useRouter: () => ({ prefetch: noop, push: noop }),
  }));
  const useQuery = (_reference, args) =>
    args !== "skip" && !("limit" in args) ? { byHref: {}, canManage: true } : undefined;
  mock.module("convex/react", () => ({
    useConvex: () => ({ query: () => new Promise(() => undefined) }),
    useConvexAuth: () => ({ isAuthenticated: true }),
    useMutation: () => async () => undefined,
    usePaginatedQuery: () => ({ results: [], status: "Exhausted" }),
    useQueries: queriesFrom(useQuery),
    useQuery,
  }));
  const { default: PortalShell } = await import("./PortalShell");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <RouterContext value={{ prefetch: async () => undefined, push: noop }}>
        <PortalShell
          access={{
            allowed: true,
            permissions: Object.values(PORTAL_PERMISSIONS),
            roles: ["Admin"],
          }}
        >
          <p>Workspace</p>
        </PortalShell>
      </RouterContext>
    )
  );
});

afterAll(async () => {
  await act(async () => root.unmount());
  mock.restore();
  dom.window.close();
});

/** In the list beside the rail; an area of the rail stands for all its pages. */
const linkTo = (href) => container.querySelectorAll(`nav[aria-label$="pages"] a[href="${href}"]`);
const areas = () => [...container.querySelectorAll('nav[aria-label="Workspace areas"] a')];
const openArea = (name) =>
  act(async () =>
    areas()
      .find((area) => area.textContent.startsWith(name))
      .click()
  );

async function signal(elements, type) {
  await act(async () => {
    for (const element of elements) {
      element.dispatchEvent(new Event(type, { bubbles: true }));
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

test("Opening menu areas in data-saver mode downloads no view code", async () => {
  navigator.connection = { saveData: true };
  await signal(areas(), "mouseover");
  await openArea("Ticketing");
  await signal(linkTo("/portal/tickets"), "mouseover");
  navigator.connection = undefined;
  expect([...loadedViews]).toEqual([]);
});

test("Pointing at, focusing or touching a menu link downloads that view's code before a click", async () => {
  expect([...loadedViews]).toEqual([]);

  await openArea("Ticketing");
  await signal(linkTo("/portal/tickets"), "mouseover");
  expect([...loadedViews]).toEqual(["TicketsView"]);
  navigator.connection = { saveData: true };
  await openArea("Job Cards");
  navigator.connection = undefined;
  await signal(linkTo("/portal/accounts/job-cards"), "focusin");
  expect(loadedViews).toContain("AccountsJobCardView");
  navigator.connection = { saveData: true };
  await openArea("Finance");
  navigator.connection = undefined;
  await signal(linkTo("/portal/reports"), "touchstart");
  expect(loadedViews).toContain("ReportsView");
  expect(loadedViews.size).toBe(3);
});

test("Every portal view an Admin can open is preloaded from the menu", async () => {
  await signal([...areas(), ...container.querySelectorAll("nav a[href]")], "mouseover");
  const everyView = Object.values(PORTAL_ROUTES).map((route) => route.component);
  expect([...loadedViews].sort()).toEqual([...new Set(everyView)].sort());
});
