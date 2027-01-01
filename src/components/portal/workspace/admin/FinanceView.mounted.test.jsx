import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";

const noop = () => undefined;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/finance",
});

let FinanceView;
let PortalToastProvider;
let RecordDrawerContext;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const key of [
    "document",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "PointerEvent",
    "KeyboardEvent",
    "MutationObserver",
  ]) {
    globalThis[key] = dom.window[key];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  [{ PortalToastProvider }, { RecordDrawerContext }, { FinanceView }] = await Promise.all([
    import("@/components/portal/PortalToast"),
    import("@/components/portal/record/recordDrawerContext"),
    import("./FinanceView"),
  ]);
});

let unmount = noop;
afterEach(async () => {
  await unmount();
  window.localStorage.clear();
});
afterAll(() => dom.window.close());

const loadPnl = mock(noop);
const loadOutstanding = mock(noop);
const loadInvoices = mock(noop);
const overview = {
  aggregateCoverage: { complete: true },
  fundProjections: {
    advancePipeline: 3500,
    expectedCollections: 1000,
    pendingExpenseApprovals: 250,
    pendingReimbursements: 125,
  },
  outstanding: [
    {
      clientName: "Acme Group",
      dueAmount: 1000,
      dueDate: "2026-07-14",
      id: "inv-1",
      jobCode: "JC-0001-NS",
      status: "Overdue",
    },
  ],
  outstandingPagination: { canLoadMore: true, loadMore: loadOutstanding },
  pnl: [
    {
      clientName: "Acme Group",
      expense: 1000,
      id: "job-1",
      jobCode: "JC-0001-NS",
      marginPercent: 80,
      profit: 4000,
      revenue: 5000,
    },
  ],
  pnlPagination: { canLoadMore: true, loadMore: loadPnl },
  summary: { approvedExpenses: 1000, clientOutstanding: 1000, totalRevenue: 5000 },
};
const invoice = {
  balanceAmount: 1000,
  clientName: "Acme Group",
  dueDate: "2026-07-14",
  expectedAmount: 5000,
  id: "inv-1",
  invoiceNumber: "INV-001",
  jobCardId: "job-1",
  jobCode: "JC-0001-NS",
  receivedAmount: 4000,
  status: "Part Paid",
};

async function mount({
  address = "",
  drawer = { current: null, openRecord: noop },
  permissions = [P.VIEW_FINANCE, P.MANAGE_FINANCE],
  ...first
} = {}) {
  const searchParams = new URLSearchParams(address);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const draw = (props) =>
    act(async () =>
      root.render(
        <SearchParamsContext.Provider value={searchParams}>
          <PortalToastProvider>
            <RecordDrawerContext value={drawer}>
              <FinanceView
                deleteItem={noop}
                has={(permission) => permissions.includes(permission)}
                invoicePagination={{ canLoadMore: true, loadedCount: 50, loadMore: loadInvoices }}
                openModal={noop}
                overview={overview}
                removeInvoice={noop}
                rows={[invoice]}
                {...first}
                {...props}
              />
            </RecordDrawerContext>
          </PortalToastProvider>
        </SearchParamsContext.Provider>
      )
    );
  await draw({});
  unmount = async () => {
    await act(async () => root.unmount());
    container.remove();
    unmount = noop;
  };
  const tabs = () => [...container.querySelectorAll('[role="tab"]')];
  return {
    choose: (label) =>
      act(async () =>
        tabs()
          .find((tab) => tab.textContent === label)
          .click()
      ),
    container,
    draw,
    loadMore: () => {
      const buttons = [...container.querySelectorAll("button")].filter(
        (button) => button.textContent === "Load more records"
      );
      expect(buttons).toHaveLength(1);
      act(() => buttons[0].click());
    },
    selected: () => tabs().find((tab) => tab.getAttribute("aria-selected") === "true").textContent,
    table: () => container.querySelector("table"),
  };
}

describe("Finance", () => {
  test("totals stand above what is owed", async () => {
    const { container, selected, table } = await mount();
    expect(container.querySelector('[aria-label="Finance totals"]').textContent).toBe(
      "Total revenueINR\u00a05,000Client outstandingINR\u00a01,000Approved expensesINR\u00a01,000" +
        "Advance pipelineINR 3,500" +
        "Pending reimbursementsINR\u00a0125Expense approvals dueINR\u00a0250"
    );
    expect(selected()).toBe("Outstanding payments");
    expect(table().textContent).toContain("Acme Group");
    expect(table().textContent).toContain("14/07/2026");
  });

  test("the smaller facts of the box keep their lines while the totals load", async () => {
    const { container } = await mount({ loading: true, overview: undefined });
    const facts = container.querySelectorAll('[aria-label="Fund projections"] dt');
    expect([...facts].map((fact) => fact.textContent)).toEqual([
      "Advance pipeline",
      "Pending reimbursements",
      "Expense approvals due",
    ]);
  });

  test("other currencies stand beside the INR amounts, and leave no margin", async () => {
    const usd = [{ amount: 500, currency: "USD" }];
    const { choose, container, table } = await mount({
      overview: {
        ...overview,
        fundProjections: {
          ...overview.fundProjections,
          pendingReimbursements: 0,
          pendingReimbursementsOtherCurrencies: usd,
        },
        pnl: [
          { ...overview.pnl[0], expenseOtherCurrencies: usd },
          { ...overview.pnl[0], clientName: "INR Group", id: "job-2" },
        ],
        summary: { ...overview.summary, approvedExpensesOtherCurrencies: usd },
      },
    });
    const totals = container.querySelector('[aria-label="Finance totals"]').textContent;
    expect(totals).toContain("Approved expensesINR\u00a01,000+ USD\u00a0500");
    expect(totals).toContain("Pending reimbursementsUSD\u00a0500");
    await choose("Tour-wise P&L");
    const [mixed, inr] = [...table().querySelectorAll("tbody tr")].map((row) => row.textContent);
    expect(mixed).toContain("INR\u00a01,000 +\u00a0USD\u00a0500");
    expect(mixed).toContain("INR 4,000 before\u00a0USD");
    expect(mixed).not.toContain("%");
    expect(inr).toContain("INR 4,00080%");
  });

  test("each table loads its own next page", async () => {
    const { choose, loadMore } = await mount();
    loadMore();
    expect(loadOutstanding).toHaveBeenCalledTimes(1);
    await choose("Invoices");
    loadMore();
    expect(loadInvoices).toHaveBeenCalledTimes(1);
    await choose("Tour-wise P&L");
    loadMore();
    expect(loadPnl).toHaveBeenCalledTimes(1);
  });

  test("a filter that reaches only invoices shows them, and clearing it goes back", async () => {
    const { choose, container, draw, selected } = await mount();
    await choose("Tour-wise P&L");
    await draw({ filtersActive: true, invoicesFiltered: true });
    expect(selected()).toBe("Invoices");
    await choose("Outstanding payments");
    expect(container.textContent).toContain("The search and other filters apply to Invoices.");
    await draw({});
    expect(selected()).toBe("Tour-wise P&L");
  });

  test("an invoice is edited with its own values", async () => {
    const openModal = mock(noop);
    const { choose, table } = await mount({ openModal });
    await choose("Invoices");
    act(() => table().querySelector('[aria-label="Edit INV-001"]').click());
    expect(openModal.mock.calls[0]).toEqual([
      "invoice",
      {
        _linkedRecordId: "job-1",
        _linkedRecordLabel: "JC-0001-NS",
        dueDate: "2026-07-14",
        entityId: "inv-1",
        expectedAmount: "5000",
        invoiceNumber: "INV-001",
        jobCardId: "job-1",
        receivedAmount: "4000",
      },
    ]);
  });

  test("an invoice row opens that invoice, and its own button does not", async () => {
    const openRecord = mock(noop);
    const openModal = mock(noop);
    const second = { ...invoice, id: "inv-2", invoiceNumber: "INV-002" };
    const { choose, table } = await mount({
      drawer: { current: { id: "inv-2", kind: "invoice" }, openRecord },
      openModal,
      rows: [invoice, second],
    });
    await choose("Invoices");
    const [, row] = table().querySelectorAll("tbody tr");
    // Its mark as the open record, and the real button that the keyboard reaches.
    expect(row.getAttribute("aria-current")).toBe("true");
    const opener = row.querySelector('button[aria-label="Open INV-002"]');
    act(() => row.lastElementChild.previousElementSibling.click());
    act(() => opener.click());
    expect(openRecord.mock.calls).toEqual([
      [{ id: "inv-2", kind: "invoice" }, { order: undefined }],
      [{ id: "inv-2", kind: "invoice" }, { order: undefined }],
    ]);
    act(() => row.querySelector('[aria-label="Edit INV-002"]').click());
    expect(openModal).toHaveBeenCalledTimes(1);
    expect(openRecord).toHaveBeenCalledTimes(2);
  });

  test("a line of Outstanding payments opens its invoice, by mouse and by keyboard", async () => {
    const openRecord = mock(noop);
    const { table } = await mount({
      drawer: { current: { id: "inv-1", kind: "invoice" }, openRecord },
    });
    const row = table().querySelector("tbody tr");
    expect(row.textContent).toContain("Acme Group");
    expect(row.getAttribute("aria-current")).toBe("true");
    act(() => row.lastElementChild.click());
    act(() => row.querySelector("button[data-record-opener]").click());
    expect(openRecord.mock.calls.map(([link]) => link)).toEqual([
      { id: "inv-1", kind: "invoice" },
      { id: "inv-1", kind: "invoice" },
    ]);
  });

  test("an address opens the invoices, where a total of every invoice leads", async () => {
    const { choose, selected, table } = await mount({ address: "tab=invoices" });
    expect(selected()).toBe("Invoices");
    expect(table().textContent).toContain("INV-001");
    await choose("Outstanding payments");
    expect(selected()).toBe("Outstanding payments");
  });

  test("view-only staff get no invoice actions", async () => {
    const { choose, table } = await mount({ permissions: [P.VIEW_FINANCE] });
    await choose("Invoices");
    expect(table().textContent).toContain("INV-001");
    expect(table().textContent).not.toContain("Action");
  });
});
