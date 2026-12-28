import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { getListFilterConfig } from "@/lib/portal/listFilterConfig";
import { createPortalSearchInput } from "@/lib/portal/searchInput";
import { buildPortalWorkspaceFilters } from "./workspace/portalWorkspaceFilters";

let createRoot;
let PortalListToolbar;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/queries",
});
beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.Node = dom.window.Node;
  globalThis.Event = dom.window.Event;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  // React and Base UI look at the document when they load.
  ({ createRoot } = await import("react-dom/client"));
  ({ default: PortalListToolbar } = await import("./PortalListToolbar"));
});
afterAll(() => dom.window.close());

const buttons = (container, text) =>
  [...container.querySelectorAll("button")].filter((button) => button.textContent === text);

const filtersButton = (container) => container.querySelector("[data-filters-trigger]");
const filterMenu = () => document.querySelector('[role="dialog"][aria-label="Filters"]');

async function mount(props) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(() => root.render(<PortalListToolbar title="All Sales Queries" {...props} />));
  return {
    container,
    async unmount() {
      await act(() => root.unmount());
      container.remove();
    },
  };
}

describe("Staff list filter recovery", () => {
  test("Keeps one reset reachable with collapsed filters and preserves the real reset contract", async () => {
    window.history.replaceState(
      null,
      "",
      "/portal/queries?q=Cedar&from=2026-10-01&to=2026-10-31&jc=job-1&f_salesStatus=Order+Confirmed&open=query&id=query-1#record"
    );
    const setSearch = mock();
    const setDateRange = mock();
    const setJobCardFilter = mock();
    const setListFilters = mock();
    const createSavedView = mock();
    const listFilterConfig = getListFilterConfig("queries");
    const searchInput = createPortalSearchInput("Cedar");
    const filters = buildPortalWorkspaceFilters({
      allowed: true,
      createSavedView,
      dateRange: { from: "2026-10-01", to: "2026-10-31" },
      jobCardFilter: "job-1",
      listFilterConfig,
      listFilters: { salesStatus: "Order Confirmed" },
      pathname: "/portal/queries",
      removeSavedView: mock(),
      savedViews: [],
      search: "Cedar",
      searchInput,
      setDateRange,
      setJobCardFilter,
      setListFilters,
      setSearch,
      showToast: { error: mock(), success: mock() },
      updateSavedView: mock(),
      view: "queries",
    });
    const view = await mount({
      dateRange: {},
      filtersActive: filters.filtersActive,
      listFilterConfig,
      listFilters: { salesStatus: "Order Confirmed" },
      onClearAllFilters: filters.clearAllFilters,
      resultCount: 0,
      search: "Cedar",
      searchInput,
    });
    const toggle = filtersButton(view.container);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("1 active");
    expect(view.container.textContent).toContain("0 records");
    expect(buttons(view.container, "Clear filters")).toHaveLength(1);
    await act(() => buttons(view.container, "Clear filters")[0].click());
    expect(setSearch.mock.calls).toEqual([[""]]);
    expect(setDateRange.mock.calls).toEqual([[{ from: null, to: null }]]);
    expect(setJobCardFilter.mock.calls).toEqual([[""]]);
    expect(setListFilters.mock.calls).toEqual([[{}]]);
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(
      "/portal/queries?open=query&id=query-1#record"
    );
    expect(createSavedView).not.toHaveBeenCalled();
    await act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(buttons(view.container, "Clear filters")).toHaveLength(1);
    expect(setSearch).toHaveBeenCalledTimes(1);
    await view.unmount();
  });

  test("Allows search-only recovery even when the view has no filter row", async () => {
    const clear = mock();
    const view = await mount({
      filtersActive: true,
      onClearAllFilters: clear,
      search: "Avery",
      searchInput: createPortalSearchInput("Avery"),
      showPeriodFilter: false,
    });
    expect(filtersButton(view.container)).toBeNull();
    await act(() => buttons(view.container, "Clear filters")[0].click());
    expect(clear).toHaveBeenCalledTimes(1);
    await view.unmount();
  });

  test("Omits reset for an unfiltered list and preserves its primary action", async () => {
    const create = mock();
    const view = await mount({
      actions: (
        <button onClick={create} type="button">
          New query
        </button>
      ),
      filtersActive: false,
      onClearAllFilters: mock(),
      search: "",
      searchInput: createPortalSearchInput(""),
      showPeriodFilter: false,
    });
    expect(buttons(view.container, "Clear filters")).toHaveLength(0);
    await act(() => buttons(view.container, "New query")[0].click());
    expect(create).toHaveBeenCalledTimes(1);
    await view.unmount();
  });

  test("Shows the passport expiry filter only to users who can open passport scans", async () => {
    const labelsFor = async (canViewPassportExpiry) => {
      const view = await mount({
        filtersActive: false,
        listFilterConfig: getListFilterConfig("travellers", { canViewPassportExpiry }),
        listFilters: {},
        onClearAllFilters: mock(),
        search: "",
        searchInput: createPortalSearchInput(""),
        setListFilters: mock(),
        showPeriodFilter: false,
      });
      await act(async () => filtersButton(view.container).click());
      const text = filterMenu().textContent;
      await view.unmount();
      return text;
    };
    const office = await labelsFor(true);
    expect(office).toContain("Calling status");
    expect(office).toContain("Passport expiry");
    const tourManager = await labelsFor(false);
    expect(tourManager).toContain("Calling status");
    expect(tourManager).not.toContain("Passport expiry");
  });

  test("Shows the filter by details check only to users who can open passport scans", async () => {
    const menuFor = async (canViewPassportScans, setListFilters = mock()) => {
      const view = await mount({
        filtersActive: false,
        listFilterConfig: getListFilterConfig("passport", { canViewPassportScans }),
        listFilters: {},
        onClearAllFilters: mock(),
        search: "",
        searchInput: createPortalSearchInput(""),
        setListFilters,
        showPeriodFilter: false,
      });
      await act(async () => filtersButton(view.container).click());
      const text = filterMenu().textContent;
      await view.unmount();
      return text;
    };
    expect(await menuFor(true)).toContain("Details check");
    const without = await menuFor(false);
    expect(without).toContain("Passport status");
    expect(without).not.toContain("Details check");
  });

  test("The title row says how much is loaded, with a total only when the server gave one", async () => {
    const amount = async (props) => {
      const view = await mount({ searchInput: createPortalSearchInput(""), ...props });
      const text = view.container.querySelector("h2").parentElement.textContent;
      await view.unmount();
      return text;
    };
    expect(await amount({ resultCount: 50, resultsPartial: true, resultTotal: 386 })).toBe(
      "All Sales Queries50 of 386 loaded"
    );
    expect(await amount({ resultCount: 50, resultsPartial: true })).toBe(
      "All Sales Queries50 loaded so far"
    );
    expect(await amount({ resultCount: null, resultsPartial: true })).toBe("All Sales Queries");
  });

  test("Each active filter has a chip that clears only that filter and keeps focus in the toolbar", async () => {
    const setDateRange = mock();
    const setJobCardFilter = mock();
    const setListFilterValue = mock();
    const view = await mount({
      dateRange: { from: "2026-10-01", to: "2026-10-31" },
      filtersActive: true,
      jobCardFilter: "job-1",
      jobCardFilterOptions: () => [{ label: "JC-0042", value: "job-1" }],
      listFilterConfig: getListFilterConfig("tickets"),
      listFilters: { ticketStatus: "Issued" },
      onClearAllFilters: mock(),
      search: "",
      searchInput: createPortalSearchInput(""),
      setDateRange,
      setJobCardFilter,
      setListFilterValue,
      showJobCardFilter: true,
    });
    const chips = [...view.container.querySelectorAll('[aria-label="Active filters"] button')];
    expect(chips.map((chip) => chip.textContent)).toEqual([
      "01/10/2026 – 31/10/2026",
      "Job Card: JC-0042",
      "Ticket status: Issued",
    ]);
    expect(filtersButton(view.container).textContent).toContain("3 active");
    const removeAndFindFocus = async (chip) => {
      await act(() => chip.click());
      return document.activeElement;
    };
    const [dates, jobCard, status] = chips;
    expect(await removeAndFindFocus(dates)).toBe(filtersButton(view.container));
    expect(await removeAndFindFocus(jobCard)).toBe(filtersButton(view.container));
    expect(await removeAndFindFocus(status)).toBe(filtersButton(view.container));
    expect(setDateRange.mock.calls).toEqual([[{ from: null, to: null }]]);
    expect(setJobCardFilter.mock.calls).toEqual([[""]]);
    expect(setListFilterValue.mock.calls).toEqual([["ticketStatus", ""]]);
    await view.unmount();
  });

  test("A stage picked in the stage bar has a chip but no field in the filter menu", async () => {
    const view = await mount({
      filtersActive: true,
      listFilterConfig: getListFilterConfig("queries"),
      listFilters: { leadStage: "Proposal" },
      onClearAllFilters: mock(),
      search: "",
      searchInput: createPortalSearchInput(""),
    });
    expect(view.container.textContent).toContain("Lead stage: Proposal");
    expect(filtersButton(view.container).textContent).toBe("Filters");
    await act(async () => filtersButton(view.container).click());
    expect(filterMenu().textContent).toContain("Sales Decision");
    expect(filterMenu().textContent).not.toContain("Lead stage");
    await view.unmount();
  });

  test("Options count rows only when the whole list is loaded", async () => {
    const optionsFor = async (resultsPartial) => {
      const view = await mount({
        filterSourceRows: [{ status: "Paid" }],
        listFilterConfig: getListFilterConfig("finance"),
        resultsPartial,
        searchInput: createPortalSearchInput(""),
      });
      await act(async () => filtersButton(view.container).click());
      const text = filterMenu().textContent;
      await view.unmount();
      return text;
    };
    expect(await optionsFor(false)).toContain("All statuses (1)");
    expect(await optionsFor(true)).not.toContain("(1)");
  });

  test("The place for the columns menu and the view switch sit at the end of the toolbar row", async () => {
    const view = await mount({
      searchInput: createPortalSearchInput(""),
      summary: <p>Stage bar</p>,
      viewSwitch: <nav aria-label="Views">Views</nav>,
    });
    const search = view.container.querySelector("#portal-list-search");
    const controls = view.container.querySelector('[data-slot="list-controls"]');
    const row = controls.parentElement;
    expect(row.contains(search)).toBe(true);
    expect(controls.contains(filtersButton(view.container))).toBe(true);
    const end = controls.lastElementChild;
    expect(end.querySelector('[data-slot="portal-toolbar-slot"]')).toBe(end.firstElementChild);
    expect(end.textContent).toBe("Views");
    expect(row.textContent).not.toContain("Stage bar");
    await view.unmount();
  });

  test("A list that is searched by one thing says so in its box and in the box's name", async () => {
    const box = async (props) => {
      const view = await mount({ searchInput: createPortalSearchInput(""), ...props });
      const { placeholder, ariaLabel } = view.container.querySelector("#portal-list-search");
      await view.unmount();
      return [placeholder, ariaLabel];
    };
    expect(await box({ searchPlaceholder: "Search by place" })).toEqual([
      "Search by place",
      "Search by place",
    ]);
    expect(await box({ searchLabel: "Search inbound leads" })).toEqual([
      "Search",
      "Search inbound leads",
    ]);
  });
});
