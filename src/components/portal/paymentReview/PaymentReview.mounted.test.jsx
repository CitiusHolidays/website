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
let review;
let root;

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
    useMutation: (reference) => (args) => {
      calls.push([getFunctionName(reference), args]);
      return Promise.resolve(null);
    },
    useQuery: () => [],
  }));
  mock.module("@/lib/portal/trackedConvexSubscriptions", () => ({
    useTrackedQuery: () => review,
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

async function open(answer, role = "Finance") {
  review = answer;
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
  await open({ complete: true, on: false, rows: [] });
  expect(text()).toContain("Payment review is switched off");
  await act(async () => root.unmount());
  await open(undefined, "Sales");
  expect(text()).toContain("Payment review is not open to you");
});

test("nothing to check, and a list that was cut short", async () => {
  await open({ complete: false, on: true, rows: [] });
  expect(text()).toContain("Every payment matches.");
  expect(text()).toContain("only the newest of each kind are shown");
});

test("a payment opens beside the list with its words, and is marked with a reason", async () => {
  await open({
    complete: true,
    on: true,
    rows: [payment(), payment({ checked: { at: 1, by: "Asha", reason: "x" }, id: "booking:2" })],
  });
  expect(document.querySelectorAll("tbody tr")).toHaveLength(1);
  await openRow("Wrong amount paid, Made-up Yatra");
  const panel = document.querySelector('[role="dialog"]');
  expect(panel.textContent).toContain("INR 12,499.90 came in for a booking of INR 12,500");
  expect(panel.textContent).toContain("Refund it in Cashfree");
  expect(panel.textContent).toContain("cf-1");
  const reason = panel.querySelector("textarea");
  await act(async () => {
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
    complete: true,
    on: true,
    rows: [
      payment({ canCheck: false, invoiceId: "inv-1", kind: "invoice_overpaid", subject: "INV-1" }),
    ],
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
