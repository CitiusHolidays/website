import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { getListFilterConfig } from "@/lib/portal/listFilterConfig";
import { getPortalRouteDefinition } from "@/lib/portal/portalRouteManifest";
import { createPortalSearchInput } from "@/lib/portal/searchInput";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/queries",
});
const noop = () => undefined;
const count = (value) => ({ count: value, status: "available" });
const TOTALS = {
  pipeline: "sales",
  scope: "all",
  stages: [
    { stage: "Inquiry", total: count(88) },
    { stage: "Proposal", total: count(142) },
    { stage: "Negotiation", total: count(52) },
    { stage: "Confirmation", total: count(104) },
    { stage: "Lost", total: count(94) },
  ],
};
let asked = [];

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of ["window", "document", "HTMLElement", "Element", "Node", "Event"]) {
    globalThis[key] = key === "window" ? dom.window : dom.window[key];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  mock.module("convex/react", () => ({
    usePaginatedQuery: noop,
    useQuery: (reference, args) => {
      if (args === "skip") {
        return;
      }
      asked.push({ args, name: getFunctionName(reference) });
      return TOTALS;
    },
  }));
});

beforeEach(() => {
  asked = [];
});

afterAll(() => {
  mock.restore();
  dom.window.close();
});

async function mountHead(overrides = {}) {
  const { createRoot } = await import("react-dom/client");
  const { PortalWorkspaceHeader } = await import("../PortalWorkspaceHeader");
  const { withLeadStage } = await import("@/lib/portal/leadStageFilter");
  const view = overrides.view ?? "queries";
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const picked = [];
  function Head() {
    const [listFilters, setListFilters] = useState(overrides.listFilters ?? {});
    return (
      <PortalWorkspaceHeader
        workspace={{
          allowed: true,
          canFetch: true,
          clearAllFilters: noop,
          dateRange: { from: null, to: null },
          error: "",
          filtersActive: false,
          has: () => false,
          jobCardFilter: "",
          listFilterConfig: getListFilterConfig(view),
          meta: getPortalRouteDefinition(view),
          modal: null,
          openModal: noop,
          pagination: { queries: { canLoadMore: true } },
          periodFiltered: { queries: [], travellers: [] },
          search: "",
          searchInput: createPortalSearchInput(""),
          setLeadStage: (stage) => {
            picked.push(stage);
            setListFilters((current) => withLeadStage(current, stage));
          },
          team: [],
          view,
          viewResultCount: 50,
          ...overrides,
          listFilters,
        }}
      />
    );
  }
  await act(async () => root.render(<Head />));
  const bar = container.querySelector('fieldset[aria-label="Lead stage"]');
  return {
    amount: () => container.querySelector("h2").nextElementSibling?.textContent,
    bar,
    container,
    picked,
    stage: (name) =>
      [...bar.querySelectorAll("button")].find((button) => button.textContent.startsWith(name)),
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

test("Each stage is a pressable button with its count, and picking one updates the title's total", async () => {
  const head = await mountHead();
  expect(asked).toContainEqual({
    args: { pipeline: "sales" },
    name: "crm/queries:stageTotals",
  });
  expect([...head.bar.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
    "Inquiry88, 88 queries",
    "Proposal142, 142 queries",
    "Negotiation52, 52 queries",
    "Confirmation104, 104 queries",
    "Lost94, 94 queries",
  ]);
  expect(head.amount()).toBe("50 of 386 loaded");
  await act(async () => head.stage("Proposal").click());
  expect(head.stage("Proposal").getAttribute("aria-pressed")).toBe("true");
  expect(head.amount()).toBe("50 of 142 loaded");
  await act(async () => head.stage("Lost").click());
  expect(head.stage("Proposal").getAttribute("aria-pressed")).toBe("false");
  expect(head.stage("Lost").getAttribute("aria-pressed")).toBe("true");
  expect(head.amount()).toBe("50 of 94 loaded");
  await act(async () => head.stage("Lost").click());
  expect(head.picked).toEqual(["Proposal", "Lost", ""]);
  await head.unmount();
});

test("Picking a stage fades the other parts of the bar, and no part changes width", async () => {
  const head = await mountHead();
  const parts = () => [...head.container.querySelectorAll("[data-stage-part]")];
  const widths = () => parts().map((part) => part.style.flexGrow);
  const faded = () =>
    parts()
      .filter((part) => part.classList.contains("opacity-35"))
      .map((part) => part.dataset.stagePart);
  const before = widths();
  expect(before).toEqual(["88", "142", "52", "104", "94"]);
  expect(faded()).toEqual([]);
  await act(async () => head.stage("Proposal").click());
  expect(faded()).toEqual(["Inquiry", "Negotiation", "Confirmation", "Lost"]);
  expect(widths()).toEqual(before);
  // Opacity is the only thing that moves, so a new total never slides.
  for (const { classList } of parts()) {
    expect([...classList].filter((name) => name.startsWith("transition"))).toEqual([
      "transition-opacity",
    ]);
  }
  await head.unmount();
});

test("A search hides the totals with a note, and the stages still filter", async () => {
  const head = await mountHead({ search: "Kerala" });
  expect(head.container.textContent).toContain(
    "Totals are hidden while a search or another filter is on."
  );
  expect(head.bar.textContent).toBe("InquiryProposalNegotiationConfirmationLost");
  expect(head.amount()).toBe("50 loaded so far");
  await act(async () => head.stage("Inquiry").click());
  expect(head.picked).toEqual(["Inquiry"]);
  await head.unmount();
});

test("The calendar keeps the stage bar without a loaded amount", async () => {
  const head = await mountHead({ calendarOpen: true });
  expect(head.stage("Proposal").textContent).toContain("142");
  expect(head.amount()).toBeUndefined();
  await head.unmount();
});

test("Stage totals are asked for only on Sales Queries, and only by staff who may read them", async () => {
  const contracting = await mountHead({ view: "contracting" });
  expect(contracting.bar).toBeNull();
  await contracting.unmount();
  const refused = await mountHead({ allowed: false });
  await refused.unmount();
  expect(asked).toEqual([]);
});
