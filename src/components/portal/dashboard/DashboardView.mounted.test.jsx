import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { indiaCalendarDate, shiftCalendarDate } from "@convex/crm/referenceTimePolicy";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { PORTAL_PERMISSIONS as P, ROLE_PERMISSIONS } from "@/lib/portal/constants";
import { closeDueSoonPage, openDueSoonPage, showDueSoon } from "@/lib/portal/dueSoonReads";
import { aMoment, until } from "../portalTestWaits";
import { fakeConvex, readName } from "./homeReads.fixture";
import { formatDataAsOf } from "./utils";

let DashboardView;
let useDashboardSummary;
let PortalToastProvider;
let convex = fakeConvex();
const opened = () => [...new Set(convex.asked)].sort();
/** The server's answer to each read, by the read's name. */
const answerWith = (answers) =>
  act(() => {
    for (const [name, answer] of Object.entries(answers)) {
      convex.answer(name, answer);
    }
  });

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal",
});

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const name of [
    "document",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "KeyboardEvent",
    "MutationObserver",
  ]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  const ignore = () => undefined;
  globalThis.IntersectionObserver = class {
    disconnect = ignore;
    observe = ignore;
    unobserve = ignore;
  };
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  dom.window.matchMedia = (media) => ({
    addEventListener: () => undefined,
    matches: false,
    media,
    removeEventListener: () => undefined,
  });
  globalThis.matchMedia = dom.window.matchMedia;
  mock.module("convex/react", () => ({
    useConvex: () => convex.client,
    usePaginatedQuery: () => ({ results: [], status: "Exhausted" }),
    useQuery: (reference, args) => {
      if (args === "skip") {
        return;
      }
      convex.asked.push(readName(reference));
      return convex.read(readName(reference));
    },
  }));
  ({ DashboardView } = await import("./DashboardView"));
  ({ useDashboardSummary } = await import(
    "@/components/portal/workspace/usePortalDashboardSummary"
  ));
  ({ PortalToastProvider } = await import("@/components/portal/PortalToast"));
});

afterAll(() => {
  mock.restore();
  dom.window.close();
});

let mounted = [];
afterEach(() => {
  act(() => {
    for (const { root } of mounted) {
      root.unmount();
    }
  });
  document.body.replaceChildren();
  mounted = [];
  convex = fakeConvex();
});

const noop = () => undefined;
const progress = { done: 1, percent: 50, total: 2 };
const SUMMARY = {
  confirmedQueriesByType: [{ count: 1, type: "MICE" }],
  departmentWorkflow: [{ label: "Contracting in progress", percent: 0, value: 2 }],
  generatedAt: "2026-12-21T06:00:00.000Z",
  metrics: {
    activeQueries: 60,
    confirmedJobs: 15,
    departures30d: 5,
    jobCardsOpen: 20,
    outstandingAmount: 356_226_400,
    paymentPending: 38,
    pendingApprovals: 40,
    proposalsSent: 24,
    revenuePipeline: 988_778_850,
    ticketsPending: 110,
    visaPending: 4,
  },
  metricTrends: {},
  ownedWorkSla: { items: [], oldestDays: null, totalOpen: 0 },
  pipelineSnapshot: [
    { count: 4, stage: "Inquiry", value: 450_000, weighted: 0 },
    { count: 2, stage: "Proposal", value: 0, weighted: 0 },
  ],
  progress: { rooming: progress, visas: progress },
  queriesByType: [{ count: 6, type: "MICE" }],
  ticketAttentionQueue: [],
  ticketingStats: { cancelReq: 0, onHold: 0, reissue: 2, upcomingDep: 5 },
  upcomingDepartures: [],
  urgentActions: [],
};
const APPROVAL = {
  amount: 14_990,
  createdAt: "2026-12-01T06:00:00.000Z",
  currency: "USD",
  id: "approval-1",
  requestCode: "APR-0216",
  requestedByName: "Asha",
  summary: "Transport expense",
  type: "Expense",
};
const LEAVE = {
  canApproveFinal: false,
  canApproveHead: false,
  canApproveHr: true,
  canReject: true,
  createdAt: "2026-12-20T06:00:00.000Z",
  department: "Sales",
  endDate: "2026-12-30",
  finalReviewStatus: "Approved",
  headApproverName: "Rohan Head",
  headReviewerRole: "Sales Head",
  headReviewStatus: "Approved",
  hrReviewStatus: "Pending",
  id: "leave-1",
  leaveType: "Casual",
  reason: "Family",
  staffId: "staff-1",
  staffName: "Asha Nair",
  startDate: "2026-12-28",
  status: "Pending",
};
const LEAVE_LATER = {
  ...LEAVE,
  canApproveHr: false,
  canReject: false,
  headReviewStatus: "Pending",
  id: "leave-2",
  staffId: "staff-2",
  staffName: "Bala Iyer",
};
const homeLeave = (rows, away = []) => ({
  away: {
    complete: true,
    rows: away,
    total: away.length,
    weekEnd: "2026-12-27",
    weekStart: "2026-12-21",
  },
  pending: {
    complete: true,
    decidable: rows.filter((row) => row.canReject).length,
    rows,
    total: rows.length,
  },
});
const AWAY = {
  endDate: "2099-12-24",
  id: "leave-9",
  leaveType: "Sick",
  staffId: "staff-9",
  staffName: "Chetan Rao",
  startDate: "2026-12-01",
};
const months = ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];
const FULL = {
  getHomeDecisions: { complete: true, rows: [APPROVAL], total: 40 },
  getHomeDepartures: {
    complete: true,
    rows: [
      {
        clientName: "Himgiri Cements",
        destination: "Bali",
        id: "job-1",
        jobCode: "JC-044",
        pax: 320,
        progress: { complete: true, rooming: 2, tickets: 1, travellers: 2, visas: 2 },
        tourManagerName: "",
        travelStartDate: "2099-12-24",
      },
    ],
    total: 1,
  },
  getHomeLeave: homeLeave([LEAVE, LEAVE_LATER], [AWAY]),
  getHomeOverdue: {
    amount: 250_000,
    complete: true,
    rows: [
      {
        balanceAmount: 250_000,
        clientName: "Suvarna Cement",
        dueDate: "2026-01-05",
        id: "invoice-1",
        invoiceNumber: "INV-9",
        jobCode: "JC-044",
      },
    ],
    total: 1,
  },
  getHomeQueries: {
    breakdown: {
      source: [{ count: 3, name: "Not recorded" }],
      status: [{ count: 3, name: "Proposal in discussion" }],
      type: [{ count: 3, name: "MICE" }],
    },
    complete: true,
    needs: [
      {
        query: {
          clientName: "Acme",
          destination: "Bali",
          id: "query-1",
          paxCount: 40,
          queryCode: "Q-1",
          salesStatus: "Proposal in discussion",
          submittedToContractingAt: "2026-12-01T06:00:00.000Z",
        },
        reason: "decision",
        since: null,
      },
      {
        query: {
          clientName: "Bharat",
          destination: "",
          id: "query-2",
          paxCount: 1,
          queryCode: "Q-2",
          salesStatus: "Proposal in discussion",
        },
        reason: "handoff",
        since: "2026-12-01T06:00:00.000Z",
      },
    ],
    needsTotal: 2,
    openTotal: 3,
  },
  getHomeTrend: {
    complete: true,
    measure: "confirmed",
    points: months.map((month, index) => ({ confirmed: index, month })),
    undated: 0,
  },
  getPortalDashboardActivity: [],
  getPortalDashboardCapacity: { capacity: [], myTeam: [] },
  waiting: { ids: [], next: null },
};
const INVOICE_TREND = {
  complete: true,
  measure: "invoices",
  points: months.map((month) => ({ month, outstanding: 300, received: 700 })),
  undated: 0,
};

async function mountHome(
  role,
  { live = false, period = { from: null, to: null }, summary = SUMMARY, ...props } = {}
) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  mounted.push({ root });
  const permissions = props.permissions ?? ROLE_PERMISSIONS[role];
  const View = live ? LiveHome : DashboardView;
  const view = (dateRange) => (
    <PortalToastProvider>
      <View
        access={{ name: "Meenakshi Rao", permissions, roles: [role] }}
        dateRange={dateRange}
        decideApproval={noop}
        decideLeave={noop}
        has={(permission) => permissions.includes(permission)}
        openModal={noop}
        setDateRange={noop}
        submitToContracting={noop}
        summary={{ data: summary ?? undefined }}
        {...props}
      />
    </PortalToastProvider>
  );
  await act(async () => root.render(view(period)));
  return container;
}

/** The home as the workspace shows it, with the totals read by its own hook. */
function LiveHome(props) {
  const summary = useDashboardSummary(true, true, props.dateRange, 1000, true);
  return <DashboardView {...props} summary={summary} />;
}

const headings = (container) =>
  [...container.querySelectorAll("[data-home] section h2")].map(
    (heading) => heading.firstChild.textContent
  );
const buttonNamed = (container, name) =>
  [...container.querySelectorAll("button")].find(
    (button) => (button.getAttribute("aria-label") ?? button.textContent) === name
  );
const press = (button) =>
  act(async () => button.dispatchEvent(new MouseEvent("click", { bubbles: true })));

/** Opens a row's menu, named after the request or the person, and gives the entry with this name. */
const menuEntry = async (container, row, name) => {
  const entry = () =>
    [...document.querySelectorAll('[role="menuitem"]')].find(
      (item) => item.getAttribute("aria-label") === name
    );
  if (!entry()) {
    const trigger = buttonNamed(container, `More actions for ${row}`);
    await act(() => {
      trigger.focus();
      trigger.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }));
    });
    await until(entry);
  }
  return entry();
};

describe("Staff home order and reads", () => {
  test("Due soon waits for every block of this home, and no longer", async () => {
    let reads = 0;
    openDueSoonPage("/portal", null);
    const hide = showDueSoon({
      day: "2026-12-05",
      read: () => {
        reads += 1;
        return new Promise(noop);
      },
      viewer: "asha",
    });
    answerWith({ ...FULL, getHomeTrend: undefined });
    await mountHome("Sales");
    await aMoment();
    expect(reads).toBe(0);
    answerWith({ getHomeTrend: FULL.getHomeTrend });
    expect(reads).toBe(1);
    hide();
    closeDueSoonPage();
  });

  test("Sales starts with their own queries and opens two reads of its own", async () => {
    answerWith(FULL);
    const container = await mountHome("Sales");
    expect(headings(container)).toEqual([
      "Your queries that need you",
      "Totals",
      "Pipeline by stage",
      "Confirmed orders, last six months",
      "Your open queries",
    ]);
    expect(opened()).toEqual(["getHomeQueries", "getHomeTrend"]);
  });

  test("Finance starts with overdue balances, then decisions, and opens five reads", async () => {
    answerWith({ ...FULL, getHomeTrend: INVOICE_TREND });
    const container = await mountHome("Finance");
    expect(headings(container).slice(0, 4)).toEqual([
      "Overdue balances",
      "Waiting for your decision",
      "Totals",
      "Received against outstanding, last six months",
    ]);
    expect(opened()).toEqual([
      "getHomeDecisions",
      "getHomeDepartures",
      "getHomeOverdue",
      "getHomeTrend",
      "waiting",
    ]);
    expect(container.textContent).toContain("INR 2,50,000");
    expect(
      container.querySelector('a[href="/portal/finance?open=invoice&id=invoice-1"]')?.textContent
    ).toBe("Suvarna Cement");
  });

  test("Ticketing counts every kind of ticket work once", async () => {
    answerWith(FULL);
    const container = await mountHome("Ticketing", {
      summary: { ...SUMMARY, ticketingStats: { cancelReq: 49, onHold: 343, reissue: 15 } },
    });
    expect(headings(container)).toEqual(["Leaving in the next 30 days", "Follow-up queues"]);
    for (const count of ["343", "49", "15"]) {
      expect(container.textContent.split(count)).toHaveLength(2);
    }
  });

  test("A director starts with decisions, then totals, trend and departures", async () => {
    answerWith(FULL);
    const container = await mountHome("Directors");
    expect(headings(container).slice(0, 5)).toEqual([
      "Waiting for your decision",
      "Totals",
      "Confirmed orders, last six months",
      "Pipeline and queries",
      "Leaving in the next 30 days",
    ]);
    expect(opened()).toEqual([
      "getHomeDecisions",
      "getHomeDepartures",
      "getHomeTrend",
      "getPortalDashboardActivity",
      "getPortalDashboardCapacity",
    ]);
  });

  test("Accounts, who may not read approvals, neither sees nor loads them", async () => {
    answerWith({ ...FULL, getHomeTrend: INVOICE_TREND });
    const container = await mountHome("Accounts");
    expect(headings(container)).not.toContain("Waiting for your decision");
    expect(opened().includes("getHomeDecisions")).toBe(false);
  });
});

describe("Staff home states", () => {
  test("Loading holds each block's place and shows no zero", async () => {
    const container = await mountHome("Directors", { summary: null });
    expect(container.querySelectorAll("[data-home-loading]").length).toBeGreaterThanOrEqual(5);
    expect(headings(container)).toEqual([]);
    for (const block of container.querySelectorAll("[data-home-loading]")) {
      expect(block.textContent).toBe("");
    }
  });

  test("Finance draws nothing under a queue that may be empty until it has answered, then keeps it", async () => {
    const blank = {
      getHomeDecisions: undefined,
      getHomeOverdue: undefined,
      getHomeTrend: undefined,
    };
    answerWith({ ...FULL, ...blank });
    const container = await mountHome("Finance");
    const waiting = () =>
      [...container.querySelectorAll("[data-home-loading] output")].map((block) =>
        block.getAttribute("aria-label")
      );
    expect(waiting()).toEqual(["Loading overdue balances"]);
    expect(headings(container)).toEqual([]);
    await answerWith({ getHomeOverdue: { amount: 0, complete: true, rows: [], total: 0 } });
    expect(waiting()).toEqual(["Loading decisions"]);
    await answerWith({ getHomeDecisions: FULL.getHomeDecisions });
    expect(waiting()).toEqual(["Loading trend"]);
    expect(headings(container)).toContain("Totals");
    await answerWith({ getHomeOverdue: undefined });
    expect(headings(container)).toContain("Totals");
  });

  test("Finance reads one line while payments do not match, and none when all do", async () => {
    const line = (home) => home.querySelector('a[href="/portal/payment-review"]');
    answerWith({ ...FULL, waiting: { ids: ["a", "b", "c"], next: null } });
    const container = await mountHome("Finance");
    expect(line(container).textContent).toBe("3 payments do not match");
    await answerWith({ waiting: { ids: ["a"], next: { at: 1, created: 1, list: "finds" } } });
    expect(line(container).textContent).toBe("1+ payment does not match");
    // Nothing found so far is not the same as nothing there.
    await answerWith({ waiting: { ids: [], next: { at: 1, created: 1, list: "finds" } } });
    expect(line(container).textContent).toBe("Payments are still being looked at");
    await answerWith({ waiting: { ids: [], next: null } });
    expect(line(container)).toBeNull();
    expect((await mountHome("Directors")).textContent).not.toContain("not match");
  });

  test("An empty queue is one line without a heading, and the next block follows", async () => {
    answerWith({ ...FULL, getHomeDecisions: { complete: true, rows: [], total: 0 } });
    const container = await mountHome("Directors");
    expect(container.querySelector("[data-home-empty]").textContent).toBe(
      "No approvals are waiting."
    );
    expect(headings(container)[0]).toBe("Totals");
  });

  test("A count the server cut short is not shown as a total", async () => {
    answerWith({ ...FULL, getHomeDecisions: { complete: false, rows: [APPROVAL], total: 240 } });
    const container = await mountHome("Directors");
    expect(container.textContent).toContain("240+");
  });

  test("The note names only the totals that miss older records", async () => {
    const mountShort = (partialTotals) =>
      mountHome("Sales", {
        summary: { ...SUMMARY, partialTotals, totalsFromNewest: 240 },
      });
    const one = await mountShort(["proposalsSent"]);
    expect(one.textContent).toContain("Proposals sent counts only the newest 240 records");
    const unseen = await mountShort(["travellers"]);
    expect(unseen.textContent).not.toContain("only the newest");
    const whole = await mountHome("Sales");
    expect(whole.textContent).not.toContain("only the newest");
  });
});

describe("How old the figures are", () => {
  const dataAge = (container) => container.querySelector("header h2").nextElementSibling;
  const at = (generatedAt, fields = {}) => ({
    loading: false,
    summary: { ...SUMMARY, generatedAt, ...fields },
  });
  const now = () => new Date().toISOString();
  const SHORT = { partialTotals: ["proposalsSent"], totalsFromNewest: 240 };
  const DECEMBER = { from: "2026-12-01", to: "2026-12-21" };

  for (const role of ["Directors", "HR", "Sales", "Ticketing"]) {
    test(`${role}: goes unsaid while the data is fresh and whole, and keeps its place`, async () => {
      answerWith(FULL);
      const container = await mountHome(role, at(now()));
      expect(dataAge(container).textContent).toBe("");
      expect(dataAge(container).className).toContain("min-h-5");
      expect(container.textContent).not.toContain("Period: ");
    });
  }

  test("Is said with the period when the data is stale", async () => {
    answerWith(FULL);
    const stale = "2026-01-05T06:00:00.000Z";
    const container = await mountHome("Directors", at(stale));
    expect(dataAge(container).textContent).toBe(
      `Data as of ${formatDataAsOf(stale)} · Period: All time · refresh for latest`
    );
  });

  test("Is said when a total is cut or does not follow the period", async () => {
    answerWith(FULL);
    const cut = await mountHome("Sales", at(now(), SHORT));
    const outside = await mountHome("Directors", { ...at(now()), period: DECEMBER });
    for (const container of [cut, outside]) {
      expect(dataAge(container).textContent).toContain("Data as of");
      expect(dataAge(container).textContent).not.toContain("refresh for latest");
    }
    expect(cut.textContent).toContain("Period: All time. Proposals sent counts only the newest");
  });
});

/** Each figure of the totals by its label. */
const figures = (container) =>
  Object.fromEntries(
    [...container.querySelectorAll("[data-slot='portal-figure']")].map((cell) => {
      const [label, value] = [...cell.firstChild.children].map((part) => part.textContent);
      return [label, value];
    })
  );

describe("A group that leaves soon", () => {
  const ALL_DONE = { complete: true, rooming: 58, tickets: 58, travellers: 58, visas: 58 };
  const card = async (fields, role = "Operations") => {
    answerWith({
      ...FULL,
      getHomeDepartures: {
        complete: true,
        rows: [{ ...FULL.getHomeDepartures.rows[0], ...fields }],
        total: 1,
      },
    });
    const container = await mountHome(role);
    return [...container.querySelectorAll("section")]
      .find((section) => section.textContent.startsWith("Leaving"))
      .querySelector("ul > li");
  };
  const notes = (element) => [...element.querySelectorAll("li")].map((note) => note.textContent);

  test("Names only what is not done", async () => {
    const started = { ...ALL_DONE, rooming: 19, tickets: 8 };
    expect(notes(await card({ progress: started }))).toEqual([
      "39 of 58 without a room",
      "50 of 58 tickets to issue",
    ]);
    expect(notes(await card({ progress: { ...ALL_DONE, visas: 57 } }))).toEqual([
      "1 of 58 visas to approve",
    ]);
  });

  test("Has one green line when all is done, and says when the count was cut", async () => {
    const done = await card({ progress: ALL_DONE });
    expect(notes(done)).toEqual(["Visas, rooms and tickets done"]);
    expect(done.querySelector("li").className).toContain("text-portal-success");
    const cut = { ...ALL_DONE, complete: false };
    expect(notes(await card({ progress: cut }))).toEqual([
      "Visas, rooms and tickets done for the first 58",
    ]);
    expect(notes(await card({ progress: { ...cut, visas: 0 } }))).toEqual([
      "58+ of 58+ visas to approve",
    ]);
  });

  test("Is amber without travellers, and silent for a person who may not read them", async () => {
    const empty = await card({ progress: { ...ALL_DONE, travellers: 0 } });
    expect(notes(empty)).toEqual(["No travellers added yet"]);
    expect(empty.querySelector("li").className).toContain("text-portal-attention");
    expect(notes(await card({ progress: null }))).toEqual([]);
  });

  test("Shortens the place, and names the tour manager only when there is none", async () => {
    const named = await card({
      destination: "Kochi, Munnar & Kumarakom, Kerala",
      tourManagerName: "Omkar Sawant",
    });
    const place = named.querySelector('[title="Kochi, Munnar & Kumarakom, Kerala"]');
    expect(place.textContent).toBe("Kochi +2");
    expect(place.parentElement.textContent).toStartWith("JC-044 · Kochi +2");
    expect(place.parentElement.textContent).toEndWith(" · 320 pax");
    expect(named.textContent).not.toContain("manager");
    expect((await card({})).textContent).toContain("No tour manager yet");
  });
});

describe("The remark under a total", () => {
  test("Is an arrow and a number, with the whole sentence in its title and for a screen reader", async () => {
    answerWith(FULL);
    const metricTrends = {
      activeQueries: { delta: 37, direction: "up" },
      confirmedJobs: { delta: 0, direction: "flat" },
      proposalsSent: { delta: 9, direction: "down" },
    };
    const container = await mountHome("Directors", { summary: { ...SUMMARY, metricTrends } });
    const remark = (label) => {
      const cell = [...container.querySelectorAll("[data-slot='portal-figure']")].find(
        (figure) => figure.firstChild.firstChild.textContent === label
      );
      const [shown, heard] = cell.firstChild.lastChild.children;
      expect(shown.getAttribute("aria-hidden")).toBe("true");
      expect(shown.title).toBe(heard.textContent);
      return [shown.querySelector("svg")?.getAttribute("class"), shown.textContent, shown.title];
    };
    expect(remark("Active queries")).toEqual([
      expect.stringContaining("arrow-up"),
      "37",
      "Up 37 on the 30 days before",
    ]);
    expect(remark("Proposals sent")).toEqual([
      expect.stringContaining("arrow-down"),
      "9",
      "Down 9 on the 30 days before",
    ]);
    expect(remark("Confirmed jobs").slice(1)).toEqual(["No change", "Same as the 30 days before"]);
    expect(remark("Outstanding").slice(1)).toEqual([
      "38 unpaid invoices",
      "INR 35,62,26,400 on 38 unpaid invoices",
    ]);
  });
});

describe("One number on one page", () => {
  for (const role of ["Directors", "Operations Head"]) {
    test(`${role}: the departures total is the one above the list`, async () => {
      answerWith(FULL);
      const container = await mountHome(role);
      expect(figures(container)["Departures in 30 days"]).toBe("1");
      const list = [...container.querySelectorAll("h2")].find((heading) =>
        heading.textContent.startsWith("Leaving in the next 30 days")
      );
      expect(list.lastChild.textContent).toBe("1");
    });
  }

  describe("The totals name the chosen period in their heading", () => {
    const IN_INDIA = indiaCalendarDate(Date.now());
    for (const [name, period, heading] of [
      ["All time", { from: null, to: null }, "Totals"],
      ["30d", { from: shiftCalendarDate(IN_INDIA, -30), to: IN_INDIA }, "Totals, last 30 days"],
      ["two dates", { from: "2025-12-01", to: "2025-12-20" }, "Totals, 1 – 20 Dec 2025"],
      ["one day", { from: "2025-12-20", to: "2025-12-20" }, "Totals, 20 Dec 2025"],
      ["only From", { from: "2025-12-01", to: null }, "Totals, from 1 Dec 2025"],
      ["only To", { from: null, to: "2025-12-20" }, "Totals, until 20 Dec 2025"],
      ["dates that are not applied", { from: "2025-12-20", to: "2025-12-01" }, "Totals"],
    ]) {
      test(name, async () => {
        answerWith(FULL);
        const container = await mountHome("Directors", { period });
        expect(headings(container).filter((text) => text.startsWith("Totals"))).toEqual([heading]);
      });
    }
  });

  test("A period says which total it does not touch", async () => {
    answerWith(FULL);
    const container = await mountHome("Directors", {
      period: { from: "2026-12-01", to: "2026-12-21" },
    });
    expect(container.textContent).toContain("Departures in 30 days does not depend on the period");
    expect((await mountHome("Directors")).textContent).not.toContain("depend on the period");
  });

  test("The queues are never called clear while an order waits for its Job Card", async () => {
    answerWith({ ...FULL, getHomeTrend: INVOICE_TREND });
    const waiting = (metrics, partialTotals = []) =>
      mountHome("Accounts", {
        summary: {
          ...SUMMARY,
          metrics: { ...SUMMARY.metrics, pendingApprovals: 0, ...metrics },
          partialTotals,
        },
      });
    const clear = "Your follow-up queues are clear.";
    expect((await waiting({ jobCardsPending: 0 })).textContent).toContain(clear);
    const three = await waiting({ jobCardsPending: 3 });
    expect(three.textContent).not.toContain(clear);
    expect(three.textContent).toContain("Job Cards Pending3");
    const cut = await waiting({ jobCardsPending: 100 }, ["jobCardsPending"]);
    expect(cut.textContent).toContain("Job Cards Pending100+");
  });

  test("Open queries and team workload say when older records are left out", async () => {
    answerWith({ ...FULL, getHomeQueries: { ...FULL.getHomeQueries, complete: false } });
    expect((await mountHome("Sales")).textContent).toContain(
      "Some are left out, so the counts are low."
    );
    const capacity = [
      { averageLoad: 3, load: 6, role: "Sales", severity: "normal", staffCount: 2 },
    ];
    answerWith({ ...FULL, getPortalDashboardCapacity: { capacity, fromNewest: 240, myTeam: [] } });
    expect((await mountHome("Directors")).textContent).toContain(
      "counting only the newest 240 queries and the newest 240 job cards"
    );
  });
});

describe("Three rows and the way to the rest", () => {
  const copies = (row, length = 5) =>
    Array.from({ length }, (_, index) => ({ ...row, id: `${row.id}-${index}` }));
  const listed = (total, row) => ({ complete: true, rows: copies(row), total });
  const FIVE = {
    ...FULL,
    getHomeDecisions: listed(40, APPROVAL),
    getHomeDepartures: listed(23, FULL.getHomeDepartures.rows[0]),
    getHomeLeave: { ...FULL.getHomeLeave, pending: { ...listed(11, LEAVE), decidable: 11 } },
    getHomeOverdue: { ...FULL.getHomeOverdue, ...listed(24, FULL.getHomeOverdue.rows[0]) },
    getHomeQueries: {
      ...FULL.getHomeQueries,
      needs: copies({}).map(({ id }) => ({
        query: { ...FULL.getHomeQueries.needs[0].query, id },
        reason: "costing",
        since: null,
      })),
      needsTotal: 37,
    },
    getHomeTrend: INVOICE_TREND,
  };
  const block = (container, title) =>
    [...container.querySelectorAll("section")].find((section) =>
      section.querySelector("h2").textContent.startsWith(title)
    );
  const more = (section) => section.querySelector("h2").nextElementSibling;
  const said = (element) => element.textContent.replaceAll("\u00a0", " ");

  for (const [role, title, count, all, href] of [
    ["Directors", "Waiting for your decision", "40", "pending approvals", "/portal/approvals"],
    ["HR", "Leave waiting for a decision", "11", "pending leave", "/portal/employees-on-leave"],
    ["Finance", "Overdue balances", "24", "overdue invoices", "/portal/finance?f_show=overdue"],
    [
      "Sales",
      "Your queries that need you",
      "37",
      "queries that need you",
      "/portal/queries?f_show=needsYou",
    ],
    [
      "Contracting",
      "To cost or send",
      "37",
      "queries to cost or send",
      "/portal/contracting?f_show=toCost",
    ],
  ]) {
    test(`${role}: ${title}`, async () => {
      answerWith(FIVE);
      const section = block(await mountHome(role), title);
      expect(section.querySelector("h2").lastChild.textContent).toBe(count);
      expect(section.querySelector("ul").children).toHaveLength(3);
      expect(said(more(section))).toBe(`See all ${all}`);
      expect(more(section).getAttribute("href")).toStartWith(href);
    });
  }

  describe("Leaving in the next 30 days", () => {
    const TITLE = "Leaving in the next 30 days";
    const departures = (sent, total, complete = true) => ({
      ...FULL,
      getHomeDepartures: {
        complete,
        rows: copies(FULL.getHomeDepartures.rows[0], sent),
        total,
      },
    });
    const cards = (section) => section.querySelector("ul").children.length;
    const head = (section) => said(more(section));
    const fold = (section) => section.querySelector("button[aria-expanded]");

    for (const role of ["Directors", "Operations Head", "Ticketing"]) {
      test(`${role}: the rest opens in place, and the button keeps the focus`, async () => {
        answerWith(departures(5, 5));
        const section = block(await mountHome(role), TITLE);
        const button = fold(section);
        expect([cards(section), head(section)]).toEqual([3, "Show 2 moreSee all departures"]);
        const page = section.querySelector('a[href^="/portal/job-cards"]');
        expect(page.getAttribute("href")).toBe("/portal/job-cards?f_show=departing");
        button.focus();
        await press(button);
        expect([cards(section), button.textContent]).toEqual([5, "Show fewer"]);
        expect(button.getAttribute("aria-expanded")).toBe("true");
        expect(document.activeElement).toBe(button);
        await press(button);
        expect([cards(section), button.textContent]).toEqual([3, "Show 2 more"]);
      });
    }

    test("With more than the server sends it says how many are shown", async () => {
      answerWith(departures(6, 9));
      const section = block(await mountHome("Directors"), TITLE);
      expect(head(section)).toBe("3 of 9 shownShow 3 moreSee all departures");
      await press(fold(section));
      expect(cards(section)).toBe(6);
      expect(head(section)).toBe("6 of 9 shownShow fewerSee all departures");
    });

    test("A count that was cut says so, and three or fewer need no button", async () => {
      answerWith(departures(3, 3, false));
      const cut = block(await mountHome("Directors"), TITLE);
      expect(head(cut)).toBe("3 of 3+ shownSee all departures");
      expect(fold(cut)).toBeNull();
      answerWith(departures(3, 3));
      expect(head(block(await mountHome("Directors"), TITLE))).toBe("See all departures");
    });
  });

  const tickets = (length) =>
    copies({ entityType: "ticket", label: "Ticket", type: "ticketing" }, length).map((item) => ({
      ...item,
      entityId: item.id,
    }));

  test("Follow-ups say how many there are, with a plus sign when the server's list is full", async () => {
    answerWith(FULL);
    const count = async (role, urgentActions, items = []) => {
      const summary = { ...SUMMARY, ownedWorkSla: { items }, urgentActions };
      const section = block(await mountHome(role, { summary }), "Also needs attention");
      return section.querySelector("h2").lastChild.textContent;
    };
    expect(await count("Ticketing", tickets(2))).toBe("2");
    expect(await count("Ticketing", tickets(7))).toBe("7");
    expect(await count("Ticketing", tickets(8))).toBe("8+");
    // Approvals have a block of their own on this home, and still took places in the list.
    const approvals = copies({ entityType: "approval", type: "approvals" }, 6);
    expect(await count("Directors", [...approvals, ...tickets(2)])).toBe("2+");
    const assignments = copies({ entityType: "query", label: "Assign" }).map((item) => ({
      ...item,
      entityId: `query-${item.id}`,
    }));
    expect(await count("Directors", [], assignments)).toBe("5+");
  });

  test("Follow-ups have no page that holds them all, so the rest opens in place", async () => {
    answerWith(FULL);
    const container = await mountHome("Ticketing", {
      summary: { ...SUMMARY, urgentActions: tickets(5) },
    });
    const section = block(container, "Also needs attention");
    const rows = () => section.querySelector("ul").children.length;
    const button = more(section);
    expect([rows(), said(button), button.getAttribute("aria-expanded")]).toEqual([
      3,
      "See all follow-ups",
      "false",
    ]);
    await press(button);
    expect([rows(), said(button), button.getAttribute("aria-expanded")]).toEqual([
      5,
      "See fewer follow-ups",
      "true",
    ]);
    await press(button);
    expect(rows()).toBe(3);
  });
});

/** The names of the waiting things that are drawn dimmed. */
const dimmed = (container) =>
  [...container.querySelectorAll("li.portal-saving")].map(
    (row) => row.querySelector("a").textContent
  );

describe("Decisions on the spot", () => {
  test("Approve saves once per request, however often it is pressed", async () => {
    answerWith(FULL);
    const calls = [];
    const held = Promise.withResolvers();
    const container = await mountHome("Directors", {
      decideApproval: (args) => {
        calls.push(args);
        return held.promise;
      },
    });
    const approve = buttonNamed(container, "Approve APR-0216");
    await press(approve);
    await press(approve);
    expect(calls).toEqual([{ approvalId: "approval-1", status: "Approved" }]);
    const saving = buttonNamed(container, "Saving APR-0216");
    expect(saving.disabled).toBe(true);
    expect(saving.textContent).toBe("Saving…");
    expect(saving.querySelector("[data-label]").dataset.label).toBe("Approve");
    const details = await menuEntry(container, "APR-0216", "Request Details for APR-0216");
    const reject = await menuEntry(container, "APR-0216", "Reject APR-0216");
    expect([details.disabled, reject.disabled]).toEqual([true, true]);
    expect(dimmed(container)).toEqual([APPROVAL.summary]);
    await act(async () => held.resolve());
    expect(dimmed(container)).toEqual([]);
    expect(buttonNamed(container, "Approve APR-0216").disabled).toBe(false);
  });

  test("Rejecting opens the same confirmation as the Approvals page", async () => {
    answerWith(FULL);
    const modals = [];
    const container = await mountHome("Directors", { openModal: (...args) => modals.push(args) });
    await press(await menuEntry(container, "APR-0216", "Reject APR-0216"));
    await press(await menuEntry(container, "APR-0216", "Request Details for APR-0216"));
    const request = {
      _decidedRequest: "APR-0216 · Transport expense · Asha · USD 14,990",
      approvalId: "approval-1",
      decisionNote: "",
    };
    expect(modals).toEqual([
      ["approvalDecide", { ...request, approvalStatus: "Rejected" }],
      ["approvalDecide", { ...request, approvalStatus: "Needs Info" }],
    ]);
  });

  /** What a sighted person reads: without the parts only a screen reader gets. */
  const seen = (element) => {
    const copy = element.cloneNode(true);
    for (const hidden of copy.querySelectorAll(".sr-only, .invisible")) {
      hidden.remove();
    }
    return copy.textContent;
  };
  const rowOf = (container, title) =>
    [...container.querySelectorAll("section li")].find((row) => row.textContent.includes(title));

  test("An approval says each thing once: what for, who asked, how much and how long", async () => {
    const today = new Date();
    // Noon in India, 117 dates before the viewer's own: the same count at any hour, in any time zone.
    const createdAt = new Date(
      Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() - 117, 6, 30)
    ).toISOString();
    const summary = "Transport expense for 14,990";
    answerWith({
      ...FULL,
      getHomeDecisions: { complete: true, rows: [{ ...APPROVAL, createdAt, summary }], total: 1 },
    });
    const row = rowOf(await mountHome("HR"), "Transport expense");
    expect(seen(row)).toBe("Transport expenseAshaUSD 14,990117 days");
    expect(row.querySelector(".sr-only").textContent).toBe("Waiting 117 days");
    expect(row.querySelector("[title]").title).toBe("Waiting 117 days");
  });

  test("The Job Card number is a link only for a person who may open that Job Card", async () => {
    const decisions = (jobCard) => ({
      ...FULL,
      getHomeDecisions: { complete: true, rows: [{ ...APPROVAL, jobCard }], total: 1 },
    });
    const code = "JC/IG/035/26-27";
    const facts = async (jobCard) => {
      answerWith(decisions(jobCard));
      const row = rowOf(await mountHome("Directors"), "Transport expense");
      return row.querySelector("a").nextElementSibling;
    };
    const open = await facts({ code, id: "job-7" });
    expect(open.textContent).toBe(`${code} · Asha`);
    expect(open.querySelector("a").getAttribute("href")).toBe("/portal/job-cards/job-7");
    const closed = await facts({ code });
    expect(closed.textContent).toBe(`${code} · Asha`);
    expect(closed.querySelector("a")).toBeNull();
    expect((await facts({ code: "Office" })).textContent).toBe("Office · Asha");
    // The Approvals page says "No access" to this person: no number, and no other word about it.
    expect((await facts(undefined)).textContent).toBe("Asha");
  });

  test("A query's place is short, with its whole name behind it", async () => {
    const [need] = FULL.getHomeQueries.needs;
    const query = { ...need.query, destination: "Hanoi & Ha Long Bay, Vietnam" };
    answerWith({
      ...FULL,
      getHomeQueries: { ...FULL.getHomeQueries, needs: [{ ...need, query }], needsTotal: 1 },
    });
    const facts = rowOf(await mountHome("Sales"), "Acme").querySelector("p");
    expect(seen(facts)).toBe("Q-1 · Hanoi +2 · 40 pax · Proposal sent: Sales Decision needed");
    expect(facts.querySelector("[title]").title).toBe("Hanoi & Ha Long Bay, Vietnam");
  });

  test("Leave says its days short, with the whole dates behind them", async () => {
    const leave = { ...LEAVE, endDate: "2024-02-25", startDate: "2024-02-20" };
    answerWith({ ...FULL, getHomeLeave: homeLeave([leave]) });
    const row = rowOf(await mountHome("HR"), "Asha Nair");
    expect(seen(row)).toContain("20 – 25 Feb 2024 · 6 days");
    expect(row.querySelector("a").getAttribute("href")).toBe(
      `/portal/employees-on-leave?open=leave&id=${LEAVE.id}`
    );
    expect(row.querySelector('[title="20/02/2024 – 25/02/2024"]')).not.toBeNull();
    expect(
      [...row.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"))
    ).toEqual(["Approve (HR) for Asha Nair", "More actions for leave of Asha Nair"]);
  });

  test("The approval behind an open form is dimmed while the form saves", async () => {
    answerWith(FULL);
    const container = await mountHome("Directors", { formSavingRowId: "approval-1" });
    expect(dimmed(container)).toEqual([APPROVAL.summary]);
  });

  test("HR may read approvals but not decide them, so no button appears", async () => {
    answerWith(FULL);
    const container = await mountHome("HR");
    expect(headings(container)).toEqual([
      "Leave waiting for a decision",
      "Approvals waiting",
      "Away this week",
    ]);
    expect(opened()).toEqual(["getHomeDecisions", "getHomeLeave"]);
    expect(buttonNamed(container, "Approve APR-0216")).toBeUndefined();
  });

  test("HR decides leave with the Leave page's words, once per request", async () => {
    answerWith(FULL);
    const calls = [];
    const held = Promise.withResolvers();
    const container = await mountHome("HR", {
      decideLeave: (args) => {
        calls.push(args);
        return held.promise;
      },
    });
    const approve = buttonNamed(container, "Approve (HR) for Asha Nair");
    expect(approve.textContent).toBe("Approve (HR)");
    expect(buttonNamed(container, "More actions for leave of Bala Iyer")).toBeUndefined();
    const waits = rowOf(container, "Bala Iyer").querySelector(
      '[title="Waiting for head approval (Rohan Head)"]'
    );
    expect(waits.textContent).toBe("Waits for Rohan H.");
    // A finger cannot hover, so a touch screen shows the whole sentence.
    expect(waits.parentElement.className).toContain("pointer-coarse:hidden");
    expect(waits.parentElement.nextElementSibling.textContent).toBe(waits.title);
    await press(approve);
    await press(approve);
    await press(await menuEntry(container, "leave of Asha Nair", "Reject for Asha Nair"));
    expect(calls).toEqual([{ leaveId: "leave-1", status: "Approved" }]);
    expect(dimmed(container)).toEqual(["Asha Nair"]);
    await act(async () => held.resolve());
    await until(() => document.body.textContent.includes("Approval recorded for Asha Nair"));
    expect(document.body.textContent).toContain("Approval recorded for Asha Nair");
    expect(dimmed(container)).toEqual([]);
  });

  const decideThenShow = async (rows) => {
    answerWith(FULL);
    const container = await mountHome("HR");
    await press(await menuEntry(container, "leave of Asha Nair", "Reject for Asha Nair"));
    // The browser takes focus off a button that is disabled or gone; jsdom leaves it there.
    document.activeElement.blur();
    answerWith({ getHomeLeave: homeLeave(rows) });
    return container;
  };

  const NEXT_APPROVAL = { ...APPROVAL, id: "approval-2", requestCode: "APR-0217" };
  const decisions = (rows) => ({
    getHomeDecisions: { complete: true, rows, total: rows.length },
  });
  const noneWaiting = "No approvals are waiting.";

  test("After the last approval, focus is on the empty line", async () => {
    answerWith({ ...FULL, ...decisions([APPROVAL]) });
    const container = await mountHome("Directors");
    await press(buttonNamed(container, "Approve APR-0216"));
    // The answer comes a moment after the save, when the focus already is on the heading.
    expect(document.activeElement.textContent).toContain("Waiting for your decision");
    answerWith(decisions([]));
    expect(document.activeElement.textContent).toBe(noneWaiting);
  });

  test("After the last approval is rejected in the dialog, focus is on the empty line", async () => {
    answerWith({ ...FULL, ...decisions([APPROVAL]) });
    const container = await mountHome("Directors", { formSavingRowId: "approval-1" });
    const dialog = document.createElement("button");
    document.body.append(dialog);
    dialog.focus();
    answerWith(decisions([]));
    expect(container.textContent).toContain(noneWaiting);
    expect(document.activeElement).toBe(dialog);
    // The dialog closes after the row has gone.
    dialog.remove();
    await until(() => document.activeElement !== document.body);
    expect(document.activeElement.textContent).toBe(noneWaiting);
  });

  test("Somebody else's decision moves no focus, also after an own one that failed or is done", async () => {
    answerWith({ ...FULL, ...decisions([APPROVAL, NEXT_APPROVAL]) });
    const container = await mountHome("Directors", {
      decideApproval: ({ approvalId }) =>
        approvalId === "approval-1" ? undefined : Promise.reject(new Error("Refused")),
    });
    const quiet = async (rows) => {
      document.activeElement.blur();
      answerWith(decisions(rows));
      await aMoment();
      return document.activeElement === document.body;
    };
    await press(buttonNamed(container, "Approve APR-0216"));
    answerWith(decisions([NEXT_APPROVAL]));
    await press(buttonNamed(container, "Approve APR-0217"));
    await until(() => !buttonNamed(container, "Approve APR-0217")?.disabled);
    await aMoment();
    expect(await quiet([])).toBe(true);
    expect(container.textContent).toContain(noneWaiting);
  });

  test("After a leave decision, focus stays in the block", async () => {
    await decideThenShow([LEAVE_LATER]);
    expect(document.activeElement.textContent).toContain("Leave waiting for a decision");
  });

  test("After the last leave decision, focus is on the empty line", async () => {
    await decideThenShow([]);
    expect(document.activeElement.textContent).toBe("No leave is waiting for a decision.");
  });

  test("After an approval that only moves the request on, focus stays in the block", async () => {
    await decideThenShow([{ ...LEAVE, canApproveFinal: true, canApproveHr: false }]);
    expect(document.activeElement.textContent).toContain("Leave waiting for a decision");
  });

  test("HR with nothing waiting reads one calm line for each block", async () => {
    answerWith({
      ...FULL,
      getHomeDecisions: { complete: true, rows: [], total: 0 },
      getHomeLeave: homeLeave([]),
    });
    const container = await mountHome("HR");
    expect(headings(container)).toEqual([]);
    expect(
      [...container.querySelectorAll("[data-home-empty]")].map((line) => line.textContent)
    ).toEqual([
      "No leave is waiting for a decision.",
      "No approvals are waiting.",
      "No one is on approved leave this week.",
    ]);
  });

  test("Sales takes a Sales Decision and hands a query to Contracting", async () => {
    answerWith(FULL);
    const modals = [];
    const submitted = [];
    const container = await mountHome("Sales", {
      openModal: (...args) => modals.push(args),
      submitToContracting: (args) => submitted.push(args),
    });
    await press(buttonNamed(container, "Sales Decision for Q-1"));
    await press(buttonNamed(container, "Submit Q-2 to Contracting"));
    expect(modals[0][0]).toBe("salesDecision");
    expect(modals[0][1].queryId).toBe("query-1");
    expect(submitted).toEqual([{ queryId: "query-2" }]);
  });

  test("Someone who may only read queries gets the list without actions", async () => {
    answerWith(FULL);
    const container = await mountHome("Sales", {
      permissions: [P.VIEW_DASHBOARD, P.VIEW_QUERIES],
    });
    expect(headings(container)[0]).toBe("Your queries that need you");
    expect(buttonNamed(container, "Sales Decision for Q-1")).toBeUndefined();
  });
});

const failedLines = (container) =>
  [...container.querySelectorAll("[data-home-failed] [role='status']")].map(
    (line) => line.textContent
  );
const skeletons = (container) =>
  [...container.querySelectorAll("[data-home-loading] output")].map((block) =>
    block.getAttribute("aria-label")
  );
const refused = () => new Error("Function execution timed out (maximum duration: 1s)");
const LIVE = {
  ...FULL,
  getPortalDashboardActivity: [
    {
      action: "created",
      actorName: "Asha",
      createdAt: "2026-12-01T06:00:00.000Z",
      entityId: "query-1",
      entityType: "query",
      id: "activity-1",
      message: "Query Q-1 created",
    },
  ],
  getPortalDashboardCapacity: {
    capacity: [{ averageLoad: 3, load: 6, role: "Sales", severity: "normal", staffCount: 2 }],
    myTeam: [],
  },
  getPortalSummary: SUMMARY,
};

/** Every read of the home, with one role that opens it and the lines its blocks show. */
const FAILURES = [
  [
    "getPortalSummary",
    "Sales",
    [
      "Totals could not be loaded.",
      "Pipeline could not be loaded.",
      "Follow-ups could not be loaded.",
    ],
  ],
  [
    "getHomeQueries",
    "Sales",
    ["Your queries could not be loaded.", "Query totals could not be loaded."],
  ],
  ["getHomeTrend", "Sales", ["Trend could not be loaded."]],
  ["getHomeDecisions", "Directors", ["Decisions could not be loaded."]],
  ["getHomeDepartures", "Directors", ["Departures could not be loaded."]],
  ["getPortalDashboardActivity", "Directors", ["Recent changes could not be loaded."]],
  [
    "getPortalDashboardCapacity",
    "Directors",
    ["Your team could not be loaded.", "Team workload could not be loaded."],
  ],
  ["getHomeOverdue", "Finance", ["Overdue balances could not be loaded."]],
  [
    "getHomeLeave",
    "HR",
    ["Leave requests could not be loaded.", "Who is away could not be loaded."],
  ],
];

describe("One read that fails", () => {
  for (const [name, role, lines] of FAILURES) {
    test(`${name}: only its blocks say so, and one press brings them all back`, async () => {
      answerWith(LIVE);
      const whole = headings(await mountHome(role, { live: true }));
      convex = fakeConvex();
      answerWith({ ...LIVE, [name]: refused() });
      const container = await mountHome(role, { live: true });
      expect(new Set(failedLines(container))).toEqual(new Set(lines));
      expect(headings(container).length).toBeLessThan(whole.length);
      expect(container.querySelector("header h2").textContent).toContain("Meenakshi");
      const before = convex.asked.length;

      const again = buttonNamed(container, "Try again");
      again.focus();
      await press(again);
      expect(convex.asked.slice(before)).toEqual([name]);
      expect(convex.watched().filter((watched) => watched === name)).toEqual([name]);
      expect(failedLines(container)).toEqual([]);
      const place = document.activeElement;
      expect(container.contains(place)).toBe(true);

      answerWith({ [name]: LIVE[name] });
      expect(headings(container)).toEqual(whole);
      expect(skeletons(container)).toEqual([]);
      expect(document.activeElement).toBe(place);
    });
  }

  test("The rest of the home works while the totals are missing", async () => {
    answerWith({ ...LIVE, getPortalSummary: refused() });
    const modals = [];
    const container = await mountHome("Sales", {
      live: true,
      openModal: (...args) => modals.push(args),
    });
    expect(headings(container)).toEqual([
      "Your queries that need you",
      "Confirmed orders, last six months",
      "Your open queries",
    ]);
    await press(buttonNamed(container, "Create query"));
    await press(buttonNamed(container, "Sales Decision for Q-1"));
    expect(modals.map(([kind]) => kind)).toEqual(["query", "salesDecision"]);
  });

  test("The totals read of the workspace says that a total is cut, above the page and beside it", async () => {
    const cut = {
      ...SUMMARY,
      generatedAt: new Date().toISOString(),
      partialTotals: ["proposalsSent"],
      totalsFromNewest: 240,
    };
    answerWith({ ...LIVE, getPortalSummary: cut });
    const container = await mountHome("Sales", { live: true });
    expect(container.querySelector("header").textContent).toContain("Data as of");
    expect(container.textContent).toContain("Proposals sent counts only the newest 240 records");
  });

  test("Without the departures list, their total is the summary's own, not a place that waits", async () => {
    const period = { from: "2026-12-01", to: "2026-12-21" };
    const generatedAt = new Date().toISOString();
    answerWith({
      ...LIVE,
      getHomeDepartures: refused(),
      getPortalSummary: { ...SUMMARY, generatedAt },
    });
    const container = await mountHome("Directors", { live: true, period });
    expect(figures(container)["Departures in 30 days"]).toBe("5");
    expect(container.textContent).not.toContain("does not depend on the period");
    expect(container.querySelector("header").textContent).not.toContain("Data as of");
  });

  test("While it asks again the usual skeleton stands there, and a second failure says so again", async () => {
    answerWith({ ...LIVE, getHomeTrend: refused() });
    const container = await mountHome("Sales", { live: true });
    await press(buttonNamed(container, "Try again"));
    expect(skeletons(container)).toEqual(["Loading trend"]);
    answerWith({ getHomeTrend: refused() });
    expect(failedLines(container)).toEqual(["Trend could not be loaded."]);
    await press(buttonNamed(container, "Try again"));
    answerWith({ getHomeTrend: LIVE.getHomeTrend });
    expect(headings(container)).toContain("Confirmed orders, last six months");
  });

  test("An update that fails leaves the figures that were there, and the next one replaces them", async () => {
    answerWith(LIVE);
    const container = await mountHome("Sales", { live: true });
    const shown = figures(container);
    answerWith({ getHomeQueries: refused(), getPortalSummary: refused() });
    expect(failedLines(container)).toEqual([]);
    expect(figures(container)).toEqual(shown);
    answerWith({
      getPortalSummary: { ...SUMMARY, metrics: { ...SUMMARY.metrics, activeQueries: 61 } },
    });
    expect(figures(container)).not.toEqual(shown);
  });

  test("A new role takes the old role's blocks and reads away, also those that failed", async () => {
    answerWith({ ...LIVE, getHomeDecisions: refused() });
    const container = await mountHome("Directors", { live: true });
    expect(failedLines(container)).toEqual(["Decisions could not be loaded."]);
    const [{ root }] = mounted;
    const permissions = ROLE_PERMISSIONS.Sales;
    await act(async () =>
      root.render(
        <PortalToastProvider>
          <LiveHome
            access={{ name: "Meenakshi Rao", permissions, roles: ["Sales"] }}
            dateRange={{ from: null, to: null }}
            decideApproval={noop}
            decideLeave={noop}
            has={(permission) => permissions.includes(permission)}
            openModal={noop}
            setDateRange={noop}
            submitToContracting={noop}
          />
        </PortalToastProvider>
      )
    );
    expect(failedLines(container)).toEqual([]);
    expect(convex.watched()).toEqual([
      "getHomeQueries",
      "getHomeTrend",
      "getPortalMetricCoverage",
      "getPortalSummary",
    ]);
    expect(headings(container)).not.toContain("Decisions");
    expect(headings(container)).not.toContain("Departures");
  });

  test("A coverage read that fails only leaves its notice out", async () => {
    answerWith({ ...LIVE, getPortalMetricCoverage: refused() });
    const container = await mountHome("Sales", { live: true });
    expect(failedLines(container)).toEqual([]);
    expect(headings(container)).toContain("Totals");
  });

  test("Each read is subscribed once", async () => {
    answerWith(LIVE);
    await mountHome("Directors", { live: true });
    expect(convex.asked).toHaveLength(new Set(convex.asked).size);
    expect(convex.watched()).toEqual(opened());
  });

  test("Due soon does not wait for a block that could not be loaded", async () => {
    let reads = 0;
    openDueSoonPage("/portal", null);
    const hide = showDueSoon({
      day: "2026-12-05",
      read: () => {
        reads += 1;
        return new Promise(noop);
      },
      viewer: "bala",
    });
    answerWith({ ...LIVE, getHomeTrend: refused(), getPortalSummary: refused() });
    await mountHome("Sales", { live: true });
    await aMoment();
    expect(reads).toBe(1);
    hide();
    closeDueSoonPage();
  });
});
