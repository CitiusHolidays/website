import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { until } from "@/components/portal/portalTestWaits";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";

const noop = () => undefined;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/expenses",
});

let ExpensesView;
let PortalToastProvider;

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
  [{ PortalToastProvider }, { ExpensesView }] = await Promise.all([
    import("@/components/portal/PortalToast"),
    import("./ExpensesView"),
  ]);
});

let unmount = noop;
afterEach(async () => {
  await unmount();
  window.localStorage.clear();
});
afterAll(() => dom.window.close());

const NAMED = "Meals expense · Group lunch en route · JC/IG/035/26-27 · USD 1,200";
const waiting = {
  amount: 1200,
  approvalStatus: "Pending",
  canApproveFinance: true,
  canDelete: false,
  canEdit: true,
  cardAmount: 1000,
  cashAmount: 200,
  category: "Meals",
  currency: "USD",
  epayAmount: 0,
  expenseDate: "2026-07-14",
  id: "exp-1",
  jobCardId: "job-1",
  jobCode: "JC/IG/035/26-27",
  managerReviewStatus: "Approved",
  paidBy: "Omkar Sawant",
  particulars: "Group lunch en route",
  proofAttachment: { fileName: "bill.pdf", id: "file-1" },
  reimbursementStatus: "Not Submitted",
  submittedForApprovalAt: "2026-07-14T00:00:00.000Z",
};
const draft = {
  amount: 600,
  approvalStatus: "Pending",
  canDelete: true,
  canEdit: true,
  canSubmit: true,
  category: "Transport",
  expenseDate: "2026-07-15",
  id: "exp-2",
  jobCode: "Office",
};

async function mount({ permissions = [P.MANAGE_EXPENSES], ...props } = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <ExpensesView
          decideExpenseFinance={noop}
          decideExpenseManager={noop}
          deleteItem={noop}
          getExpenseAttachmentUrl={noop}
          has={(permission) => permissions.includes(permission)}
          openModal={noop}
          removeExpense={noop}
          removeExpenseProof={noop}
          rows={[waiting]}
          submitExpenseForApproval={noop}
          {...props}
        />
      </PortalToastProvider>
    )
  );
  unmount = async () => {
    await act(async () => root.unmount());
    container.remove();
    unmount = noop;
  };
  return { container, table: container.querySelector("table") };
}

async function openMore(table) {
  const more = table.querySelector('[aria-label^="More actions"]');
  await act(() => {
    more.focus();
    more.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }));
  });
  await until(() => document.querySelector('[role="menuitem"]'));
  return [...document.querySelectorAll('[role="menuitem"]')];
}

const mainAction = (table) => table.querySelector(".portal-primary-btn")?.textContent;

describe("Expenses list", () => {
  test("a row shows the expense, its own currency, its stage and its proof", async () => {
    const { table } = await mount();
    for (const fact of [
      "Meals",
      "Group lunch en route",
      "JC/IG/035/26-27",
      "14/07/2026",
      "USD 1,200",
      "With Finance",
      "Not Submitted",
    ]) {
      expect(table.textContent).toContain(fact);
    }
    expect(table.querySelector('[aria-label="Open proof bill.pdf"]')).not.toBeNull();
  });

  test("a phone card holds the row's facts, says the decision once, and leaves payment behind Columns", async () => {
    window.matchMedia = (query) => ({
      addEventListener: noop,
      matches: query.includes("max-width"),
      media: query,
      removeEventListener: noop,
    });
    const { container } = await mount();
    window.matchMedia = undefined;
    const card = container.querySelector(".portal-record-cards").textContent;
    expect(card).toContain("Pending");
    expect(card).not.toContain("Pending decision");
    expect(card).not.toContain("Card USD 1,000 / Cash USD 200");
    expect(card).not.toContain("Omkar Sawant");
  });

  test.each([
    ["Finance approve", waiting],
    ["Manager approve", { ...waiting, canApproveFinance: false, canApproveManager: true }],
    ["Submit for approval", draft],
    [
      "Submit for approval",
      { ...waiting, approvalStatus: "Rejected", canApproveFinance: false, canSubmit: true },
    ],
    ["Edit", { ...waiting, canApproveFinance: false }],
    ["Edit", { ...waiting, approvalStatus: "Rejected", canApproveFinance: false }],
    [
      undefined,
      { ...waiting, approvalStatus: "Approved", canApproveFinance: false, canEdit: false },
    ],
  ])("the main action by state is %s", async (label, row) => {
    const { table } = await mount({ rows: [row] });
    expect(mainAction(table)).toBe(label);
  });

  test("a submitted expense keeps its other actions under More and says why Delete is missing", async () => {
    const { table } = await mount();
    const items = await openMore(table);
    expect(items.map((item) => item.textContent)).toEqual([
      "Edit",
      "Remove expense proof",
      "Finance reject",
      "Cannot be deletedOnce an expense is submitted, it is kept as a record.",
    ]);
    expect(items.at(-1).dataset.apart).toBe("true");
  });

  test.each([
    ["Finance reject", "finance", waiting],
    [
      "Manager reject",
      "manager",
      { ...waiting, canApproveFinance: false, canApproveManager: true },
    ],
  ])("%s asks for the reason before anything is saved", async (label, rejectAs, row) => {
    const openModal = mock(noop);
    const { table } = await mount({ openModal, rows: [row] });
    const reject = (await openMore(table)).find((item) => item.textContent === label);
    act(() => reject.click());
    expect(openModal.mock.calls).toEqual([
      ["expenseReject", { _subject: NAMED, decisionNote: "", expenseId: String(row.id), rejectAs }],
    ]);
  });

  test("a draft that was never submitted can be deleted, last and apart", async () => {
    const deleteItem = mock(noop);
    const { table } = await mount({ deleteItem, rows: [draft] });
    const items = await openMore(table);
    const last = items.at(-1);
    expect(last.getAttribute("aria-label")).toBe("Delete Transport expense");
    expect(last.dataset.apart).toBe("true");
    act(() => last.click());
    expect(deleteItem.mock.calls[0]).toEqual(["Transport expense", noop, { expenseId: "exp-2" }]);
  });

  test("a draft that cannot be submitted yet says what is missing, in the table and on a phone card", async () => {
    const submitNeeds = "Ask an Admin or Director to set your reporting manager";
    const rows = [{ ...draft, canSubmit: false, submitNeeds }];
    const { table } = await mount({ rows });
    expect(table.textContent).toContain(submitNeeds);
    expect(table.textContent).not.toContain("Submit for approval");
    await unmount();
    window.matchMedia = (query) => ({
      addEventListener: noop,
      matches: query.includes("max-width"),
      media: query,
      removeEventListener: noop,
    });
    const { container } = await mount({ rows });
    window.matchMedia = undefined;
    expect(container.textContent).toContain(submitNeeds);
  });

  test("an approved expense cannot be edited", async () => {
    const { table } = await mount({
      rows: [{ ...waiting, approvalStatus: "Approved", canApproveFinance: false, canEdit: false }],
    });
    const items = await openMore(table);
    expect(items.some((item) => item.textContent === "Edit")).toBe(false);
  });

  test("somebody else's expense offers no Edit, and their draft claims no audit record", async () => {
    const theirs = { ...draft, canDelete: false, canEdit: false, canSubmit: false };
    const { container } = await mount({ rows: [theirs] });
    const { textContent } = container.querySelector("[data-row-actions]") ?? { textContent: "" };
    expect(textContent).not.toContain("Edit");
    expect(textContent).not.toContain("Retained");
    expect(container.querySelector('[aria-label^="More actions"]')).toBeNull();
  });

  test("view-only staff get no actions", async () => {
    const { container, table } = await mount({ permissions: [P.VIEW_EXPENSES] });
    expect(table.textContent).not.toContain("Action");
    expect(container.querySelector("[data-row-actions]")).toBeNull();
  });
});
