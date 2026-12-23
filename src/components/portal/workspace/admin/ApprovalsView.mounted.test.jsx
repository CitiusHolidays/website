import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { DOCUMENT_PREVIEW_EVENT } from "@/lib/portal/documentPreview";
import { getViewFilterSearchKeys } from "@/lib/portal/listFilterConfig";
import { filterScopeRows } from "@/lib/portal/listFilters";
import { until } from "../../portalTestWaits";

const noop = () => undefined;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/approvals",
});

let approvalColumns;
let ApprovalsView;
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
    "CustomEvent",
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
  [{ PortalToastProvider }, { ApprovalsView }, { approvalColumns }] = await Promise.all([
    import("@/components/portal/PortalToast"),
    import("./ApprovalsView"),
    import("./approvalList/approvalColumns"),
  ]);
});

let unmount = noop;
afterEach(async () => {
  await unmount();
  window.matchMedia = undefined;
  window.localStorage.clear();
});
afterAll(() => dom.window.close());

const DAY_MS = 86_400_000;
const pending = {
  amount: 500,
  createdAt: new Date(Date.now() - 3 * DAY_MS).toISOString(),
  currency: "USD",
  entityId: "exp-1",
  entityType: "expense",
  expense: {
    jobCode: "JC/IG/035/26-27",
    particulars: "Extra coach for airport transfer",
    proofAttachment: { fileName: "bill.pdf", id: "file-1" },
  },
  id: "apr-1",
  requestCode: "APR-0001",
  requestedByName: "Omkar Sawant",
  status: "Pending",
  summary: "Transport expense for 500",
  type: "Expense",
};

async function mount(initial = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const { permissions = [P.APPROVE_EXPENSES, P.VIEW_EXPENSES], ...first } = initial;
  const draw = (props) =>
    act(async () =>
      root.render(
        <PortalToastProvider>
          <ApprovalsView
            decideApproval={async () => undefined}
            deleteItem={noop}
            getExpenseAttachmentUrl={noop}
            has={(permission) => permissions.includes(permission)}
            openModal={noop}
            removeApproval={noop}
            rows={[pending]}
            {...first}
            {...props}
          />
        </PortalToastProvider>
      )
    );
  await draw({});
  unmount = async () => {
    await act(async () => root.unmount());
    container.remove();
    unmount = noop;
  };
  const table = () => container.querySelector("table");
  const button = (name) => table().querySelector(`button[aria-label="${name}"]`);
  /** The entries of the row's menu, which this opens as the keyboard does. */
  const menu = async (code) => {
    const trigger = button(`More actions for ${code}`);
    await act(() => {
      trigger.focus();
      trigger.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }));
    });
    await until(() => document.querySelector('[role="menuitem"]'));
    return [...document.querySelectorAll('[role="menuitem"]')];
  };
  return { button, container, draw, menu, table };
}

const entry = (entries, name) => entries.find((item) => item.getAttribute("aria-label") === name);

/** Waits until something on the page has the focus, so a slow computer cannot fail the test. */
async function focusSettles(deadline = Date.now() + 4000) {
  if (document.activeElement !== document.body || Date.now() > deadline) {
    return;
  }
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  await focusSettles(deadline);
}

describe("Approvals list", () => {
  test("a pending row holds what a decision needs", async () => {
    const { button, menu, table } = await mount();
    const text = table().textContent;
    for (const fact of [
      "APR-0001",
      "Transport expense",
      "Extra coach for airport transfer",
      "Omkar Sawant",
      "JC/IG/035/26-27",
      "USD 500",
      "3 days",
    ]) {
      expect(text).toContain(fact);
    }
    expect(button("Open proof bill.pdf")).not.toBeNull();
    expect(
      [...table().querySelectorAll("[data-row-actions] button")].map((item) =>
        item.getAttribute("aria-label")
      )
    ).toEqual(["Approve APR-0001", "More actions for APR-0001"]);
    const entries = await menu("APR-0001");
    expect(entries.map((item) => item.textContent)).toEqual(["Request Details", "Reject"]);
    expect(entries[0].className).not.toContain("text-portal-danger");
    expect(entries[1].className).toContain("text-portal-danger");
  });

  test("who asked is short, whole in its title and for a screen reader, and sorted whole", async () => {
    const { table } = await mount();
    const asked = table().querySelector('[title="Omkar Sawant"]');
    expect(asked.textContent).toBe("Omkar S.");
    expect(asked.getAttribute("aria-hidden")).toBe("true");
    expect(asked.nextElementSibling.textContent).toBe("Omkar Sawant");
    const column = approvalColumns({ showExpenseFacts: true, today: "2026-12-23" }).find(
      ({ id }) => id === "requested-by"
    );
    expect(column.sortValue(pending)).toBe("Omkar Sawant");
    expect(column.render({ ...pending, requestedByName: "" })).toBeNull();
    const search = { search: "sawant", searchKeys: getViewFilterSearchKeys("approvals") };
    expect(filterScopeRows([pending], search)).toEqual([pending]);
  });

  test("a phone card opens the bill, says Pending once and holds no more than the row", async () => {
    window.matchMedia = (query) => ({
      addEventListener: noop,
      matches: query.includes("max-width"),
      media: query,
      removeEventListener: noop,
    });
    const { container } = await mount({
      rows: [{ ...pending, decisionNote: "Ask for the bill" }],
    });
    const cards = container.querySelector(".portal-record-cards");
    // The table's own link is in the card's markup but hidden on phones.
    const proofs = [...cards.querySelectorAll('button[aria-label="Open proof bill.pdf"]')].filter(
      (link) => !link.closest(".max-md\\:hidden")
    );
    expect(proofs.map((link) => link.textContent)).toEqual(["bill.pdf"]);
    const asked = [];
    const note = (event) => asked.push(event.detail.sourceUrl);
    window.addEventListener(DOCUMENT_PREVIEW_EVENT, note);
    await act(async () => proofs[0].click());
    window.removeEventListener(DOCUMENT_PREVIEW_EVENT, note);
    expect(asked).toEqual(["/api/portal/files/expense/file-1"]);
    for (const absent of ["Pending decision", "Waiting since", "Ask for the bill", "Type"]) {
      expect(cards.textContent).not.toContain(absent);
    }
    expect(cards.textContent).toContain("USD 500");
  });

  test("an expense without a bill or a note shows no fact, and claims no missing access", async () => {
    const { button, table } = await mount({
      rows: [
        { ...pending, expense: { jobCode: "Office", particulars: "", proofAttachment: null } },
      ],
    });
    expect(table().textContent).toContain("Office");
    expect(table().textContent).not.toContain("No access");
    expect(button("Open proof bill.pdf")).toBeNull();
  });

  test("a row whose expense this person may not read says so beside one they may", async () => {
    const { container, table } = await mount({
      rows: [
        pending,
        { ...pending, expense: undefined, id: "apr-2" },
        { ...pending, currency: undefined, expense: undefined, id: "apr-3" },
      ],
    });
    const rows = [...container.querySelectorAll("tbody tr")].map((row) => row.textContent);
    expect(table().textContent).toContain("Job Card");
    expect(rows[0]).toContain("JC/IG/035/26-27");
    expect(rows[1]).toContain("No access");
    // The third request's expense was deleted: there is nothing to have access to.
    expect(rows[2]).not.toContain("No access");
  });

  test("the Job Card and proof go when none of the requests' expenses can be read", async () => {
    const { button, container } = await mount({ rows: [{ ...pending, expense: undefined }] });
    expect(container.textContent).not.toContain("Job Card");
    expect(container.textContent).not.toContain("No access");
    expect(button("Open proof bill.pdf")).toBeNull();
  });

  test("view-only staff get no decisions", async () => {
    const { container } = await mount({ permissions: [P.VIEW_APPROVALS] });
    expect(container.querySelector("[data-row-actions]")).toBeNull();
    expect(container.textContent).not.toContain("Request Details");
  });

  test("Request Details and Reject open the note dialog with their own status", async () => {
    const openModal = mock(noop);
    const { menu } = await mount({ openModal });
    const details = entry(await menu("APR-0001"), "Request Details APR-0001");
    await act(async () => details.click());
    const reject = entry(await menu("APR-0001"), "Reject APR-0001");
    await act(async () => reject.click());
    // The window covers the row, so it is told which request it is about.
    const request = {
      _decidedRequest: "APR-0001 · Transport expense · Omkar Sawant · USD 500",
      approvalId: "apr-1",
      decisionNote: "",
    };
    expect(openModal.mock.calls).toEqual([
      ["approvalDecide", { ...request, approvalStatus: "Needs Info" }],
      ["approvalDecide", { ...request, approvalStatus: "Rejected" }],
    ]);
  });

  test("focus stays in the page after the last row is approved", async () => {
    const { button, container, draw } = await mount();
    const approve = button("Approve APR-0001");
    approve.focus();
    await act(async () => approve.click());
    await draw({ rows: [] });
    expect(approve.isConnected).toBe(false);
    await focusSettles();
    expect(document.activeElement).toBe(container.querySelector('[aria-label="Approvals"]'));
  });

  test("focus goes to the row's remaining action after a decision in the dialog", async () => {
    const { draw, menu } = await mount();
    const reject = entry(await menu("APR-0001"), "Reject APR-0001");
    await act(async () => reject.click());
    // The dialog had the focus, and is gone.
    document.activeElement.blur();
    await draw({ rows: [{ ...pending, status: "Rejected" }] });
    await focusSettles();
    expect(document.activeElement.getAttribute("aria-label")).toBe("More actions for APR-0001");
  });
});
