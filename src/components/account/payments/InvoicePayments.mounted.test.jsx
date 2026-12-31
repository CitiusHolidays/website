import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/account/payments",
});
const originalFetch = globalThis.fetch;
const INVOICE = {
  dueDate: "2027-01-15",
  dueMinor: 15_000_000,
  id: "invoice_1",
  invoiceNumber: "INV-1",
  openPayments: [],
  receivedMinor: 10_000_000,
  totalMinor: 25_000_000,
};
const STATUS = {
  amountMinor: 15_000_000,
  invoiceId: "invoice_1",
  message: "Words from the server.",
  paidMinor: 0,
};
let createRoot;
let InvoicePayments;
let requests;
let answers;
let mounted;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  for (const name of ["Element", "Event", "HTMLElement", "HTMLInputElement", "Node"]) {
    globalThis[name] = dom.window[name];
  }
  dom.window.HTMLElement.prototype.attachEvent = () => undefined;
  dom.window.HTMLElement.prototype.detachEvent = () => undefined;
  ({ createRoot } = await import("react-dom/client"));
  ({ InvoicePayments } = await import("./InvoicePayments"));
});
beforeEach(() => {
  requests = [];
  answers = [];
  globalThis.fetch = (url, init = {}) => {
    requests.push({ body: init.body && JSON.parse(init.body), url: String(url) });
    const answer = answers.shift() ?? new Promise(() => undefined);
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  };
});
afterEach(async () => {
  await act(() => mounted.unmount());
  globalThis.fetch = originalFetch;
  document.body.replaceChildren();
});
afterAll(() => dom.window.close());

async function show(props = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  mounted = createRoot(container);
  await act(() =>
    mounted.render(
      <InvoicePayments
        firstId={null}
        invoices={[INVOICE]}
        name="Asha Example"
        paymentId={null}
        returnPath="/account/payments"
        {...props}
      />
    )
  );
  const again = (next) =>
    act(() =>
      mounted.render(
        <InvoicePayments
          firstId={null}
          invoices={[INVOICE]}
          name="Asha Example"
          paymentId={null}
          returnPath="/account/payments"
          {...props}
          {...next}
        />
      )
    );
  const button = (words) =>
    [...container.querySelectorAll("button")].find((one) => one.textContent.startsWith(words));
  return {
    again,
    button,
    press: (words) => act(async () => button(words).click()),
    text: () => container.textContent,
  };
}

const refused = (code, more = {}) =>
  Response.json({ code, error: `Words of ${code}.`, ...more }, { status: 409 });
const told = (payment) => Response.json({ payment: { ...STATUS, ...payment } });

describe("coming back from the payment page", () => {
  test("says it is checking, not paid, until the server has answered", async () => {
    let answer;
    answers = [
      new Promise((resolve) => {
        answer = resolve;
      }),
    ];
    const page = await show({ paymentId: "payment_1" });
    expect(page.text()).toContain("Checking your payment");
    expect(page.text()).not.toContain("Paid");
    await act(async () => answer(told({ paidMinor: 15_000_000, state: "paid" })));
    expect(page.text()).toContain("Paid · ₹1,50,000.00");
  });

  test("a payment on its way takes Pay away, and no answer says neither paid nor unpaid", async () => {
    answers = [told({ state: "processing" })];
    const page = await show({ paymentId: "payment_1" });
    expect(page.text()).toContain("on its way");
    expect(page.button("Pay")).toBeUndefined();
    await act(() => mounted.unmount());
    answers = [new Error("offline")];
    const lost = await show({ paymentId: "payment_1" });
    expect(lost.text()).toContain("We could not check your payment");
    expect(lost.text()).not.toContain("Paid");
  });

  test("with payments switched off, the payment is told and nothing can be paid", async () => {
    answers = [told({ paidMinor: 15_000_000, state: "paid" })];
    const page = await show({ invoices: null, paymentId: "payment_1" });
    expect(page.text()).toContain("Paid");
    expect(page.button("Pay")).toBeUndefined();
  });
});

describe("pressing Pay", () => {
  test("a double press sends one request", async () => {
    const page = await show();
    await act(() => {
      page.button("Pay").click();
      page.button("Pay")?.click();
    });
    expect(requests).toHaveLength(1);
    expect(page.text()).toContain("Opening the payment page");
  });

  test("keeps its id after a lost answer, and takes a new one when the code says so", async () => {
    answers = [new Error("offline"), refused("request_used"), refused("nothing_due")];
    const page = await show();
    await page.press("Pay");
    expect(page.text()).toContain("The payment page did not open");
    await page.press("Pay");
    expect(page.text()).toContain("Words of request_used.");
    await page.press("Pay");
    const [first, second, third] = requests.map(({ body }) => body.requestId);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
    expect(page.button("Pay")).toBeUndefined();
  });

  test("another amount than the button said is shown before the page opens", async () => {
    answers = [
      Response.json({
        payment: {
          amountMinor: 5_000_000,
          openUrl: "https://pay.example.test/1",
          paymentId: "payment_2",
        },
      }),
    ];
    const page = await show();
    await page.press("Pay");
    expect(page.button("Continue to pay ₹50,000.00")).toBeDefined();
  });

  test("a payment the server names is looked up, and an unconfirmed one has to wait", async () => {
    answers = [
      refused("payment_processing", { paymentId: "payment_3" }),
      told({ state: "processing" }),
    ];
    const page = await show();
    await page.press("Pay");
    expect(requests.at(-1).url).toBe("/api/account/invoice-payments/payment_3");
    expect(page.text()).toContain("on its way");
    await act(() => mounted.unmount());
    answers = [refused("payment_unconfirmed")];
    const other = await show();
    await other.press("Pay");
    expect(other.button("Pay")).toBeUndefined();
    expect(other.button("Try again in two minutes").disabled).toBe(true);
  });

  test("asks for the phone number the payment page needs", async () => {
    answers = [refused("phone_required")];
    const page = await show();
    await page.press("Pay");
    expect(page.text()).toContain("Your phone number is needed");
    await page.press("Save and continue");
    expect(page.text()).toContain("Start with your country code");
    expect(requests).toHaveLength(1);
  });
});

// Found by review: the page that was offered was opened later without asking the server again.
describe("a payment page the server named earlier", () => {
  const pageFor = (amountMinor, paymentId = "payment_2") =>
    Response.json({
      payment: { amountMinor, openUrl: `https://pay.example.test/${paymentId}`, paymentId },
    });

  test("is not offered any more once nothing is due", async () => {
    answers = [pageFor(16_000_000)];
    const page = await show();
    await page.press("Pay");
    expect(page.button("Continue to pay")).toBeDefined();
    await page.again({ invoices: [{ ...INVOICE, dueMinor: 0, receivedMinor: 25_000_000 }] });
    expect(page.text()).toContain("Nothing due");
    expect(page.button("Continue to pay")).toBeUndefined();
  });

  test("is not offered for the old sum after the price went down", async () => {
    answers = [pageFor(16_000_000)];
    const page = await show();
    await page.press("Pay");
    await page.again({ invoices: [{ ...INVOICE, dueMinor: 5_000_000, totalMinor: 15_000_000 }] });
    expect(page.button("Continue to pay")).toBeUndefined();
    expect(page.button("Pay ₹50,000.00")).toBeDefined();
  });

  test("is asked for again on every press, and a further change is shown, not opened", async () => {
    answers = [pageFor(16_000_000), pageFor(17_000_000, "payment_3"), refused("nothing_due")];
    const page = await show();
    await page.press("Pay");
    await page.press("Continue to pay ₹1,60,000.00");
    expect(requests).toHaveLength(2);
    expect(page.button("Continue to pay ₹1,70,000.00")).toBeDefined();
    await page.press("Continue to pay ₹1,70,000.00");
    expect(requests).toHaveLength(3);
    expect(page.text()).toContain("Words of nothing_due.");
    expect(page.button("Continue to pay")).toBeUndefined();
  });

  test("a page the browser restored forgets the offer", async () => {
    answers = [pageFor(16_000_000)];
    const page = await show();
    await page.press("Pay");
    const event = new dom.window.Event("pageshow");
    Object.defineProperty(event, "persisted", { value: true });
    await act(() => dom.window.dispatchEvent(event));
    expect(page.button("Continue to pay")).toBeUndefined();
    expect(page.button("Pay ₹1,50,000.00").disabled).toBe(false);
  });
});

describe("after a press", () => {
  test("Try again asks for the sum its page asks for, not for all that is due", async () => {
    const originalTimeout = globalThis.setTimeout;
    let wake;
    globalThis.setTimeout = (work, ms, ...more) => {
      if (ms === 120_000) {
        wake = work;
        return 0;
      }
      return originalTimeout(work, ms, ...more);
    };
    try {
      answers = [
        refused("payment_unconfirmed"),
        Response.json({
          payment: {
            amountMinor: 3_000_000,
            openUrl: "https://pay.example.test/3",
            paymentId: "payment_3",
          },
        }),
      ];
      const page = await show({
        invoices: [
          {
            ...INVOICE,
            openPayments: [
              { amountMinor: 3_000_000, madeBy: "citius" },
              { amountMinor: 2_000_000, madeBy: "citius" },
            ],
          },
        ],
      });
      await page.press("Pay ₹30,000.00");
      await act(() => wake());
      await page.press("Try again");
      expect(requests).toHaveLength(2);
      expect(page.text()).not.toContain("The amount changed");
    } finally {
      globalThis.setTimeout = originalTimeout;
    }
  });

  test("Pay comes back when the invoice changes after a refusal", async () => {
    answers = [refused("nothing_due")];
    const page = await show();
    await page.press("Pay");
    expect(page.button("Pay")).toBeUndefined();
    await page.again({ invoices: [{ ...INVOICE, dueMinor: 6_000_000 }] });
    expect(page.button("Pay ₹60,000.00")).toBeDefined();
    expect(page.text()).not.toContain("Words of nothing_due.");
  });

  test("a sum that changes during the press is said, with the button for the new one", async () => {
    let answer;
    answers = [
      new Promise((resolve) => {
        answer = resolve;
      }),
    ];
    const page = await show();
    await page.press("Pay");
    await page.again({ invoices: [{ ...INVOICE, dueMinor: 6_000_000 }] });
    await act(async () =>
      answer(
        Response.json({
          payment: {
            amountMinor: 6_000_000,
            openUrl: "https://pay.example.test/6",
            paymentId: "payment_6",
          },
        })
      )
    );
    expect(page.text()).toContain("The amount changed. Please press again");
    expect(page.button("Pay ₹60,000.00").disabled).toBe(false);
    expect(page.button("Continue to pay")).toBeUndefined();
    await page.press("Pay ₹60,000.00");
    expect(page.text()).not.toContain("The amount changed");
  });

  test("focus goes to what replaced the button, and never to a button", async () => {
    answers = [refused("phone_required")];
    const page = await show();
    page.button("Pay").focus();
    await page.press("Pay");
    expect(document.activeElement.getAttribute("name")).toBe("phoneNumber");
    await act(() => mounted.unmount());
    document.body.replaceChildren();
    answers = [refused("too_many_tries")];
    const other = await show();
    other.button("Pay").focus();
    await other.press("Pay");
    expect(document.activeElement.getAttribute("role")).toBe("status");
  });
});

// Found by review: a part that was paid was called a changed amount.
test("the customer's own payment coming in is not a changed amount, staff's change still is", async () => {
  const open = { ...INVOICE, openPayments: [{ amountMinor: 200_000, madeBy: "citius" }] };
  const received = { dueMinor: 14_800_000, receivedMinor: 10_200_000 };
  for (const [now, isSaid] of [
    [{ ...INVOICE, ...received }, false],
    [{ ...open, ...received }, true],
    [{ ...INVOICE, dueMinor: 14_800_000, totalMinor: 24_800_000 }, true],
  ]) {
    answers = [refused("payment_processing", { paymentId: "payment_3" })];
    // biome-ignore lint/performance/noAwaitInLoops: one page after the other.
    const page = await show({ invoices: [open] });
    await page.press("Pay");
    await page.again({ invoices: [now] });
    expect(page.text().includes("The amount changed")).toBe(isSaid);
    await act(() => mounted.unmount());
  }
  await show();
});

test("an answer that comes after the minute still counts", async () => {
  const originalInterval = globalThis.setInterval;
  const originalNow = Date.now;
  const delayed = Promise.withResolvers();
  let tick;
  let now = 1000;
  Date.now = () => now;
  globalThis.setInterval = (work, ms, ...args) => {
    if (ms === 4000) {
      tick = work;
      return 0;
    }
    return originalInterval(work, ms, ...args);
  };
  try {
    answers = [delayed.promise];
    const page = await show({ paymentId: "payment_1" });
    now += 61_000;
    await act(() => tick());
    expect(page.text()).toContain("We could not check your payment");
    await page.press("Check again");
    expect(requests).toHaveLength(2);
    await act(async () => delayed.resolve(told({ paidMinor: 15_000_000, state: "paid" })));
    expect(page.text()).toContain("Paid · ₹1,50,000.00");
    expect(page.button("Check again")).toBeUndefined();
  } finally {
    globalThis.setInterval = originalInterval;
    Date.now = originalNow;
  }
});

test("independent probe: an old reply does not navigate after the live balance changed", async () => {
  const originalAddress = window.location.href;
  const delayed = Promise.withResolvers();
  answers = [delayed.promise];
  const page = await show();
  await page.press("Pay");
  await page.again({ invoices: [{ ...INVOICE, dueMinor: 10_000_000 }] });
  try {
    await act(async () =>
      delayed.resolve(
        Response.json({
          payment: {
            amountMinor: 15_000_000,
            openUrl: "https://pay.example.test/old",
            paymentId: "payment_old",
          },
        })
      )
    );
    expect(window.location.href).toBe(originalAddress);
  } finally {
    window.history.replaceState(null, "", originalAddress);
  }
});

test("independent probe: an unanswered status allows Check again after one minute", async () => {
  const originalInterval = globalThis.setInterval;
  const originalNow = Date.now;
  let tick;
  let now = 1000;
  Date.now = () => now;
  globalThis.setInterval = (work, ms, ...args) => {
    if (ms === 4000) {
      tick = work;
      return 0;
    }
    return originalInterval(work, ms, ...args);
  };
  try {
    const page = await show({ paymentId: "payment_1" });
    expect(requests).toHaveLength(1);
    now += 61_000;
    await act(() => tick());
    expect(page.button("Check again")).toBeDefined();
  } finally {
    globalThis.setInterval = originalInterval;
    Date.now = originalNow;
  }
});

test("independent probe: a late payment supersedes a closed-unpaid notice", async () => {
  const originalInterval = globalThis.setInterval;
  let tick;
  globalThis.setInterval = (work, ms, ...args) => {
    if (ms === 4000) {
      tick = work;
      return 0;
    }
    return originalInterval(work, ms, ...args);
  };
  try {
    answers = [told({ state: "failed" })];
    const page = await show({ paymentId: "payment_1" });
    expect(page.text()).toContain("Not paid");
    answers = [told({ paidMinor: 15_000_000, state: "paid" })];
    await page.again({ invoices: [{ ...INVOICE, dueMinor: 0, receivedMinor: 25_000_000 }] });
    await act(() => tick());
    expect(page.text()).toContain("Nothing due");
    expect(page.text()).not.toContain("Not paid");
  } finally {
    globalThis.setInterval = originalInterval;
  }
});
