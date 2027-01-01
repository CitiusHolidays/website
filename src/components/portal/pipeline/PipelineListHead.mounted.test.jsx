import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { getListFilterConfig } from "@/lib/portal/listFilterConfig";
import { getPortalRouteDefinition } from "@/lib/portal/portalRouteManifest";
import { createPortalSearchInput } from "@/lib/portal/searchInput";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/pipeline",
});
const noop = () => undefined;
const count = (value) => ({ count: value, status: "available" });
const TOTALS = {
  contracting: {
    pipeline: "contracting",
    scope: "all",
    stages: [
      { stage: "Not started", total: count(7) },
      { stage: "Proposal sent", total: count(5) },
      { stage: "Order Lost", total: { status: "notTracked" } },
    ],
  },
  sales: {
    pipeline: "sales",
    scope: "all",
    stages: [
      { stage: "Inquiry", total: count(88) },
      { stage: "Proposal", total: count(142) },
      { stage: "Negotiation", total: count(52) },
      { stage: "Confirmation", total: count(104) },
      { stage: "Lost", total: count(94) },
    ],
  },
};
/** What the server counts now; null while it has not answered. */
let totals = TOTALS;
const salesTotals = (...counts) => ({
  sales: {
    ...TOTALS.sales,
    stages: TOTALS.sales.stages.map(({ stage }, index) => ({
      stage,
      total: count(counts[index] ?? 0),
    })),
  },
});
let asked = [];
/** Column reads of the last drawn page, by stage. */
let columns = new Map();
let pages = () => ({ results: [], status: "LoadingFirstPage" });
const loadMore = mock(noop);
const filled = ({ contractingStatus, leadStage }, { initialNumItems }) => ({
  results: Array.from({ length: initialNumItems }, (_, index) => ({
    clientName: "Kerala Tours",
    contractingStatus: contractingStatus ?? "Query Received",
    id: `${leadStage ?? contractingStatus}-${index}`,
    leadStage: leadStage ?? "Inquiry",
    queryType: "MICE",
    salesStatus: "Proposal in discussion",
  })),
  status: "CanLoadMore",
});
let phone = false;

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of ["window", "document", "HTMLElement", "Element", "Node", "Event"]) {
    globalThis[key] = key === "window" ? dom.window : dom.window[key];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  dom.window.matchMedia = (query) => ({
    addEventListener: noop,
    matches: phone && query.includes("max-width: 767.98px"),
    removeEventListener: noop,
  });
  mock.module("convex/react", () => ({
    usePaginatedQuery: (reference, args, options) => {
      if (args === "skip") {
        return { loadMore, results: [], status: "LoadingFirstPage" };
      }
      asked.push(getFunctionName(reference));
      columns.set(args.contractingStatus ?? args.leadStage, {
        args,
        size: options.initialNumItems,
      });
      return { loadMore, ...pages(args, options) };
    },
    useQuery: (reference, args) => {
      if (args === "skip") {
        return;
      }
      asked.push(`${getFunctionName(reference)} ${args.pipeline}`);
      return totals?.[args.pipeline];
    },
  }));
});

beforeEach(() => {
  asked = [];
  totals = TOTALS;
  columns = new Map();
  pages = filled;
  loadMore.mockClear();
  phone = false;
  dom.window.localStorage.clear();
});

afterAll(() => {
  mock.restore();
  dom.window.close();
});

async function mountHead({ pipelineMode = "sales", ...overrides } = {}) {
  const { createRoot } = await import("react-dom/client");
  const { PortalWorkspaceHeader } = await import("../workspace/PortalWorkspaceHeader");
  const { PipelineBoardProvider } = await import("./PipelineBoardProvider");
  const { withLeadStage } = await import("@/lib/portal/leadStageFilter");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const picked = [];
  function Head() {
    const [listFilters, setListFilters] = useState(overrides.listFilters ?? {});
    const workspace = {
      allowed: true,
      canFetch: true,
      clearAllFilters: noop,
      dateRange: { from: null, to: null },
      error: "",
      filtersActive: false,
      has: () => false,
      jobCardFilter: "",
      listFilterConfig: getListFilterConfig("pipeline", { pipelineMode }),
      meta: getPortalRouteDefinition("pipeline"),
      modal: null,
      openModal: noop,
      pagination: {},
      periodFiltered: { queries: [], travellers: [] },
      pipelineFilters: {},
      pipelineMode,
      search: "",
      searchInput: createPortalSearchInput(""),
      setLeadStage: (stage) => {
        picked.push(stage);
        setListFilters((current) => withLeadStage(current, stage));
      },
      setListFilterValue: (field, value) => {
        picked.push(`${field}=${value}`);
        setListFilters((current) => ({ ...current, [field]: value }));
      },
      team: [],
      view: "pipeline",
      viewResultCount: null,
      ...overrides,
      listFilters,
    };
    columns.clear();
    return (
      <PipelineBoardProvider workspace={workspace}>
        <PortalWorkspaceHeader workspace={workspace} />
      </PipelineBoardProvider>
    );
  }
  const render = () => act(async () => root.render(<Head />));
  await render();
  const bar = container.querySelector("fieldset");
  return {
    amount: () => container.querySelector("h2").nextElementSibling?.textContent,
    bar,
    container,
    picked,
    press: (name) =>
      act(async () =>
        [...bar.querySelectorAll("button")]
          .find((button) => button.textContent.startsWith(name))
          .click()
      ),
    pressed: () => bar.querySelector('[aria-pressed="true"]')?.textContent ?? "",
    render,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
    views: () =>
      [...container.querySelectorAll('a[href^="/portal/"]')].map((link) =>
        link.getAttribute("href")
      ),
  };
}

test("The board has the head of Sales Queries: true total, stage bar and the three views", async () => {
  const head = await mountHead({
    listFilters: { queryType: "MICE" },
    pipelineFilters: { queryType: "MICE", search: "Kerala" },
    search: "Kerala",
  });
  expect(head.views()).toEqual(
    expect.arrayContaining([
      "/portal/queries?q=Kerala&f_queryType=MICE",
      "/portal/pipeline?q=Kerala&f_queryType=MICE",
    ])
  );
  expect(head.amount()).toBe("75 loaded so far");
  await head.unmount();

  const plain = await mountHead();
  expect(plain.bar.getAttribute("aria-label")).toBe("Lead stage");
  // The board shows lost Queries too, which the list leaves out.
  expect(plain.amount()).toBe("75 of 480 loaded");
  await plain.press("Proposal");
  expect(plain.amount()).toBe("15 of 142 loaded");
  await plain.press("Proposal");
  expect(plain.picked).toEqual(["Proposal", ""]);
  expect(new Set(asked)).toEqual(
    new Set(["crm/queries:listPage", "crm/queries:stageTotals sales"])
  );
  await plain.unmount();
});

test("Contracting's board filters by its own stages and never invents a count", async () => {
  const head = await mountHead({ pipelineMode: "contracting" });
  expect(head.bar.getAttribute("aria-label")).toBe("Contracting status");
  expect(asked).toContain("crm/queries:stageTotals contracting");
  expect(asked).not.toContain("crm/queries:stageTotals sales");
  await head.press("Proposal sent");
  expect(head.picked).toEqual(["contractingStatus=Proposal sent"]);
  expect(head.pressed()).toContain("Proposal sent");
  await head.unmount();
});

test("A phone always shows one stage, starting with the first", async () => {
  phone = true;
  const head = await mountHead();
  expect(head.pressed()).toContain("Inquiry");
  await head.press("Negotiation");
  expect(head.pressed()).toContain("Negotiation");
  await head.press("Negotiation");
  expect(head.pressed()).toContain("Negotiation");
  await head.unmount();
});

test("A phone opens on the first stage with queries, and on the first when all are empty", async () => {
  phone = true;
  totals = salesTotals(0, 18, 3);
  const head = await mountHead();
  expect(head.pressed()).toContain("Proposal");
  expect(stagesAsked()).toEqual(["Proposal"]);
  await head.unmount();

  totals = salesTotals(0, 0, 0);
  const empty = await mountHead();
  expect(empty.pressed()).toContain("Inquiry");
  await empty.unmount();
});

test("Numbers that come late or change move nobody from the stage they are on", async () => {
  phone = true;
  totals = null;
  const late = await mountHead();
  // It asks for no stage before it knows which one has queries.
  expect(stagesAsked()).toEqual([]);
  expect(late.amount()).toBeUndefined();
  totals = salesTotals(0, 18, 3);
  await late.render();
  expect(late.pressed()).toContain("Proposal");
  totals = salesTotals(2, 0, 3);
  await late.render();
  expect(late.pressed()).toContain("Proposal");
  await late.unmount();

  totals = null;
  const chosen = await mountHead();
  await chosen.press("Inquiry");
  expect(stagesAsked()).toEqual(["Inquiry"]);
  totals = salesTotals(0, 18, 3);
  await chosen.render();
  expect(chosen.pressed()).toContain("Inquiry");
  await chosen.unmount();
});

test("No amount is claimed while the first cards are on their way", async () => {
  pages = () => ({ results: [], status: "LoadingFirstPage" });
  const head = await mountHead();
  expect(head.amount()).toBeUndefined();
  await head.unmount();
});

test("People who may not read Queries are not counted for", async () => {
  const head = await mountHead({ allowed: false });
  expect(asked).toEqual([]);
  await head.unmount();
});

const stagesAsked = () => [...columns.keys()];
const SALES = ["Inquiry", "Proposal", "Negotiation", "Confirmation", "Lost"];

test("Every open column asks for its own stage, with the search and filters beside it", async () => {
  const filters = { createdAtFrom: 5, queryType: "MICE", search: "Kerala" };
  const head = await mountHead({
    listFilters: { queryType: "MICE", salesStatus: "Proposal in discussion" },
    pipelineFilters: { ...filters, leadStage: undefined, salesStatus: "Proposal in discussion" },
    search: "Kerala",
  });
  expect(stagesAsked()).toEqual(SALES);
  for (const stage of SALES) {
    expect(columns.get(stage)).toEqual({
      args: { ...filters, leadStage: stage, salesStatus: "Proposal in discussion" },
      size: 15,
    });
  }
  await head.unmount();
});

test("Contracting reads by contracting status, and both boards stay near 75 cards", async () => {
  const head = await mountHead({ pipelineMode: "contracting" });
  expect(stagesAsked()).toEqual([
    "Query Received",
    "Proposal in progress",
    "Proposal sent",
    "Change in destination",
    "Date/Destination Change Required",
    "Order Confirmed",
    "Order Lost",
  ]);
  expect(columns.get("Order Lost").args).toEqual({ contractingStatus: "Order Lost" });
  expect([...columns.values()].reduce((sum, { size }) => sum + size, 0)).toBeLessThanOrEqual(75);
  await head.unmount();
});

test("Lost picked from the list opens the Lost column by its stage, not as a second filter", async () => {
  const head = await mountHead({
    listFilters: { salesStatus: "Order Lost" },
    pipelineFilters: { salesStatus: "Order Lost" },
  });
  expect([...columns.values()].map(({ args }) => args)).toEqual([{ leadStage: "Lost" }]);
  await head.unmount();
});

test("Folded columns, a folded board and a phone's other stages ask for nothing", async () => {
  const stored = (choices) =>
    dom.window.localStorage.setItem("portal-columns:pipeline", JSON.stringify(choices));
  stored({ Lost: false, Proposal: false });
  const folded = await mountHead();
  expect(stagesAsked()).toEqual(["Inquiry", "Negotiation", "Confirmation"]);
  await folded.unmount();

  stored({ board: false });
  const board = await mountHead();
  expect(stagesAsked()).toEqual([]);
  expect(board.amount()).toBeUndefined();
  await board.unmount();

  stored({});
  phone = true;
  const small = await mountHead();
  expect(stagesAsked()).toEqual(["Inquiry"]);
  expect(small.amount()).toBe("15 of 88 loaded");
  await small.press("Negotiation");
  expect(stagesAsked()).toEqual(["Negotiation"]);
  await small.unmount();
});

test("Nothing is asked for until the filters may be sent", async () => {
  const head = await mountHead({ pipelineFilters: null, search: "Kerala" });
  expect(stagesAsked()).toEqual([]);
  await head.unmount();
});

test("A column whose page came back short reads on, as the list does, and a full one does not", async () => {
  pages = (args, options) =>
    args.leadStage === "Lost"
      ? { results: filled(args, options).results.slice(0, 4), status: "CanLoadMore" }
      : filled(args, options);
  const head = await mountHead();
  expect(loadMore.mock.calls).toEqual([[15]]);
  await head.unmount();
});
