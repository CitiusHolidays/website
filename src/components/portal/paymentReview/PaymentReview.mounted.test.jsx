import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act } from "react";
import { until } from "@/components/portal/portalTestWaits";
import { ROLE_PERMISSIONS } from "@/lib/portal/constants";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/payment-review",
});
const calls = [];
let access;
let parts;
let markAnswer = { alreadyBy: null };
/** The pages the server gives, by the cursor they are asked with; "first" is the first. */
let review;
const listeners = new Set();
let root;

/** Answers like the Convex client: an error is thrown, and every watch hears of a change. */
const convex = {
  watchQuery: (_reference, { cursor: asked }) => ({
    localQueryResult: () => {
      const answer = review?.[asked?.list ?? "first"];
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    },
    onUpdate: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  }),
};
const answerWith = async (answers) => {
  review = answers;
  // Answering can end a watch, so the list is taken before.
  const told = Array.from(listeners);
  await act(() => {
    for (const listener of told) {
      listener();
    }
  });
};

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const key of [
    "document",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "InputEvent",
    "MouseEvent",
    "PointerEvent",
    "KeyboardEvent",
    "MutationObserver",
  ]) {
    globalThis[key] = dom.window[key];
  }
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: dom.window.navigator,
  });
  const media = () => ({
    addEventListener: () => undefined,
    matches: false,
    removeEventListener: () => undefined,
  });
  dom.window.matchMedia = media;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  mock.module("convex/react", () => ({
    useConvex: () => convex,
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: (reference) => (args) => {
      calls.push([getFunctionName(reference), args]);
      return Promise.resolve(
        getFunctionName(reference).endsWith("undoCheck") ? { undone: false } : markAnswer
      );
    },
    useQuery: () => [],
  }));
  mock.module("@/components/portal/PortalAccessContext", () => ({
    usePortalServerAccess: () => access,
  }));
  mock.module("next/navigation", () => ({
    usePathname: () => "/portal/payment-review",
    useRouter: () => ({ replace: () => undefined }),
    useSearchParams: () => new URLSearchParams(),
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("@/components/portal/PortalToast"),
    import("@/components/portal/PortalConfirmDialog"),
    import("./PaymentReviewWorkspace"),
  ]);
  parts = Object.assign({}, ...loaded, { Page: loaded[3].default });
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  calls.length = 0;
  markAnswer = { alreadyBy: null };
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

const payment = (over) => ({
  amountMinor: 1_249_990,
  canCheck: true,
  checked: null,
  currency: "INR",
  expectedMinor: 1_250_000,
  id: "booking:1",
  invoiceId: null,
  kind: "booking_amount",
  paymentId: "cf-1",
  refundedMinor: 0,
  since: Date.parse("2026-12-30T06:00:00Z"),
  subject: "Made-up Yatra",
  ...over,
});
const text = () => document.body.textContent;
const button = (name) =>
  [...document.querySelectorAll("button")].find((node) => node.textContent.trim() === name);

const cursor = (list) => ({ at: 1, created: 1, list });
const page = (rows, over) => ({
  next: null,
  on: true,
  rows,
  unclear: false,
  wholeCompany: true,
  ...over,
});

async function open(answers, role = "Finance") {
  review = answers;
  access = { allowed: true, permissions: ROLE_PERMISSIONS[role], roles: [role] };
  const container = document.createElement("div");
  document.body.append(container);
  root = parts.createRoot(container);
  await act(async () =>
    root.render(
      <parts.PortalToastProvider>
        <parts.PortalConfirmProvider>
          <parts.Page />
        </parts.PortalConfirmProvider>
      </parts.PortalToastProvider>
    )
  );
}
async function openRow(name) {
  await act(async () => document.querySelector(`button[aria-label="Open ${name}"]`).click());
  await until(() => document.querySelector('[role="dialog"]'));
}

test("while it loads it does not say that every payment matches", async () => {
  await open(undefined);
  expect(text()).not.toContain("Every payment matches");
});

test("switched off, and not open to a role, each say so", async () => {
  await open({ first: page([], { on: false }) });
  expect(text()).toContain("Payment review is switched off");
  await act(async () => root.unmount());
  await open(undefined, "Sales");
  expect(text()).toContain("Payment review is not open to you");
});

test("nothing to check, for the whole company and for somebody who sees some invoices", async () => {
  await open({ first: page([]) });
  expect(text()).toContain("Every payment on record matches.");
  expect(text()).toContain(
    "If a customer says they paid and it is not here, look in Cashfree. That is also the only place to see older website payments without a booking."
  );
  await act(async () => root.unmount());
  await open({ first: page([], { wholeCompany: false }) }, "Operations Head");
  expect(text()).not.toContain("Every payment on record matches.");
  await answerWith({ first: page([], { unclear: true, wholeCompany: false }) });
  expect(text()).toContain("The CRM could not read a payment");
  expect(text()).not.toContain("matches.");
});

test("everything marked is not everything matching, and one press shows the marked ones", async () => {
  const mark = { at: 1, by: "Asha", checkId: "c", reason: "x" };
  await open({
    first: page([payment({ checked: mark }), payment({ checked: mark, id: "booking:2" })]),
  });
  expect(text()).toContain("Nothing left to check. 2 are marked as checked.");
  expect(text()).not.toContain("matches.");
  await act(async () => button("Show them").click());
  expect(document.querySelectorAll("tbody tr")).toHaveLength(2);
  expect(button("Show them")).toBeUndefined();
});

test("a page without problems is not the end: it reads on, and says so until then", async () => {
  await open({ first: page([], { next: cursor("two") }) });
  expect(text()).toContain("Still looking through the payments");
  expect(text()).not.toContain("matches.");
  await answerWith({ ...review, two: page([payment()]) });
  expect(text()).not.toContain("Still looking");
  expect(document.querySelectorAll("tbody tr")).toHaveLength(1);
});

test("a payment that comes later is there at once, and the pages after it are read again", async () => {
  await open({ first: page([]) });
  expect(text()).toContain("Every payment on record matches.");
  await answerWith({ first: page([], { next: cursor("two") }) });
  expect(text()).not.toContain("matches.");
  await answerWith({ ...review, two: page([payment()]) });
  expect(document.querySelectorAll("tbody tr")).toHaveLength(1);
  // While the end is asked for again, what was found stays on the screen.
  await answerWith({ first: page([], { next: cursor("three") }) });
  expect(document.querySelectorAll("tbody tr")).toHaveLength(1);
  expect(text()).toContain("Still looking through the payments");
  await answerWith({ ...review, three: page([]) });
  expect(text()).toContain("Every payment on record matches.");
});

test("a page that cannot be read is said, and is asked for again", async () => {
  await open({ first: page([], { next: cursor("two") }), two: new Error("offline") });
  expect(text()).toContain("Some payments could not be read");
  expect(text()).toContain("so this list says nothing about them");
  expect(text()).not.toContain("matches.");
  await act(async () => button("Try again").click());
  // The old error is not taken for the new answer.
  expect(text()).not.toContain("could not be read");
  expect(text()).not.toContain("matches.");
  await answerWith({ ...review, two: page([]) });
  await answerWith(review);
  expect(text()).toContain("Every payment on record matches.");
});

test("a list that never ends is said to be incomplete", async () => {
  await open({
    first: page([], { next: cursor("same") }),
    same: page([], { next: cursor("same") }),
  });
  await until(() => text().includes("This list is not complete yet"));
  expect(text()).not.toContain("matches.");
});

test("somebody who marks second hears who was first", async () => {
  markAnswer = { alreadyBy: "Asha" };
  await open({ first: page([payment()]) });
  await openRow("Wrong amount paid, Made-up Yatra");
  const reason = document.querySelector("textarea");
  await act(() => {
    const { set } = Object.getOwnPropertyDescriptor(
      dom.window.HTMLTextAreaElement.prototype,
      "value"
    );
    set.call(reason, "Agreed by phone");
    reason.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    document
      .querySelector('[role="dialog"] form')
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  );
  await until(() => text().includes("Asha had already marked it"));
  expect(text()).not.toContain("Marked as checked");
});

test("a payment opens beside the list with its words, and is marked with a reason", async () => {
  await open({
    first: page([
      payment(),
      payment({ checked: { at: 1, by: "Asha", checkId: "c", reason: "x" }, id: "booking:2" }),
    ]),
  });
  expect(document.querySelectorAll("tbody tr")).toHaveLength(1);
  await openRow("Wrong amount paid, Made-up Yatra");
  const panel = document.querySelector('[role="dialog"]');
  expect(panel.textContent).toContain("INR 12,499.90 came in for a booking of INR 12,500");
  expect(panel.textContent).toContain("Refund it in Cashfree");
  expect(panel.textContent).toContain("cf-1");
  const reason = panel.querySelector("textarea");
  await act(() => {
    const { set } = Object.getOwnPropertyDescriptor(
      dom.window.HTMLTextAreaElement.prototype,
      "value"
    );
    set.call(reason, "Agreed by phone");
    reason.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(button("Mark as checked").type).toBe("submit");
  await act(async () =>
    panel
      .querySelector("form")
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  );
  await until(() => calls.length > 0);
  expect(calls).toEqual([
    ["crm/paymentReview:markChecked", { id: "booking:1", reason: "Agreed by phone" }],
  ]);
});

test("a reader who may not change invoices gets the words and no way to mark", async () => {
  await open({
    first: page([
      payment({ canCheck: false, invoiceId: "inv-1", kind: "invoice_overpaid", subject: "INV-1" }),
    ]),
  });
  await openRow("More received than asked, INV-1");
  const panel = document.querySelector('[role="dialog"]');
  expect(panel.querySelector("textarea")).toBeNull();
  expect(button("Mark as checked")).toBeUndefined();
  expect(button("Close")).toBeDefined();
  expect(panel.querySelector("a").getAttribute("href")).toBe(
    "/portal/finance?open=invoice&id=inv-1"
  );
});
