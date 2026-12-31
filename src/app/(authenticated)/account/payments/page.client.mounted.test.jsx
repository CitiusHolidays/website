import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

/** What the live query says for each trip; undefined while it is silent. */
let live = {};
let refreshes = 0;
const router = {
  push: () => undefined,
  refresh: () => {
    refreshes += 1;
  },
};
mock.module("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery: (_query, args) => (args === "skip" ? undefined : live[args.journeyId]),
}));
mock.module("next/navigation", () => ({ useRouter: () => router }));
mock.module("@/lib/auth-client", () => ({ logout: () => Promise.resolve() }));
mock.module("@/components/account/AccountSidebar", () => ({ AccountHeader: () => null }));

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/account/payments",
});
const originalFetch = globalThis.fetch;
const invoice = (invoiceNumber, dueMinor = 100_000) => ({
  dueDate: null,
  dueMinor,
  id: invoiceNumber,
  invoiceNumber,
  openPayments: [],
  receivedMinor: 0,
  totalMinor: 100_000,
});
const A = [invoice("INV-A")];
const B = [invoice("INV-B")];
let createRoot;
let PaymentsClient;
let root;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  for (const name of ["Element", "Event", "HTMLElement", "HTMLInputElement", "Node"]) {
    globalThis[name] = dom.window[name];
  }
  ({ createRoot } = await import("react-dom/client"));
  ({ default: PaymentsClient } = await import("./page.client.js"));
  globalThis.fetch = () => new Promise(() => undefined);
});
afterEach(async () => {
  await act(() => root.unmount());
  document.body.replaceChildren();
  live = {};
  refreshes = 0;
});
afterAll(() => {
  globalThis.fetch = originalFetch;
  dom.window.close();
});

async function open(first) {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const show = (props) =>
    act(() =>
      root.render(
        <PaymentsClient
          invoiceIdOfPayment={null}
          journey={null}
          journeys={[]}
          paymentId={null}
          referenceNow={1}
          returnPath="/account/payments"
          user={{ name: "Asha" }}
          {...props}
        />
      )
    );
  await show(first);
  return { show, text: () => container.textContent };
}

describe("the invoices on the payment page", () => {
  test("are those of the trip in the address, while the live answer is still silent", async () => {
    live = { a: A };
    const page = await open({ initialInvoices: A, journeyId: "a" });
    expect(page.text()).toContain("INV-A");
    await page.show({ initialInvoices: B, journeyId: "b" });
    expect(page.text()).toContain("INV-B");
    expect(page.text()).not.toContain("INV-A");
  });

  test("go when payments are switched off, and do not come back with the page", async () => {
    live = { a: A };
    const props = { initialInvoices: A, journeyId: "a", paymentId: "payment_1" };
    const page = await open(props);
    live = { a: null };
    await page.show(props);
    expect(refreshes).toBe(1);
    expect(page.text()).not.toContain("Pay ₹");
    for (const answer of [null, undefined]) {
      live = { a: answer };
      // biome-ignore lint/performance/noAwaitInLoops: one state after the other.
      await page.show({ ...props, initialInvoices: null });
      expect(page.text()).not.toContain("INV-A");
      expect(page.text()).toContain("Checking your payment");
    }
  });

  test("follow the live answer, and keep it while the next one is on its way", async () => {
    live = { a: A };
    const props = { initialInvoices: A, journeyId: "a" };
    const page = await open(props);
    live = { a: [invoice("INV-A", 0)] };
    await page.show(props);
    expect(page.text()).toContain("Nothing due");
    live = {};
    await page.show(props);
    expect(page.text()).toContain("Nothing due");
  });
});
