import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act } from "react";
import { getPermissionsForRoles } from "@/lib/portal/permissions";
import { getPortalSubscriptionSummary } from "@/lib/portal/trackedConvexSubscriptions";
import profiles from "../../../../config/e2e-staff-profiles.json";
import { budgets } from "../../../../config/release/staff-workspace-performance-budgets.json";
import { queriesFrom } from "../../../../test-helpers/queriesFrom";
import { aMoment, until } from "../portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal",
});
const noop = () => undefined;

const EVERY_PAGE = [
  "crm.activity.notificationBellState",
  "crm.navShortcuts.list",
  "crm.navShortcuts.workState",
  "crm.savedViews.listForPortal",
  "crm.staff.getMyPortalAccess",
  "eventPhotoBooth.getMyAccess",
];
/** The measured pages, who opens them in the browser test, and what each reads of its own. */
const PAGES = [
  ["queries", "sales", ["crm.queries.listPage", "crm.queries.stageTotals"]],
  ["proposals", "contracting", ["crm.proposals.listPage"]],
  ["job-cards", "operations", ["crm.jobCards.listPage"]],
  ["contracting", "contracting", ["crm.queries.listPage"]],
  [
    "finance",
    "finance",
    [
      "crm.finance.getFinanceOverview",
      "crm.finance.listFinanceOutstanding",
      "crm.finance.listFinancePnl",
      "crm.finance.listInvoices",
      "crm.jobCards.listPage",
    ],
  ],
  ["tickets", "ticketing", ["crm.jobCards.listPage", "crm.ticketing.listTickets"]],
  [
    "hotels",
    "operations",
    [
      "crm.jobCards.listPage",
      "crm.ops.listHotels",
      "crm.travellers.getRoomCountSummary",
      "crm.travellers.listPage",
    ],
  ],
  ["visa", "operations", ["crm.jobCards.listPage", "crm.visa.list"]],
];

const TEAM_READ = /crm\.staff\.(listDirectory|listTeamOptions)/;
let access;
const single = {
  "crm/activity:notificationBellState": () => ({
    coverage: "complete",
    notifications: [],
    unreadCount: 0,
  }),
  "crm/finance:getFinanceOverview": () => ({
    aggregateCoverage: { complete: true },
    fundProjections: {},
    summary: {},
  }),
  "crm/navShortcuts:list": () => ({ jobCards: [], proposals: [], queries: [], tickets: [] }),
  "crm/navShortcuts:workState": () => ({ byHref: {}, viewerKey: "staff-test" }),
  "crm/staff:getMyPortalAccess": () => access,
  "crm/travellers:getRoomCountSummary": () => ({
    complete: true,
    roomTypes: [],
    totalAssignments: 0,
  }),
  "eventPhotoBooth:getMyAccess": () => ({
    canManage: false,
    canManageAssignments: false,
    canParticipateWhenClosed: false,
  }),
};
const answers = new Map();
function answer(name) {
  if (!answers.has(name)) {
    answers.set(name, single[name]?.());
  }
  return answers.get(name);
}
const NO_ROWS = { loadMore: noop, results: [], status: "Exhausted" };
const LOADING = { loadMore: noop, results: [], status: "LoadingFirstPage" };
const convex = { query: () => new Promise(noop) };

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.__CITIUS_PORTAL_MEASURE__ = true;
  globalThis.window = dom.window;
  for (const name of [
    "document",
    "history",
    "HTMLElement",
    "HTMLInputElement",
    "Element",
    "Node",
    "Event",
    "CustomEvent",
    "FocusEvent",
    "MouseEvent",
    "KeyboardEvent",
    "PointerEvent",
    "MutationObserver",
    "localStorage",
  ]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  dom.window.matchMedia = (media) => ({
    addEventListener: noop,
    matches: String(media).includes("min-width"),
    media,
    removeEventListener: noop,
  });
  globalThis.matchMedia = dom.window.matchMedia;
  mock.module("next/navigation", () => ({
    usePathname: () => window.location.pathname,
    useRouter: () => ({ prefetch: noop, push: noop, replace: noop }),
    useSearchParams: () => new URLSearchParams(window.location.search),
  }));
  const useQuery = (reference, args) =>
    args === "skip" ? undefined : answer(getFunctionName(reference));
  mock.module("convex/react", () => ({
    useAction: () => noop,
    useConvex: () => convex,
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: () => noop,
    usePaginatedQuery: (_reference, args) => (args === "skip" ? LOADING : NO_ROWS),
    useQueries: queriesFrom(useQuery),
    useQuery,
  }));
});

let unmount = noop;
afterEach(() => unmount());
afterAll(() => {
  Reflect.deleteProperty(globalThis, "__CITIUS_PORTAL_MEASURE__");
  mock.restore();
  dom.window.close();
});

const rolesOf = (profileKey) => profiles.profiles.find(({ key }) => key === profileKey).roles;

async function openPage(view, roles) {
  access = {
    allowed: true,
    email: "asha@citius.test",
    permissions: getPermissionsForRoles(roles),
    roles,
  };
  answers.clear();
  window.history.replaceState(null, "", `/portal/${view}`);
  const [{ createRoot }, { default: PortalShell }, { default: PortalWorkspace }] =
    await Promise.all([
      import("react-dom/client"),
      import("@/components/portal/PortalShell"),
      import("@/components/portal/PortalWorkspace"),
    ]);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  unmount = async () => {
    unmount = noop;
    await act(async () => root.unmount());
    container.remove();
  };
  await act(async () =>
    root.render(
      <PortalShell access={access}>
        <PortalWorkspace view={view} />
      </PortalShell>
    )
  );
}

describe("Live reads of the measured pages", () => {
  test.each(PAGES)("%s keeps open what it needs, and its limit says so", async (view, who, own) => {
    await openPage(view, rolesOf(who));
    const wanted = [...EVERY_PAGE, ...own].sort();
    await until(() => getPortalSubscriptionSummary().logicalSubscriptions >= wanted.length);
    await aMoment();
    const { duplicateSubscriptions, subscriptions } = getPortalSubscriptionSummary();
    expect([...subscriptions].sort()).toEqual(wanted);
    expect(duplicateSubscriptions).toBe(0);
    expect(budgets[view].cold.maxLogicalSubscriptions).toBe(wanted.length);
    expect(budgets[view].warm.maxLogicalSubscriptions).toBe(wanted.length);
  });

  test("Contracting still reads its team for a head, who sees it and assigns from it", async () => {
    await openPage("contracting", ["Contracting Head"]);
    await aMoment();
    expect(getPortalSubscriptionSummary().subscriptions.join(" ")).toMatch(TEAM_READ);
  });
});
