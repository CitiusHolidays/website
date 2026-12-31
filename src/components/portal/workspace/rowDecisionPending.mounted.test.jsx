import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { drawBothRowLayouts } from "@/components/portal/rowLayoutTestDom";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { until } from "../portalTestWaits";

// Imported after the DOM globals exist, so the menu primitives see a browser environment.
let ApprovalsView;
let ExpensesView;
let PortalConfirmProvider;
let PortalToastProvider;
let TourManagersView;

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/approvals",
});

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.Event = dom.window.Event;
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.PointerEvent = dom.window.PointerEvent;
  globalThis.KeyboardEvent = dom.window.KeyboardEvent;
  globalThis.MutationObserver = dom.window.MutationObserver;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  ({ ApprovalsView } = await import("./admin/ApprovalsView"));
  ({ ExpensesView } = await import("./admin/ExpensesView"));
  ({ TourManagersView } = await import("./operations/TourManagersView"));
  ({ PortalConfirmProvider } = await import("@/components/portal/PortalConfirmDialog"));
  ({ PortalToastProvider } = await import("@/components/portal/PortalToast"));
});

afterAll(() => dom.window.close());

const noop = () => undefined;
const noopMutation = async () => undefined;
const allow = (permission) =>
  [P.APPROVE_EXPENSES, P.MANAGE_EXPENSES, P.MANAGE_TOUR_MANAGERS].includes(permission);

/** A mutation that stays in flight until the test settles it. */
function heldMutation() {
  const calls = [];
  const mutation = (args) => {
    const deferred = Promise.withResolvers();
    calls.push({ args, ...deferred });
    return deferred.promise;
  };
  return { calls, mutation };
}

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
  await drawBothRowLayouts();
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

/** Every copy of a record's buttons: its table row and its phone card. */
function buttonsIn(container, recordText, label) {
  return [...container.querySelectorAll("button")].filter((button) => {
    const record = button.closest("tr") ?? button.closest("article, li, [data-portal-mobile-card]");
    return record?.textContent.includes(recordText) && button.textContent === label;
  });
}

const refusal = (reason) => Object.assign(new Error("Server Error"), { data: reason });

/** The message is drawn after the row is released, later still on a busy machine. */
const untilShown = (text) => until(() => document.body.textContent.includes(text));

/** Does it, then waits for what the page answers with. */
async function answered(run, seen) {
  await act(async () => run());
  await until(seen);
}

/** The row's own button, or the entry of its More menu, which this opens. */
async function actionIn(container, recordText, label) {
  const [button] = buttonsIn(container, recordText, label);
  if (button) {
    return button;
  }
  const row = [...container.querySelectorAll("tbody tr")].find((record) =>
    record.textContent.includes(recordText)
  );
  const more = row.querySelector('[aria-label^="More actions"]');
  await act(() => {
    more.focus();
    more.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }));
  });
  const entry = () =>
    [...document.querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent.trim() === label
    );
  await until(entry);
  return entry();
}

const doublePress = (button) => {
  const row = button.closest("tr");
  return answered(
    () => {
      button.click();
      button.click();
    },
    () => (row ?? document.body).textContent.includes("Saving…")
  );
};

const APPROVALS = [
  { amount: 500, currency: "USD", id: "apr-a", requestCode: "APR-A", status: "Pending" },
  { amount: 900, id: "apr-b", requestCode: "APR-B", status: "Pending" },
];

/** Every word a button keeps room for, shown or not. The same words before and after mean one width. */
const roomFor = (button) =>
  new Set([
    button.textContent,
    ...[...button.querySelectorAll("[data-label]")].map((n) => n.dataset.label),
  ]);

/** The records drawn dimmed, each by the name it carries, as table rows and as phone cards. */
function dimmed(container, names) {
  const records = [...container.querySelectorAll(".portal-saving")];
  const rows = records.filter((record) => record.matches("tr"));
  const cards = records.filter((record) => record.closest(".portal-record-cards"));
  const namesIn = (found) =>
    found.map((record) => names.find((name) => record.textContent.includes(name)));
  return { cards: namesIn(cards), rows: namesIn(rows) };
}
const only = (name) => ({ cards: [name], rows: [name] });
const NONE = { cards: [], rows: [] };

function approvalsView(decideApproval, props) {
  return (
    <ApprovalsView
      decideApproval={decideApproval}
      deleteItem={noop}
      has={allow}
      openModal={noop}
      removeApproval={noopMutation}
      rows={APPROVALS}
      {...props}
    />
  );
}

function expense(id, jobCode, overrides) {
  return {
    amount: 500,
    approvalStatus: "Pending",
    canEdit: true,
    category: "Hotel",
    currency: "USD",
    id,
    jobCode,
    submittedForApprovalAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

function expensesView(rows, mutations) {
  return (
    <ExpensesView
      decideExpenseFinance={noopMutation}
      decideExpenseManager={noopMutation}
      deleteItem={noop}
      getExpenseAttachmentUrl={noopMutation}
      has={allow}
      openModal={noop}
      removeExpense={noopMutation}
      removeExpenseProof={noopMutation}
      rows={rows}
      submitExpenseForApproval={noopMutation}
      {...mutations}
    />
  );
}

describe("a row decision that is being saved", () => {
  test("an approval is sent once, shows it is saving, and leaves other rows usable", async () => {
    const { calls, mutation } = heldMutation();
    const { container, unmount } = await mount(approvalsView(mutation));

    expect(roomFor(buttonsIn(container, "APR-A", "Approve")[0])).toEqual(
      new Set(["Approve", "Saving…"])
    );
    await doublePress(buttonsIn(container, "APR-A", "Approve")[0]);
    expect(calls.map((call) => call.args)).toEqual([{ approvalId: "apr-a", status: "Approved" }]);
    const saving = buttonsIn(container, "APR-A", "Saving…");
    expect(dimmed(container, ["APR-A", "APR-B"])).toEqual(only("APR-A"));
    expect(saving.length).toBeGreaterThan(0);
    expect(roomFor(saving[0])).toEqual(new Set(["Approve", "Saving…"]));
    expect(saving[0].getAttribute("aria-label")).toBe("Saving… APR-A");
    expect(saving.every((button) => button.disabled)).toBe(true);
    expect((await actionIn(container, "APR-A", "Request Details")).disabled).toBe(true);
    const reject = [...document.querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent === "Reject"
    );
    expect(reject.disabled).toBe(true);
    await act(() =>
      reject.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, key: "Escape" }))
    );

    expect(buttonsIn(container, "APR-B", "Approve")[0].disabled).toBe(false);
    await doublePress(buttonsIn(container, "APR-B", "Approve")[0]);
    expect(calls.map((call) => call.args.approvalId)).toEqual(["apr-a", "apr-b"]);

    // Settling one row must not release the other.
    await answered(calls[0].resolve, () => !buttonsIn(container, "APR-A", "Saving…").length);
    expect(buttonsIn(container, "APR-A", "Approve")[0].disabled).toBe(false);
    expect(buttonsIn(container, "APR-B", "Saving…")[0].disabled).toBe(true);
    expect(dimmed(container, ["APR-A", "APR-B"])).toEqual(only("APR-B"));
    await act(async () => calls[1].resolve());
    await unmount();
  });

  test("a failed approval gives the reason and can be sent again", async () => {
    const { calls, mutation } = heldMutation();
    const { container, unmount } = await mount(approvalsView(mutation));

    await doublePress(buttonsIn(container, "APR-A", "Approve")[0]);
    expect(calls).toHaveLength(1);
    const reason = "The Finance approval request is stale; resubmit the expense";
    await act(async () => calls[0].reject(refusal(reason)));
    await untilShown(reason);
    expect(document.body.textContent).toContain(reason);
    expect(buttonsIn(container, "APR-A", "Saving…")).toHaveLength(0);
    expect(dimmed(container, ["APR-A", "APR-B"])).toEqual(NONE);

    await doublePress(buttonsIn(container, "APR-A", "Approve")[0]);
    expect(calls).toHaveLength(2);
    await act(async () => calls[1].resolve());
    await unmount();
  });

  test.each([
    [
      "Submit for approval",
      "submitExpenseForApproval",
      { canSubmit: true, submittedForApprovalAt: null },
    ],
    ["Manager approve", "decideExpenseManager", { canApproveManager: true }],
    ["Finance approve", "decideExpenseFinance", { canApproveFinance: true }],
    [
      "Remove expense proof",
      "removeExpenseProof",
      { proofAttachment: { fileName: "bill.pdf", id: "proof-1" } },
    ],
  ])("%s on an expense is sent once and released on failure", async (label, name, overrides) => {
    const { calls, mutation } = heldMutation();
    const rows = [expense("exp-a", "JC-A", overrides), expense("exp-b", "JC-B", overrides)];
    const { container, unmount } = await mount(expensesView(rows, { [name]: mutation }));

    await doublePress(await actionIn(container, "JC-A", label));
    expect(calls).toHaveLength(1);
    const [saving] = buttonsIn(container, "JC-A", "Saving…");
    expect(saving.disabled).toBe(true);
    // Removing a proof has no button of its own in the row; the row's main button says it.
    expect(roomFor(saving)).toEqual(
      new Set([name === "removeExpenseProof" ? "Edit" : label, "Saving…"])
    );
    expect(buttonsIn(container, "JC-B", "Saving…")).toHaveLength(0);
    expect(dimmed(container, ["JC-A", "JC-B"])).toEqual(only("JC-A"));

    const reason = `Refused: ${label}`;
    await act(async () => calls[0].reject(refusal(reason)));
    await untilShown(reason);
    expect(document.body.textContent).toContain(reason);
    expect(buttonsIn(container, "JC-A", "Saving…")).toHaveLength(0);
    expect(dimmed(container, ["JC-A", "JC-B"])).toEqual(NONE);
    expect((await actionIn(container, "JC-A", label)).disabled).toBe(false);
    await unmount();
  });

  test("an expense being approved cannot be rejected at the same time", async () => {
    const { calls, mutation } = heldMutation();
    const { container, unmount } = await mount(
      expensesView([expense("exp-a", "JC-A", { canApproveFinance: true })], {
        decideExpenseFinance: mutation,
      })
    );
    const reject = await actionIn(container, "JC-A", "Finance reject");
    await answered(
      () => {
        buttonsIn(container, "JC-A", "Finance approve")[0].click();
        reject.click();
      },
      () => buttonsIn(container, "JC-A", "Saving…").length > 0
    );
    expect(calls.map((call) => call.args.status)).toEqual(["Approved"]);
    await act(async () => calls[0].resolve());
    await unmount();
  });

  test("a calling status is sent once and released on failure", async () => {
    const { calls, mutation } = heldMutation();
    const { container, unmount } = await mount(
      <TourManagersView
        assignments={[]}
        callingBoard={{
          complete: true,
          everyTourManagerCounted: true,
          rows: [
            { callingStatus: "Pending", fullName: "Guest One", id: "trav-a", jobCode: "JC-1" },
            { callingStatus: "Pending", fullName: "Guest Two", id: "trav-b", jobCode: "JC-1" },
          ],
          totals: { docsPending: 2, onboarded: 0, total: 2 },
        }}
        canAssign
        deleteItem={noop}
        deleteSelected={noopMutation}
        has={allow}
        openModal={noop}
        removeManyTourManagers={noopMutation}
        removeTourManager={noopMutation}
        rows={[]}
        updateCallingStatus={mutation}
      />
    );
    await doublePress(buttonsIn(container, "Guest One", "Done")[0]);
    expect(calls.map((call) => call.args)).toEqual([
      { callingStatus: "Done", travellerId: "trav-a" },
    ]);
    // The three buttons keep their words, so none grows; the status says that it is being replaced.
    const saysSaving = () =>
      [...container.querySelectorAll("tbody tr, .portal-record-cards > div")]
        .filter((record) => record.textContent.includes("Saving…"))
        .every((record) => record.textContent.includes("Guest One"));
    expect(container.textContent).toContain("Saving…");
    expect(saysSaving()).toBe(true);
    expect(buttonsIn(container, "Guest One", "Done")[0].disabled).toBe(true);
    expect(buttonsIn(container, "Guest One", "No response")[0].disabled).toBe(true);
    expect(buttonsIn(container, "Guest Two", "Done")[0].disabled).toBe(false);
    expect(dimmed(container, ["Guest One", "Guest Two"])).toEqual(only("Guest One"));

    await act(async () => calls[0].reject(refusal("Trip is closed")));
    await untilShown("Trip is closed");
    expect(document.body.textContent).toContain("Trip is closed");
    expect(buttonsIn(container, "Guest One", "Done")[0].disabled).toBe(false);
    expect(container.textContent).not.toContain("Saving…");
    expect(dimmed(container, ["Guest One", "Guest Two"])).toEqual(NONE);

    await doublePress(buttonsIn(container, "Guest One", "Done")[0]);
    await act(async () => calls[1].reject(refusal("FORBIDDEN")));
    await untilShown("You do not have access to change this. Ask Operations or an Admin.");
    expect(document.body.textContent).not.toContain("FORBIDDEN");
    await unmount();
  });

  test("the row behind a decision form is dimmed while the form saves", async () => {
    const approvals = await mount(approvalsView(noopMutation, { formSavingRowId: "apr-b" }));
    expect(dimmed(approvals.container, ["APR-A", "APR-B"])).toEqual(only("APR-B"));
    await approvals.unmount();

    const rows = [expense("exp-a", "JC-A"), expense("exp-b", "JC-B")];
    const expenses = await mount(expensesView(rows, { formSavingRowId: "exp-a" }));
    expect(dimmed(expenses.container, ["JC-A", "JC-B"])).toEqual(only("JC-A"));
    await expenses.unmount();
  });
});
