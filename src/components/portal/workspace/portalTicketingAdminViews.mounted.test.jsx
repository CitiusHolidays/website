import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { PortalConfirmProvider } from "@/components/portal/PortalConfirmDialog";
import { PortalToastProvider } from "@/components/portal/PortalToast";
import { drawBothRowLayouts } from "@/components/portal/rowLayoutTestDom";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { subscribePortalDestinationReady } from "@/lib/portal/portalDestinationReady";
import { ActivityView } from "./admin/ActivityView";
import { ApprovalsView } from "./admin/ApprovalsView";
import { ExpensesView } from "./admin/ExpensesView";
import { FinanceView } from "./admin/FinanceView";
import { LeaveView } from "./admin/LeaveView";
import { TicketDashboardView } from "./ticketing/TicketDashboardView";
import { TicketsView } from "./ticketing/TicketsView";

const noop = () => undefined;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/ticketing",
});

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.Event = dom.window.Event;
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
});

afterAll(() => dom.window.close());

async function mount(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>{element}</PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

/** Never asked for anything, so it opens no connection. */
const convex = new ConvexReactClient("https://test.convex.cloud");
const noopMutation = async () => undefined;
const noopDelete = async () => undefined;
const noopBulkDelete = async () => true;
const noopUrl = async () => "https://example.com/file";
const manageTicketing = (permission) => permission === P.MANAGE_TICKETING;
const manageFinance = (permission) =>
  permission === P.MANAGE_FINANCE ||
  permission === P.MANAGE_EXPENSES ||
  permission === P.APPROVE_EXPENSES;
const manageExpenses = (permission) => permission === P.MANAGE_EXPENSES;
const approveExpenses = (permission) => permission === P.APPROVE_EXPENSES;
const manageLeave = (permission) => permission === P.MANAGE_LEAVE;

function ActivityHarness({ deleteCalls, readCalls }) {
  const deleteItem = (...args) => {
    deleteCalls.push(args);
    return Promise.resolve();
  };
  const markNotificationRead = (args) => {
    readCalls.push(args);
    return Promise.resolve();
  };
  return (
    <ConvexProvider client={convex}>
      <ActivityView
        access={{ allowed: true, permissions: [P.VIEW_PROPOSALS] }}
        deleteItem={deleteItem}
        markNotificationRead={markNotificationRead}
        notifications={[
          {
            body: "Review proposal",
            createdAt: "2026-07-14",
            entityId: "proposal-1",
            entityType: "proposal",
            id: "notif-1",
            title: "Proposal ready",
          },
        ]}
        removeNotification={noopMutation}
      />
    </ConvexProvider>
  );
}

describe("Mounted portal ticketing and administration views", () => {
  test("Ticketing acknowledges destination readiness only after its summary has loaded", async () => {
    const visited = [];
    const unsubscribe = subscribePortalDestinationReady((href) => visited.push(href));
    const props = {
      dateRange: { from: null, to: null },
      deleteItem: noopDelete,
      deleteSelected: noopBulkDelete,
      has: manageTicketing,
      openModal: noop,
      removeManyTickets: noopMutation,
      removeTicket: noopMutation,
    };
    const loading = await mount(<TicketDashboardView {...props} summary={undefined} />);
    expect(visited).toEqual([]);
    await loading.unmount();
    const loaded = await mount(
      <TicketDashboardView {...props} summary={{ issued: 0, pending: 0, preview: [] }} />
    );
    expect(visited.filter((href) => href === "/portal/ticketing")).toEqual(["/portal/ticketing"]);
    unsubscribe();
    await loaded.unmount();
  });

  test("Ticket dashboard preserves canonical ticket status presentation", async () => {
    const view = await mount(
      <TicketDashboardView
        dateRange={{ from: null, to: null }}
        deleteItem={noopDelete}
        deleteSelected={noopBulkDelete}
        has={manageTicketing}
        openModal={noop}
        removeManyTickets={noopMutation}
        removeTicket={noopMutation}
        summary={{
          attention: 1,
          fitTickets: 2,
          groupTickets: 3,
          issued: 4,
          issuedSeats: 5,
          pending: 2,
          pnrCount: 1,
          preview: [
            {
              id: "ticket-1",
              jobCode: "JC-0001-NS",
              ticketNumber: "999-111",
              ticketStatus: "Pending Issue",
              travellerName: "Asha Patel",
            },
          ],
          totalSeats: 8,
        }}
      />
    );

    await drawBothRowLayouts();
    expect(view.container.textContent).toContain("Pending Issue");
    // The badge carries the reason; a phone card does not write the same thing under it.
    const card = view.container.querySelector(".portal-record-cards");
    expect(card.querySelector('[data-slot="portal-badge"]').getAttribute("aria-label")).toBe(
      "Pending issue: ticket not issued"
    );
    expect(card.textContent.match(/pending issue/giu)).toHaveLength(1);
    expect(view.container.textContent).toContain("Asha Patel");

    await view.unmount();
  });

  test("Tickets list preserves travel batch labels and bulk selection affordance", async () => {
    // The series is behind Columns, so this person has turned it on.
    dom.window.localStorage.setItem("portal-columns:tickets", '{"travel-batch":true}');
    const view = await mount(
      <TicketsView
        deleteItem={noopDelete}
        deleteSelected={noopBulkDelete}
        has={manageTicketing}
        openModal={noop}
        removeManyTickets={noopMutation}
        removeTicket={noopMutation}
        rows={[
          {
            id: "ticket-1",
            jobCode: "JC-0001-NS",
            ticketNumber: "999-111",
            ticketStatus: "Issued",
            travelBatchReference: "Batch A",
            travellerName: "Asha Patel",
          },
        ]}
      />
    );

    expect(view.container.textContent).toContain("Batch A");
    expect(view.container.textContent).toContain("Issued");
    expect(view.container.querySelector('input[type="checkbox"]')).toBeTruthy();

    await view.unmount();
    dom.window.localStorage.clear();
  });

  test("Finance invoices preserve DD/MM/YYYY due dates", async () => {
    const view = await mount(
      <FinanceView
        deleteItem={noopDelete}
        has={manageFinance}
        openModal={noop}
        removeInvoice={noopMutation}
        rows={[
          {
            balanceAmount: 1000,
            clientName: "Acme Group",
            dueDate: "2026-07-14",
            expectedAmount: 5000,
            id: "inv-1",
            invoiceNumber: "INV-001",
            jobCode: "JC-0001-NS",
            receivedAmount: 4000,
            status: "Part Paid",
          },
        ]}
      />
    );

    expect(view.container.textContent).toContain("INV-001");
    expect(view.container.textContent).toContain("14/07/2026");

    await view.unmount();
  });

  test("Finance hides partial aggregate values while the bounded snapshot is preparing", async () => {
    const view = await mount(
      <FinanceView
        deleteItem={noopDelete}
        has={manageFinance}
        openModal={noop}
        overview={{
          aggregateCoverage: { complete: false },
          fundProjections: {
            advancePipeline: 999,
            expectedCollections: 999,
            pendingExpenseApprovals: 999,
            pendingReimbursements: 999,
          },
          summary: {
            approvedExpenses: 999,
            clientOutstanding: 999,
            totalRevenue: 999,
          },
        }}
        removeInvoice={noopMutation}
        rows={[]}
      />
    );

    expect(view.container.textContent).toContain("Finance totals are still updating");
    expect(view.container.textContent).not.toContain("Total revenue");

    await view.unmount();
  });

  test("Approvals preserve pending decision actions", async () => {
    const view = await mount(
      <ApprovalsView
        decideApproval={noopMutation}
        deleteItem={noopDelete}
        has={approveExpenses}
        openModal={noop}
        removeApproval={noopMutation}
        rows={[
          {
            amount: 5000,
            id: "approval-1",
            requestCode: "APR-001",
            requestedByName: "Nina Sales",
            status: "Pending",
            type: "Expense",
          },
        ]}
      />
    );

    expect(view.container.textContent).toContain("APR-001");
    expect(view.container.textContent).toContain("Approve");
    expect(
      view.container.querySelector('button[aria-label="More actions for APR-001"]')
    ).not.toBeNull();

    await view.unmount();
  });

  test("Expenses show each row's own currency in the list and phone card", async () => {
    const expenses = await mount(
      <ExpensesView
        decideExpenseFinance={noopMutation}
        decideExpenseManager={noopMutation}
        deleteItem={noopDelete}
        getExpenseAttachmentUrl={noopUrl}
        has={manageExpenses}
        openModal={noop}
        removeExpense={noopMutation}
        removeExpenseProof={noopMutation}
        rows={[
          {
            amount: 500,
            cardAmount: 300,
            cashAmount: 150,
            category: "Hotel",
            currency: "USD",
            epayAmount: 50,
            id: "exp-usd",
          },
          { amount: 125_000, category: "Meals", id: "exp-legacy" },
        ]}
        submitExpenseForApproval={noopMutation}
      />
    );
    await drawBothRowLayouts();
    const expenseText = expenses.container.textContent;
    // Once in the table and once in the phone card.
    expect(expenseText.split("USD 500")).toHaveLength(3);
    expect(expenseText.split("INR 1,25,000")).toHaveLength(3);
    expect(expenseText).not.toContain("INR 500");
    await expenses.unmount();
  });

  test("Approvals show each row's own currency in the list and phone card", async () => {
    const approvals = await mount(
      <ApprovalsView
        decideApproval={noopMutation}
        deleteItem={noopDelete}
        has={approveExpenses}
        openModal={noop}
        removeApproval={noopMutation}
        rows={[
          { amount: 500, currency: "USD", id: "apr-usd", requestCode: "APR-1", status: "Pending" },
          { amount: 5000, id: "apr-legacy", requestCode: "APR-2", status: "Pending" },
        ]}
      />
    );
    await drawBothRowLayouts();
    const approvalText = approvals.container.textContent;
    expect(approvalText.split("USD 500")).toHaveLength(3);
    expect(approvalText.split("INR 5,000")).toHaveLength(3);
    expect(approvalText).not.toContain("INR 500");
    await approvals.unmount();
  });

  test("Leave view preserves two-stage and final authority approvals", async () => {
    const view = await mount(
      <LeaveView
        access={{ roles: ["HR"], staffId: "staff-hr" }}
        decideLeave={noopMutation}
        deleteItem={noopDelete}
        has={manageLeave}
        leaveBalances={[{ availableDays: 8, fiscalYear: "2026-27", leaveType: "Casual" }]}
        openModal={noop}
        removeLeave={noopMutation}
        rows={[
          {
            canApproveFinal: true,
            canApproveHead: true,
            canApproveHr: true,
            canReject: true,
            department: "Sales",
            endDate: "2026-07-20",
            headReviewStatus: "Pending",
            hrReviewStatus: "Pending",
            id: "leave-1",
            leaveType: "Casual",
            staffId: "staff-1",
            staffName: "Nina Sales",
            startDate: "2026-07-18",
            status: "Pending",
          },
        ]}
      />
    );

    expect(view.container.textContent).toContain("Approve (Head)");
    // LeaveView.mounted.test.jsx opens the menu that holds the later stages.
    expect(
      view.container.querySelector('button[aria-label="More actions for leave for Nina Sales"]')
    ).not.toBeNull();
    expect(view.container.textContent).toContain("My leave balances");

    await view.unmount();
  });

  test("Activity notifications stay unread until clicked and support deep links", async () => {
    const deleteCalls = [];
    const pushed = [];
    const readCalls = [];

    mock.module("next/navigation", () => ({
      useRouter: () => ({ push: (href) => pushed.push(href) }),
    }));
    // Older history is requested only on demand; the first page comes from props.
    mock.module("convex/react", () => ({ useQuery: () => undefined }));

    const view = await mount(<ActivityHarness deleteCalls={deleteCalls} readCalls={readCalls} />);

    expect(view.container.textContent).toContain("Unread");
    expect(readCalls).toEqual([]);
    expect(view.container.querySelector('button[aria-label="Delete Proposal ready"]')).toBeNull();
    expect(deleteCalls).toEqual([]);
    const row = [...view.container.querySelectorAll("button")].find((button) =>
      button.textContent.includes("Proposal ready")
    );
    expect(row).toBeTruthy();
    await act(async () => row?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(readCalls).toEqual([{ notificationId: "notif-1" }]);
    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toContain("/portal/proposals");
    expect(pushed[0]).toContain("open=proposal");
    expect(pushed[0]).toContain("id=proposal-1");

    await view.unmount();
    mock.restore();
  });
});
