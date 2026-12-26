import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act, use, useEffect } from "react";
import { PipelineBoardContext } from "@/components/portal/pipeline/pipelineBoardContext";
import { getPermissionsForRoles } from "@/lib/portal/permissions";
import { localIsoDate, millisecondsUntilNextLocalDay } from "./usePortalReferenceClock";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal",
});
const noop = () => undefined;
const save = async () => "saved";
const OLD = "Asha Rao";
const NEW = "Bela Kapoor";
const LOADING = { loadMore: noop, results: [], status: "LoadingFirstPage" };
const ACCESS = {
  allowed: true,
  email: "asha@citius.test",
  permissions: getPermissionsForRoles(["Admin"]),
  roles: ["Admin"],
};

/**
 * The server. A read is one function with one set of arguments. It is answered at once until `hold`;
 * from then on a new one waits for `answer`.
 */
const server = {
  answer(...names) {
    for (const [key, { args, name }] of server.waiting) {
      if (names.length === 0 || names.includes(name)) {
        server.answers.set(key, server.serve(name, args, server.found));
        server.waiting.delete(key);
      }
    }
  },
  answers: new Map(),
  /** What a read asked for by a filter finds: the fields of its one row, or null for none. */
  found: {},
  holding: false,
  read(reference, args) {
    const name = getFunctionName(reference);
    const key = `${name} ${JSON.stringify(args)}`;
    if (!server.answers.has(key)) {
      if (server.holding) {
        server.waiting.set(key, { args, name });
        return;
      }
      server.answers.set(key, server.serve(name, args, {}));
    }
    return server.answers.get(key);
  },
  serve: noop,
  waiting: new Map(),
};

const setFilter = (field, value) => (page) =>
  act(() => page.header().setListFilterValue(field, value));
const setJobCard = (page) => act(() => page.header().setJobCardFilterWithUrl("jc-2"));
const setPeriod = (page) =>
  act(() => page.header().setDateRangeWithUrl({ from: "2026-01-01", to: "2026-01-31" }));
/** Inbound Leads holds its own filters, so they are chosen in its menu. */
const chooseInMenu = (label, option) => async (page) => {
  await act(async () => page.container.querySelector("[data-filters-trigger]").click());
  const menu = document.querySelector('[role="dialog"][aria-label="Filters"]');
  const field = [...menu.querySelectorAll('[role="combobox"]')].find((box) =>
    (box.getAttribute("aria-label") ?? box.parentElement.textContent).includes(label)
  );
  await act(async () => {
    field.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    field.click();
    await Promise.resolve();
  });
  const wanted = [...document.querySelectorAll('[role="option"]')].find(
    (item) => item.textContent === option
  );
  await act(async () => {
    wanted.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    wanted.click();
    await Promise.resolve();
  });
};

const DAY = "2026-01-10";
const NOTHING_FOUND = /No (matches|flight|rooming|outstanding|queries)/;
const JOB_CARD_FILTER = ["Job Card", setJobCard, { jobCardId: "jc-2" }];
const statusFilter = (status) => ["status", setFilter("status", status), { status }];
const flightGroup = (row) => ({
  clientName: row.name,
  id: `group-${row.id}`,
  jobCardId: row.jobCardId,
  jobCode: "JC-1",
  name: row.name,
  route: "BOM-DXB",
  segments: [
    {
      airline: "Emirates",
      dateLabel: "10-Jan-2026",
      destination: "DXB",
      flightNumber: "EK501",
      id: `segment-${row.id}`,
      importKey: "1",
      origin: "BOM",
    },
  ],
});
const COMPLETE = { aggregateCoverage: { complete: true }, fundProjections: {}, summary: {} };

/** Each list, the read behind it, the row it starts with, and each filter with what the new row has. */
const LISTS = [
  {
    filters: [statusFilter("Approved"), JOB_CARD_FILTER],
    list: "Visa",
    named: (name) => ({ travellerName: name }),
    read: "crm/visa:list",
    row: { status: "Submitted" },
    selects: true,
    view: "visa",
  },
  {
    filters: [
      ["ticket status", setFilter("ticketStatus", "Cancelled"), { ticketStatus: "Cancelled" }],
      JOB_CARD_FILTER,
    ],
    list: "Tickets",
    named: (name) => ({ travellerName: name }),
    read: "crm/ticketing:listTickets",
    row: { ticketStatus: "Issued", ticketType: "Flight" },
    selects: true,
    view: "tickets",
  },
  {
    filters: [statusFilter("Partially Issued"), JOB_CARD_FILTER],
    list: "PNRs",
    named: (name) => ({ pnrCode: name }),
    read: "crm/ticketing:listPnrs",
    row: { status: "Issued" },
    search: "?tab=pnrs",
    selects: true,
    view: "flights",
  },
  {
    filters: [["Job Card", setJobCard, { jobCardId: "jc-2" }]],
    list: "Flight schedule",
    named: (name) => ({ name }),
    read: "crm/imports:listFlightItinerary",
    result: flightGroup,
    row: {},
    view: "flights",
  },
  {
    filters: [statusFilter("Held"), JOB_CARD_FILTER],
    list: "Seats",
    named: (name) => ({ travellerName: name }),
    read: "crm/ticketing:listSeatAllocations",
    row: { seatNumber: "14C", status: "Assigned" },
    selects: true,
    view: "seat-allocation",
  },
  {
    filters: [JOB_CARD_FILTER],
    list: "Hotels",
    named: (name) => ({ name }),
    read: "crm/ops:listHotels",
    row: { city: "Dubai" },
    search: "?tab=hotels",
    selects: true,
    view: "hotels",
  },
  {
    filters: [
      ["room type", setFilter("roomType", "Single"), { roomType: "Single" }],
      JOB_CARD_FILTER,
    ],
    list: "Rooming list",
    named: (name) => ({ fullName: name }),
    read: "crm/travellers:listPage",
    row: { roomType: "Twin" },
    search: "?tab=rooming",
    selects: true,
    view: "hotels",
  },
  {
    filters: [
      ["period", setPeriod, {}],
      ["Job Card", setJobCard, {}],
    ],
    list: "Room count",
    named: (name) => ({ name }),
    read: "crm/travellers:getRoomCountSummary",
    result: (row) => ({
      complete: true,
      roomTypes: row ? [{ assignments: 2, roomType: row.name }] : [],
      totalAssignments: row ? 2 : 0,
    }),
    row: {},
    single: true,
    view: "hotels",
  },
  {
    filters: [
      statusFilter("Assigned"),
      ["calling status", setFilter("callingStatus", "Done"), { callingStatus: "Done" }],
      JOB_CARD_FILTER,
    ],
    list: "Tour Managers",
    named: (name) => ({ name }),
    read: "crm/ops:listTourManagers",
    row: { callingStatus: "Pending", status: "Available" },
    selects: true,
    view: "tour-managers",
  },
  {
    filters: [
      ["approval status", setFilter("approvalStatus", "Approved"), { approvalStatus: "Approved" }],
      [
        "reimbursement",
        setFilter("reimbursementStatus", "Reimbursed"),
        { reimbursementStatus: "Reimbursed" },
      ],
      ["category", setFilter("category", "Visa"), { category: "Visa" }],
      JOB_CARD_FILTER,
    ],
    list: "Expenses",
    named: (name) => ({ particulars: name }),
    read: "crm/finance:listExpenses",
    row: {
      amount: 10,
      approvalStatus: "Pending",
      category: "Hotel",
      expenseDate: DAY,
      reimbursementStatus: "Pending",
    },
    view: "expenses",
  },
  {
    filters: [statusFilter("Paid"), JOB_CARD_FILTER],
    list: "Invoices",
    named: (name) => ({ invoiceNumber: name }),
    read: "crm/finance:listInvoices",
    row: { status: "Draft" },
    view: "finance",
  },
  {
    filters: [["period", setPeriod, {}]],
    list: "Outstanding payments",
    named: (name) => ({ clientName: name }),
    ownMark: true,
    read: "crm/finance:listFinanceOutstanding",
    row: { dueAmount: 10 },
    view: "finance",
  },
  {
    filters: [
      statusFilter("Approved"),
      ["type", setFilter("type", "Finance"), { type: "Finance" }],
    ],
    list: "Approvals",
    named: (name) => ({ summary: name }),
    read: "crm/approvals:list",
    row: { requestCode: "AP-1", status: "Pending", type: "Expense" },
    view: "approvals",
  },
  {
    filters: [statusFilter("Approved")],
    list: "Leave",
    named: (name) => ({ staffName: name }),
    read: "crm/leave:list",
    row: { days: 1, endDate: DAY, leaveType: "Casual Leave", startDate: DAY, status: "Rejected" },
    view: "employees-on-leave",
  },
  {
    filters: [["department", setFilter("department", "Finance"), { department: "Finance" }]],
    list: "Team",
    named: (name) => ({ name }),
    read: "crm/staff:listDirectory",
    row: { department: "Sales", email: "a@citius.test", roles: ["Sales"] },
    view: "team",
  },
  {
    filters: [["entity type", setFilter("entityType", "visa"), { entityType: "visa" }]],
    list: "Activity",
    named: (name) => ({ message: name }),
    read: "crm/activity:listActivity",
    row: { action: "update", entityType: "query" },
    // The log is closed until a filter is on.
    search: "?f_entityType=query",
    view: "activity",
  },
  {
    filters: [
      ["status", chooseInMenu("Status", "Converted"), { status: "converted" }],
      ["source", chooseInMenu("Source", "Website"), { source: "Website" }],
    ],
    list: "Inbound Leads",
    named: (name) => ({ clientName: name }),
    ownMark: true,
    read: "crm/inboundQueryIntents:list",
    row: { consentAt: 1, paxCount: 2, source: "Citius Concierge", status: "pending" },
    view: "inbound-leads",
  },
  {
    filters: [
      ["query type", setFilter("queryType", "FIT"), { queryType: "FIT" }],
      ["period", setPeriod, {}],
    ],
    list: "Pipeline",
    named: (name) => ({ clientName: name }),
    ownMark: true,
    read: "crm/queries:listPage",
    // The board reads each stage by itself; the card lies in the first.
    result: (row, args) => (args.leadStage === "Inquiry" ? row : null),
    row: { leadStage: "Inquiry", queryType: "MICE", salesStatus: "Proposal in discussion" },
    view: "pipeline",
  },
];

const ROW_BASE = { _creationTime: 1, createdAt: DAY, jobCardId: "jc-1", jobCode: "JC-1" };

function serveList({ named, read, result = (built) => built, row, single }) {
  const rowOf = (name, id, fields) => ({
    ...ROW_BASE,
    _id: id,
    id,
    ...row,
    ...named(name),
    ...fields,
  });
  return (name, args, found) => {
    const asked = "fields" in found;
    if (name === read) {
      const next = asked ? found.fields && rowOf(NEW, "row-2", found.fields) : rowOf(OLD, "row-1");
      const answer = next || single ? result(next, args) : null;
      return single ? answer : [answer].filter(Boolean);
    }
    if (name === "crm/finance:getFinanceOverview") {
      return COMPLETE;
    }
    if (name === "crm/travellers:getRoomCountSummary") {
      return { complete: true, roomTypes: [], totalAssignments: 0 };
    }
    return [];
  };
}

const SINGLE_READS = new Set([
  "crm/finance:getFinanceOverview",
  "crm/travellers:getRoomCountSummary",
]);

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of [
    "window",
    "document",
    "history",
    "HTMLElement",
    "HTMLInputElement",
    "Element",
    "Node",
    "Event",
    "CustomEvent",
    "FocusEvent",
    "KeyboardEvent",
    "MouseEvent",
    "MutationObserver",
  ]) {
    globalThis[key] = key === "window" ? dom.window : dom.window[key];
  }
  globalThis.PointerEvent = dom.window.PointerEvent ?? dom.window.MouseEvent;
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
  globalThis.matchMedia = dom.window.matchMedia;
  mock.module("next/navigation", () => ({
    usePathname: () => window.location.pathname,
    useRouter: () => ({ prefetch: noop, push: noop, replace: noop }),
    useSearchParams: () => new URLSearchParams(window.location.search),
  }));
  mock.module("convex/react", () => ({
    useAction: () => save,
    useConvex: () => undefined,
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: () => save,
    usePaginatedQuery: (reference, args) => {
      const results = args === "skip" ? undefined : server.read(reference, args);
      return results ? { loadMore: noop, results, status: "Exhausted" } : LOADING;
    },
    useQueries: () => ({}),
    useQuery: (reference, args) =>
      args !== "skip" && SINGLE_READS.has(getFunctionName(reference))
        ? server.read(reference, args)
        : undefined,
  }));
});

let unmount = noop;
afterEach(() => unmount());
afterAll(() => {
  mock.restore();
  dom.window.close();
});

async function openPage(spec) {
  const { search = "", view } = spec;
  Object.assign(server, { found: {}, holding: false, serve: serveList(spec) });
  server.answers.clear();
  server.waiting.clear();
  window.history.replaceState(null, "", `/portal/${view}${search}`);
  const [
    { createRoot },
    { PortalAccessProvider },
    { PortalConfirmProvider },
    { PortalFilterActionsProvider },
    { PortalToastProvider },
    { PipelineBoardProvider },
    { RecordDrawerProvider },
    { usePortalWorkspaceState },
    { PortalWorkspaceHeader },
    { preloadPortalView },
    { renderPortalRoute },
    { getPortalRouteDefinition },
  ] = await Promise.all([
    import("react-dom/client"),
    import("@/components/portal/PortalAccessContext"),
    import("@/components/portal/PortalConfirmDialog"),
    import("@/components/portal/PortalFilterActions"),
    import("@/components/portal/PortalToast"),
    import("@/components/portal/pipeline/PipelineBoardProvider"),
    import("@/components/portal/record/RecordDrawerProvider"),
    import("@/components/portal/usePortalWorkspaceState"),
    import("@/components/portal/workspace/PortalWorkspaceHeader"),
    import("@/components/portal/workspace/portalLazyViews"),
    import("@/components/portal/workspace/portalRouteLifecycle"),
    import("@/lib/portal/portalRouteManifest"),
    import("@/components/portal/record/recordKinds"),
  ]);
  await Promise.all(
    [view, "tickets", "visa"].map((name) =>
      preloadPortalView(getPortalRouteDefinition(name).component)
    )
  );
  const current = { access: ACCESS, params: search, view };
  const seen = {};
  const keep = (part) => (value) => {
    seen[part] = value;
  };
  function BoardProbe({ onBoard }) {
    const board = use(PipelineBoardContext);
    useEffect(() => onBoard(board), [board, onBoard]);
    return null;
  }
  const keepBoard = keep("board");
  function Workspace({ onModel }) {
    const model = usePortalWorkspaceState(current.view, new URLSearchParams(current.params));
    useEffect(() => onModel(model), [model, onModel]);
    const { header } = model.chrome;
    return (
      <PipelineBoardProvider workspace={header}>
        <BoardProbe onBoard={keepBoard} />
        <PortalWorkspaceHeader workspace={header} />
        <RecordDrawerProvider workspace={model.record}>
          <PortalFilterActionsProvider
            clearAllFilters={header.clearAllFilters}
            pagination={model.route.pagination}
            rowsUpdating={header.rowsUpdating}
          >
            <main>{renderPortalRoute(model.route)}</main>
          </PortalFilterActionsProvider>
        </RecordDrawerProvider>
      </PipelineBoardProvider>
    );
  }
  const keepModel = keep("model");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (patch = {}) => {
    Object.assign(current, patch);
    return act(async () =>
      root.render(
        <PortalAccessProvider access={current.access}>
          <PortalToastProvider>
            <PortalConfirmProvider>
              <Workspace onModel={keepModel} />
            </PortalConfirmProvider>
          </PortalToastProvider>
        </PortalAccessProvider>
      )
    );
  };
  unmount = async () => {
    unmount = noop;
    await act(async () => root.unmount());
    container.remove();
  };
  await render();
  const main = () => container.querySelector("main");
  return {
    /** The reads named, or all of them, bring what `found` says. */
    answer: async (fields, ...names) => {
      server.found = { fields };
      server.answer(...names);
      await render();
      // A second read may have waited for the first.
      if (names.length === 0) {
        server.answer();
        await render();
      }
    },
    board: () => seen.board,
    /** The server sends a new answer to a read that is already open. */
    change: (name, rows) => {
      for (const key of server.answers.keys()) {
        if (key.startsWith(`${name} `)) {
          server.answers.set(key, rows);
        }
      }
      return render();
    },
    container,
    header: () => seen.model.chrome.header,
    main,
    marked: () => main().querySelector('.portal-waiting, [aria-busy="true"] [data-record-opener]'),
    model: () => seen.model,
    render,
    text: () => main().textContent,
  };
}

/** Opens the list with its first row, then holds back the answer to a filter. */
async function openFiltered(spec, [, choose] = spec.filters[0]) {
  const page = await openPage(spec);
  server.holding = true;
  await choose(page);
  expect([...server.waiting.values()].map(({ name }) => name)).toContain(
    // The outstanding list waits for the totals first.
    spec.list === "Outstanding payments" ? "crm/finance:getFinanceOverview" : spec.read
  );
  return page;
}

const checkboxes = (page) => [...page.main().querySelectorAll('[role="checkbox"]')];
const isOff = (control) =>
  control.hasAttribute("disabled") ||
  control.hasAttribute("data-disabled") ||
  control.getAttribute("aria-disabled") === "true";

const EVERY_FILTER = LISTS.flatMap((spec) =>
  spec.filters.map((filter) => [spec.list, filter[0], spec, filter])
);

describe("Rows while another filter loads", () => {
  test.each(EVERY_FILTER)("%s, %s: stay, marked, until the new ones arrive", async (...row) => {
    const [, , spec, filter] = row;
    const page = await openPage(spec);
    server.holding = true;
    if (!["Activity", "Invoices"].includes(spec.list)) {
      expect(page.text()).toContain(OLD);
    }
    await filter[1](page);
    expect(server.waiting.size).toBeGreaterThan(0);
    expect(page.text()).toContain(OLD);
    expect(page.marked()).not.toBeNull();
    expect(page.header().rowsUpdating).toBe(!spec.ownMark);
    const boxes = checkboxes(page);
    expect(boxes.length > 0).toBe(Boolean(spec.selects));
    expect(boxes.map(isOff)).not.toContain(false);

    await page.answer(filter[2]);
    expect(page.text()).toContain(NEW);
    expect(page.text()).not.toContain(OLD);
    expect(page.marked()).toBeNull();
    expect(page.header().rowsUpdating).toBe(false);
    expect(checkboxes(page).map(isOff)).not.toContain(true);
  });

  test.each(LISTS.map((spec) => [spec.list, spec]))(
    "%s: an empty answer takes them away",
    async (_list, spec) => {
      const page = await openFiltered(spec);
      await page.answer(null);
      expect(page.text()).not.toContain(OLD);
      expect(page.text()).toMatch(NOTHING_FOUND);
      expect(page.marked()).toBeNull();
      expect(page.header().rowsUpdating).toBe(false);
    }
  );
});

const CHANGES = [
  ["person", { email: "bela@citius.test" }],
  ["roles", { roles: ["Admin", "Sales"] }],
  ["permissions", { permissions: ACCESS.permissions.filter((name) => name !== "view:dashboard") }],
];

describe("Rows kept for one person", () => {
  test.each(
    LISTS.flatMap((spec) => CHANGES.map(([what, change]) => [spec.list, what, spec, change]))
  )("%s: go at once when the %s change, and do not come back", async (...row) => {
    const [, , spec, change] = row;
    const page = await openFiltered(spec);
    expect(page.text()).toContain(OLD);
    await page.render({ access: { ...ACCESS, ...change } });
    expect(page.text()).not.toContain(OLD);
    expect(page.header().rowsUpdating).toBe(false);
    await page.render({ access: ACCESS });
    expect(page.text()).not.toContain(OLD);
  });

  test.each(LISTS.map((spec) => [spec.list, spec]))(
    "%s: go at once when the view changes",
    async (_list, spec) => {
      const page = await openFiltered(spec);
      const view = spec.view === "tickets" ? "visa" : "tickets";
      window.history.pushState(null, "", `/portal/${view}`);
      await page.render({ params: "", view });
      expect(page.text()).not.toContain(OLD);
      expect(page.header().rowsUpdating).toBe(false);
      expect(page.marked()).toBeNull();
    }
  );
});

/** The wait for midnight, held by the test. */
function holdMidnight() {
  const noon = new Date(2026, 11, 22, 12).getTime();
  const startTimer = globalThis.setTimeout;
  const clock = spyOn(Date, "now").mockReturnValue(noon);
  let nextDay = noop;
  const timers = spyOn(globalThis, "setTimeout").mockImplementation((callback, delay, ...rest) => {
    if (delay === millisecondsUntilNextLocalDay(noon)) {
      nextDay = callback;
      return 0;
    }
    return startTimer(callback, delay, ...rest);
  });
  return {
    pass: () => {
      clock.mockReturnValue(noon + 86_400_000);
      return act(() => nextDay());
    },
    release: () => {
      timers.mockRestore();
      clock.mockRestore();
    },
    today: () => localIsoDate(Date.now()),
  };
}

test.each(["Outstanding payments", "Leave"])(
  "%s: kept rows go when the day changes",
  async (name) => {
    const midnight = holdMidnight();
    try {
      const page = await openFiltered(LISTS.find(({ list }) => list === name));
      expect(page.text()).toContain(OLD);
      expect(midnight.today()).toBe("2026-12-22");
      await midnight.pass();
      expect(midnight.today()).toBe("2026-12-23");
      expect(page.text()).not.toContain(OLD);
      expect(page.header().rowsUpdating).toBe(false);
    } finally {
      midnight.release();
    }
  }
);

test("P&L stays, marked, while other dates load", async () => {
  const page = await openPage({
    named: (clientName) => ({ clientName }),
    read: "crm/finance:listFinancePnl",
    row: { expenses: 1, profit: 9, revenue: 10 },
    view: "finance",
  });
  const tab = [...page.main().querySelectorAll('[role="tab"]')].find(
    ({ textContent }) => textContent === "Tour-wise P&L"
  );
  await act(async () => tab.click());
  expect(page.text()).toContain(OLD);
  server.holding = true;
  await setPeriod(page);
  expect(page.text()).toContain(OLD);
  expect(page.marked()).not.toBeNull();
  await page.answer({});
  expect(page.text()).toContain(NEW);
  expect(page.text()).not.toContain(OLD);
  expect(page.marked()).toBeNull();
});

describe("Reads that are not the page's own list", () => {
  const listed = (name) => LISTS.find(({ list }) => list === name);

  test.each([
    ["expense", "crm/finance:listExpenses"],
    ["visa", "crm/travellers:listPage"],
  ])("A list read for the open %s form does not mark the page", async (form, read) => {
    const spec = listed("Visa");
    const page = await openPage(spec);
    await act(() => page.header().openModal(form));
    server.holding = true;
    await setJobCard(page);
    await page.answer({ jobCardId: "jc-2" }, spec.read);
    const waiting = [...server.waiting.values()].map(({ name }) => name);
    expect(waiting).toContain(read);
    expect(page.text()).toContain(NEW);
    expect(page.header().rowsUpdating).toBe(false);
  });

  test("Lists that share a page change together, so none is read with another's filters", async () => {
    const spec = listed("Hotels");
    const page = await openFiltered(spec);
    await page.answer({ jobCardId: "jc-2" }, spec.read);
    expect(page.text()).toContain(OLD);
    expect(page.header().rowsUpdating).toBe(true);
    await page.answer({ jobCardId: "jc-2" });
    expect(page.text()).toContain(NEW);
    expect(page.header().rowsUpdating).toBe(false);
  });

  test("Other dates read the invoices again, and the old ones wait marked until those arrive", async () => {
    const page = await openPage(listed("Invoices"));
    const tab = [...page.main().querySelectorAll('[role="tab"]')].find(
      ({ textContent }) => textContent === "Invoices"
    );
    await act(async () => tab.click());
    server.holding = true;
    await act(() => page.header().setDateRangeWithUrl({ from: "2027-01-01", to: "2027-01-31" }));
    expect(page.text()).toContain(OLD);
    expect(page.header().rowsUpdating).toBe(true);
  });

  test("Staff access has no filter to wait for", async () => {
    const page = await openPage({
      ...listed("Team"),
      read: "crm/staff:listStaff",
      view: "settings",
    });
    expect(page.text()).toContain(OLD);
    expect(page.header().listFilterConfig).toEqual([]);
    expect(page.header().showJobCardFilter).toBe(false);
    server.holding = true;
    await setPeriod(page);
    expect(server.waiting.size).toBe(0);
    expect(page.text()).toContain(OLD);
  });
});

test("Kept flights stay as they were: earlier ones wait behind their button until the new ones arrive", async () => {
  const spec = LISTS.find(({ list }) => list === "Flight schedule");
  const flight = (group, id, dateLabel, flightNumber) => ({
    ...group.segments[0],
    dateLabel,
    flightNumber,
    id,
  });
  const page = await openPage({
    ...spec,
    result: (row) => {
      const group = flightGroup(row);
      return {
        ...group,
        segments: [
          flight(group, "past", "10/01/2020", "EK100"),
          flight(group, "next", "10/01/2099", "EK900"),
        ],
      };
    },
  });
  const expectStill = () => {
    expect(page.main().textContent).toContain("EK900");
    expect(page.main().textContent).not.toContain("EK100");
    expect(page.main().textContent).toContain("Show 1 earlier flight");
  };
  expectStill();
  server.holding = true;
  await setJobCard(page);
  expect(page.marked()).not.toBeNull();
  expectStill();
  // More may lie behind the kept flights, so their number is not given as the whole.
  expect(page.main().textContent).toContain("2 flights in the 1 group loaded so far");
  await page.answer({ jobCardId: "jc-2" });
  expect(page.main().textContent).toContain("EK100");
});

test("A list that has never loaded shows its placeholder", async () => {
  const page = await openPage(LISTS[0]);
  server.holding = true;
  window.history.pushState(null, "", "/portal/tickets");
  await page.render({ params: "", view: "tickets" });
  expect(page.main().querySelector('[aria-busy="true"]')).not.toBeNull();
  expect(page.header().rowsUpdating).toBe(false);
});

test("The board forgets its moves with every filter, though its cards stay", async () => {
  const page = await openPage(LISTS.find(({ list }) => list === "Pipeline"));
  server.holding = true;
  const { scope } = page.board();
  await setFilter("queryType", "FIT")(page);
  const filtered = page.board().scope;
  expect(filtered).not.toBe(scope);
  await setPeriod(page);
  expect(page.board().scope).not.toBe(filtered);
  expect(page.text()).toContain(OLD);
});

describe("An open list follows the server", () => {
  const ticket = { ...ROW_BASE, _id: "row-1", id: "row-1", ticketType: "Flight" };
  const openTickets = () => openPage(LISTS.find(({ list }) => list === "Tickets"));
  // The phone cards say the same, so the table is read by itself.
  const tableText = (page) => page.main().querySelector("tbody").textContent;
  const jobCard = (travelStartDate) => [
    { ...ROW_BASE, _id: "jc-1", id: "jc-1", status: "Active", travelStartDate },
  ];

  test("A row changes with a record it is linked to", async () => {
    const page = await openTickets();
    await page.change("crm/jobCards:listPage", jobCard("2026-03-05"));
    expect(tableText(page)).toContain("05/03/2026");
    await page.change("crm/jobCards:listPage", jobCard("2026-04-09"));
    expect(tableText(page)).toContain("09/04/2026");
    expect(tableText(page)).not.toContain("05/03/2026");
  });

  test("A row changes with its own record", async () => {
    const page = await openTickets();
    const named = { ...ticket, ticketStatus: "Issued", travellerName: OLD };
    await page.change("crm/ticketing:listTickets", [{ ...named, pnrCode: "AB12CD" }]);
    expect(tableText(page)).toContain("AB12CD");
    await page.change("crm/ticketing:listTickets", [{ ...named, pnrCode: "EF34GH" }]);
    expect(tableText(page)).toContain("EF34GH");
    expect(tableText(page)).not.toContain("AB12CD");
  });
});
