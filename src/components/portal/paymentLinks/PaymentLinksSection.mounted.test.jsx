import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { act } from "react";
import {
  click,
  closeTestBrowser,
  endPage,
  openListPage,
  openTestBrowser,
  press,
  server,
  settle,
  until,
} from "../record/recordListTestPage";
import { OPERATION_REFERENCE_TICK_MS } from "../workspace/usePortalReferenceClock";

const DAY = 24 * 60 * 60 * 1000;
const INVOICE = {
  balanceAmount: 45_000,
  clientName: "Acme",
  dueDate: "2026-12-01",
  expectedAmount: 60_000,
  id: "invoice-1",
  invoiceNumber: "CIT/26/0042",
  jobCardId: "job-1",
  jobCode: "JC-101",
  receivedAmount: 15_000,
  status: "Overdue",
};
const LINK = {
  amountMinor: 1_500_000,
  canCancel: true,
  checkedAfterEnd: false,
  createdAt: new Date(Date.now() - DAY).toISOString(),
  createdByName: "Asha Mills",
  customerName: "Rohan Sharma",
  expiresAt: new Date(Date.now() + 6 * DAY).toISOString(),
  id: "link-1",
  purpose: "Bali trip deposit",
  receivedMinor: 0,
  refundedMinor: 0,
  sentTo: { email: true, emailHint: "r•••@example.com", phoneEnding: "3210", sms: true },
  status: "active",
  url: "https://payments.example/links/one",
};
const PHONE = "98765 43210";
const MADE = { id: "link-2", status: "active", url: "https://payments.example/links/two" };
const MANAGER = ["Accounts Head"];
const READER = ["Operations Head"];

let answers;
let sent;
let copied;
const realFetch = globalThis.fetch;

const reply = (body, status = 200) => Response.json(body, { status });
const list = (links = [], rest = {}) => {
  server.reads["crm/paymentLinks:listForInvoice"] = () => ({
    canManage: true,
    enabled: true,
    links,
    ...rest,
  });
};

beforeAll(openTestBrowser);
afterAll(() => {
  globalThis.fetch = realFetch;
  closeTestBrowser();
});
afterEach(endPage);
beforeEach(() => {
  server.pages = {};
  server.reads = { "crm/finance:getInvoiceListRow": () => INVOICE };
  server.onCall = () => undefined;
  answers = [];
  sent = [];
  copied = [];
  globalThis.fetch = async (path, init) => {
    sent.push({ body: JSON.parse(init.body), path: String(path) });
    const answer = answers.shift();
    return await (answer instanceof Function ? answer() : answer);
  };
  Object.defineProperty(globalThis.navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text) => copied.push(text) },
  });
  list();
});

const open = (roles = MANAGER) =>
  openListPage({
    path: "/portal/finance",
    roles,
    search: "?open=invoice&id=invoice-1",
    view: "finance",
  });

const section = (page) =>
  [...page.drawer().querySelectorAll("section")].find(
    (candidate) => candidate.querySelector("h3")?.textContent === "Payment links"
  );
const words = (page) => section(page).textContent.replace(/\s+/g, " ");
const button = (page, name) => page.button(name, section(page));
const field = (page, name) => section(page).querySelector(`[data-field-key="${name}"]`);
const errorOf = (page, name) => {
  const ids = field(page, name).getAttribute("aria-describedby") ?? "";
  return ids
    .split(" ")
    .filter((id) => id.endsWith("-error"))
    .map((id) => document.getElementById(id).textContent)
    .join("");
};

async function type(page, name, value) {
  const input = field(page, name);
  const { set } = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
  await act(() => {
    set.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

async function openForm(roles) {
  const page = await open(roles);
  await click(button(page, "New link"));
  return page;
}

const SEND = "Create and send link";
const SENT_OR_OPEN = /Sent by|texted|open until|Expire/i;
const ANY_STEP = /Cashfree|Received already|rupees/;
const ENDED = { expiresAt: new Date(Date.now() - DAY).toISOString() };
const balance = (balanceAmount) => {
  // One object, as the server gives the same answer until something changes.
  const row = { ...INVOICE, balanceAmount };
  server.reads["crm/finance:getInvoiceListRow"] = () => row;
};
const saying = (page, text) =>
  [...section(page).querySelectorAll("p, span")].findLast((node) =>
    node.textContent.includes(text)
  );
const pill = (page) => section(page).querySelector('li [role="img"]');
const dialogText = () =>
  document.querySelector('[data-testid="portal-confirm-dialog"]')?.textContent ?? "";
const pressInDialog = async (name) => {
  await click(document.querySelector(`[data-testid="portal-confirm-${name}"]`));
  await settle(30);
};
/** Opens the page with a clock that a test can move on by `later` milliseconds. */
async function openWithClock() {
  const { now } = Date;
  const { setInterval } = globalThis;
  const ticks = [];
  globalThis.setInterval = (tick, wait, ...rest) => {
    if (wait === OPERATION_REFERENCE_TICK_MS) {
      ticks.push(tick);
    }
    return setInterval(tick, wait, ...rest);
  };
  const page = await open();
  globalThis.setInterval = setInterval;
  const after = async (later) => {
    Date.now = () => now() + later;
    await act(() => {
      for (const tick of ticks) {
        tick();
      }
    });
    Date.now = now;
  };
  return { after, page };
}

test("Who may only read Finance sees the links and can change nothing", async () => {
  list([{ ...LINK, canCancel: false }], { canManage: false });
  const page = await open(READER);
  expect(words(page)).toContain("INR 15,000");
  expect(words(page)).toContain("Waiting for payment");
  expect(words(page)).toContain(
    "Sent by text to the number ending 3210 and by email to r•••@example.com"
  );
  expect(words(page)).toContain("Made by Asha Mills");
  expect(section(page).querySelectorAll("button")).toHaveLength(0);
});

test("Finance staff can also copy, check, cancel and make one", async () => {
  list([LINK]);
  const page = await open();
  const names = [...section(page).querySelectorAll("button")].map(({ textContent }) => textContent);
  expect(names).toEqual(["New link", "Copy link", "Check status", "Cancel link"]);
  expect(words(page)).toContain("Payments in rupees are added to this invoice automatically.");
  await click(button(page, "Copy link"));
  expect(copied).toEqual([LINK.url]);
});

test("A link is made from the filled in form and shown to copy", async () => {
  const page = await openForm();
  expect(field(page, "amount").value).toBe("45,000");
  expect(field(page, "customerName").value).toBe("Acme");
  expect(field(page, "purpose").value).toBe("Invoice CIT/26/0042");
  expect(document.activeElement).toBe(field(page, "amount"));
  await type(page, "amount", "25000");
  await type(page, "customerPhone", PHONE);
  answers = [reply(MADE)];
  await click(button(page, SEND));
  await until(() => button(page, "Done"));
  expect(sent).toHaveLength(1);
  const { clientRequestId, ...body } = sent[0].body;
  expect(clientRequestId.length).toBeGreaterThan(8);
  expect(sent[0].path).toBe("/api/portal/payment-links");
  expect(body).toEqual({
    amount: 25_000,
    customerName: "Acme",
    customerPhone: PHONE,
    expiresInDays: 7,
    invoiceId: "invoice-1",
    purpose: "Invoice CIT/26/0042",
    sendEmail: false,
    sendSms: true,
  });
  expect(words(page)).toContain("Link ready: INR 25,000 for Acme");
  expect(words(page)).toContain("Cashfree is sending it by text to the number ending 3210.");
  expect(words(page)).toContain(MADE.url);
  expect(document.activeElement).toBe(button(page, "Copy link"));
  await click(button(page, "Copy link"));
  expect(copied).toEqual([MADE.url]);
  // What was typed stays out of the page, the address and storage.
  expect(document.body.innerHTML).not.toContain(PHONE);
  expect(window.location.href).not.toContain("98765");
  expect(JSON.stringify({ ...window.localStorage, ...window.sessionStorage })).not.toContain(
    "98765"
  );
  await click(button(page, "Done"));
  expect(words(page)).not.toContain("Link ready");
  expect(document.activeElement).toBe(button(page, "New link"));
});

test("Problems are said at their fields and nothing is sent", async () => {
  list([LINK]);
  const page = await openForm();
  expect(words(page)).toContain("Up to INR 30,000");
  await type(page, "amount", "40000");
  await type(page, "customerPhone", "12345");
  await click([...section(page).querySelectorAll('[role="checkbox"]')][1]);
  await click(button(page, SEND));
  expect(errorOf(page, "amount").replaceAll("\u00a0", " ")).toBe("Enter INR 30,000 or less.");
  expect(errorOf(page, "customerPhone")).toContain("10 digit Indian mobile number");
  expect(errorOf(page, "customerEmail")).toContain("Enter an email address");
  expect(document.activeElement).toBe(field(page, "amount"));
  expect(sent).toHaveLength(0);
});

test("Two presses at once make one link", async () => {
  const page = await openForm();
  await type(page, "customerPhone", PHONE);
  const { promise, resolve } = Promise.withResolvers();
  answers = [promise];
  const form = section(page).querySelector("form");
  await act(() => {
    form.requestSubmit();
    form.requestSubmit();
  });
  await settle();
  await click(section(page).querySelector('[type="submit"]'));
  expect(sent).toHaveLength(1);
  expect(section(page).querySelector('[type="submit"]').textContent).toBe("Creating…");
  expect(button(page, "Cancel").disabled).toBe(true);
  await act(async () => resolve(reply(MADE)));
  await until(() => button(page, "Done"));
  expect(sent).toHaveLength(1);
});

test("A try without an answer keeps the text and is sent again as the same request", async () => {
  const page = await openForm();
  await type(page, "amount", "25000");
  await type(page, "customerPhone", PHONE);
  answers = [Promise.reject(new TypeError("offline"))];
  answers[0].catch(() => undefined);
  await click(button(page, SEND));
  expect(words(page)).toContain("it will not make a second one");
  expect(document.activeElement.getAttribute("role")).toBe("alert");
  expect(field(page, "customerPhone").value).toBe(PHONE);
  // The first try is on the list by now and holds the rest of the balance: it is this same link.
  list([{ ...LINK, amountMinor: 2_500_000, status: "creating", url: null }]);
  await act(async () => page.redraw());
  answers = [reply(MADE)];
  await click(button(page, SEND));
  await until(() => button(page, "Done"));
  expect(sent).toHaveLength(2);
  expect(sent[1].body).toEqual(sent[0].body);
});

test("Refused details keep the text, and the corrected ones are a new request", async () => {
  const page = await openForm();
  await type(page, "customerPhone", PHONE);
  const refusal = "Cashfree did not accept these details, so no link was made.";
  answers = [reply({ error: refusal, newRequest: true }, 400), reply(MADE)];
  await click(button(page, SEND));
  expect(words(page)).toContain(refusal);
  expect(field(page, "customerPhone").value).toBe(PHONE);
  await click(button(page, SEND));
  await until(() => button(page, "Done"));
  expect(sent[1].body.clientRequestId).not.toBe(sent[0].body.clientRequestId);
});

test("Only the server says when a request is used up, whatever its words and status", async () => {
  const page = await openForm();
  await type(page, "customerPhone", PHONE);
  answers = [
    reply({ error: "Cashfree is busy. Wait a minute." }, 503),
    reply({ error: "Enter a valid email address" }, 400),
    reply({ error: "Ask for less. Open a new form for another link" }, 409),
    reply({ error: "That link may already have gone out.", newRequest: true }, 409),
    reply({ error: "Cashfree did not accept this site's settings.", newRequest: true }, 503),
    reply(MADE),
  ];
  for (const said of ["is busy", "valid email", "Ask for less", "already have gone", "settings"]) {
    // biome-ignore lint/performance/noAwaitInLoops: each press waits for the last one's answer.
    await click(button(page, SEND));
    expect(words(page)).toContain(said);
  }
  await click(button(page, SEND));
  await until(() => button(page, "Done"));
  const [first, ...later] = sent.map(({ body }) => body.clientRequestId);
  expect(later.slice(0, 3)).toEqual([first, first, first]);
  expect(new Set([first, ...later]).size).toBe(3);
});

test("Leaving a form with typed text asks first", async () => {
  const page = await openForm();
  await type(page, "customerPhone", PHONE);
  await press("Escape");
  await settle(30);
  expect(document.querySelector('[data-testid="portal-confirm-dialog"]')).not.toBeNull();
  await click(document.querySelector('[data-testid="portal-confirm-cancel"]'));
  await settle(30);
  expect(field(page, "customerPhone").value).toBe(PHONE);
});

test("Cancel asks first, then cancels that link", async () => {
  list([LINK]);
  const page = await open();
  await click(button(page, "Cancel link"));
  await settle(30);
  const dialog = document.querySelector('[data-testid="portal-confirm-dialog"]');
  expect(dialog.textContent).toContain("Cancel this payment link?");
  expect(sent).toHaveLength(0);
  answers = [reply({ status: "cancelled" })];
  list([{ ...LINK, canCancel: false, status: "cancelled" }]);
  await click(document.querySelector('[data-testid="portal-confirm-submit"]'));
  await settle(30);
  expect(sent).toEqual([{ body: {}, path: "/api/portal/payment-links/link-1/cancel" }]);
  await act(async () => page.redraw());
  expect(words(page)).toContain("Cancelled");
  expect(button(page, "Cancel link")).toBeUndefined();
});

test("Check says what it found, also when it failed", async () => {
  list([{ ...LINK, canCancel: false, status: "creating", url: null }]);
  const page = await open();
  expect(words(page)).toContain("Not confirmed");
  expect(words(page)).toContain("Press Check status.");
  answers = [
    reply({ error: "Cashfree did not answer. Nothing changed here." }, 502),
    reply({ message: "Cashfree has no such link yet.", status: "creating" }),
  ];
  await click(button(page, "Check status"));
  expect(section(page).querySelector('[role="alert"]').textContent).toContain("did not answer");
  await click(button(page, "Check status"));
  expect(section(page).querySelector('[role="alert"]')).toBeNull();
  expect(words(page)).toContain("Cashfree has no such link yet.");
});

test("A link past its time asks for a check, and can be cancelled if Cashfree still has it open", async () => {
  const over = { ...LINK, expiresAt: new Date(Date.now() - DAY).toISOString() };
  list([{ ...over, amountMinor: 4_500_000 }]);
  const page = await open();
  expect(words(page)).toContain("may have been paid just before it expired. Press Check status.");
  expect(words(page)).toContain("Press Check status on it before you make a new one.");
  expect(button(page, "New link")).toBeUndefined();
  expect(button(page, "Cancel link")).toBeUndefined();
  answers = [reply({ message: "Cashfree still shows it open.", status: "active" })];
  await click(button(page, "Check status"));
  expect(words(page)).toContain("Cashfree still shows it open.");
  expect(button(page, "Cancel link")).toBeDefined();
  // Closed by a later check: the row says so and keeps the focus its button had.
  answers = [reply({ message: "It is closed here.", status: "expired" })];
  button(page, "Check status").focus();
  await click(button(page, "Check status"));
  list([{ ...over, amountMinor: 4_500_000, canCancel: false, status: "expired" }]);
  await act(async () => page.redraw());
  expect(words(page)).toContain("It is closed here.");
  expect(words(page)).not.toContain("Press Check status");
  expect(button(page, "New link")).toBeDefined();
  expect(document.activeElement.tagName).toBe("LI");
});

test("Switched off: says who can turn it on, and links already made can still be looked after", async () => {
  list([LINK], { enabled: false });
  const page = await open();
  expect(words(page)).toContain(
    "“Cashfree payment links” in Settings, under Live feature controls"
  );
  expect(button(page, "New link")).toBeUndefined();
  expect(button(page, "Check status")).toBeDefined();
  expect(button(page, "Cancel link")).toBeDefined();
});

test("Nothing left to ask, or all of it asked already: no new link", async () => {
  server.reads["crm/finance:getInvoiceListRow"] = () => ({ ...INVOICE, balanceAmount: 0 });
  const settled = await open();
  expect(words(settled)).toContain("This invoice has nothing left to ask for.");
  expect(button(settled, "New link")).toBeUndefined();
  await endPage();
  server.reads["crm/finance:getInvoiceListRow"] = () => INVOICE;
  list([{ ...LINK, amountMinor: 4_500_000 }]);
  const promised = await open();
  expect(words(promised)).toContain(
    "Open links already ask for everything this invoice still owes."
  );
  expect(button(promised, "New link")).toBeUndefined();
});

test("Every state is said in plain words, with only the actions it allows", async () => {
  const state = (id, status, rest = {}) => ({ ...LINK, canCancel: false, id, status, ...rest });
  // Exactly what the first two links brought in rupees.
  server.reads["crm/finance:getInvoiceListRow"] = () => ({ ...INVOICE, receivedAmount: 25_000 });
  list([
    state("a", "paid", { receivedMinor: 1_500_000 }),
    state("b", "part_refunded", { receivedMinor: 1_000_000, refundedMinor: 500_000 }),
    state("c", "refunded", { refundedMinor: 1_500_000 }),
    state("d", "expired"),
    state("e", "failed", { url: null }),
    state("f", "active", { canCancel: true, ...ENDED }),
    state("g", "active", { canCancel: true, checkedAfterEnd: true, ...ENDED }),
    state("h", "creating", { url: null }),
    state("i", "cancelled"),
    state("j", "active", {
      paidInOtherCurrency: { amountMinor: 9900, currency: "USD", leftMinor: 9900 },
    }),
    state("k", "active", {
      paidInOtherCurrency: { amountMinor: 9900, currency: "USD", leftMinor: 0 },
    }),
  ]);
  const page = await open();
  const rows = [...section(page).querySelectorAll("li")].map((row) => ({
    actions: [...row.querySelectorAll("button")].map(({ textContent }) => textContent),
    text: row.textContent.replace(/\s+/g, " "),
  }));
  const expected = [
    ["Paid", "INR 15,000 received"],
    ["Part refunded", "INR 5,000 refunded, INR 10,000 kept"],
    ["Refunded", "INR 15,000 refunded"],
    ["Expired", "Expired"],
    ["Not created", "the customer got nothing"],
    ["Expired, not checked", "Press Check status."],
    ["Expired, not closed", "Press Cancel link."],
    ["Not confirmed", "Press Check status."],
    ["Cancelled", "Sent by text"],
    [
      "Paid in USD",
      "USD 99 received, not counted on this invoice",
      "Refund it in Cashfree and send a new link, or add its value in rupees to Received.",
    ],
    ["Refunded", "USD 99 received, all refunded"],
  ];
  for (const [index, texts] of expected.entries()) {
    for (const text of texts) {
      expect(rows[index].text).toContain(text);
    }
  }
  // A link that money came in on no longer says how it was sent or until when it was open.
  for (const index of [0, 1, 2, 9, 10]) {
    expect(rows[index].text).not.toMatch(SENT_OR_OPEN);
    expect(rows[index].text).toContain("Made by Asha Mills on ");
  }
  expect(rows.map(({ actions }) => actions)).toEqual([
    [],
    [],
    [],
    [],
    [],
    ["Check status"],
    ["Check status", "Cancel link"],
    ["Check status"],
    [],
    [],
    [],
  ]);
});

test("A link paid in dollars does not stop a new one for the rupees that are still owed", async () => {
  const paidInOtherCurrency = { amountMinor: 9900, currency: "USD", leftMinor: 9900 };
  list([{ ...LINK, amountMinor: 4_500_000, canCancel: false, paidInOtherCurrency }]);
  const page = await open();
  expect(button(page, "New link")).toBeTruthy();
  expect(words(page)).not.toContain("Open links already ask");
});

test("The value of the dollars may be in Received already: the row says so, and only then", async () => {
  const paidInOtherCurrency = { amountMinor: 9900, currency: "USD", leftMinor: 9900 };
  const received = (receivedAmount) => {
    server.reads["crm/finance:getInvoiceListRow"] = () => ({ ...INVOICE, receivedAmount });
  };
  const inDollars = { ...LINK, canCancel: false, paidInOtherCurrency };
  const inRupees = {
    ...LINK,
    canCancel: false,
    id: "two",
    receivedMinor: 1_500_000,
    status: "paid",
  };
  list([inDollars, inRupees]);
  received(15_000);
  const plain = await open();
  expect(words(plain)).toContain("USD 99 received, not counted on this invoice");
  expect(words(plain)).toContain("Refund it in Cashfree and send a new link");
  expect(words(plain)).not.toContain("Received already shows");
  await endPage();
  received(23_000);
  const added = await open();
  expect(words(added)).toContain("USD 99 received, not added automatically");
  expect(words(added)).toContain(
    "Received already shows INR 23,000. If that includes this payment, there is nothing more to do here."
  );
  expect(words(added)).not.toContain("not counted");
  expect(words(added)).not.toContain("Refund it");
  await endPage();
  // They lowered the rupees of the link and may have typed the dollars' value.
  received(14_000);
  const lowered = await open();
  expect(words(lowered)).toContain("Received already shows INR 14,000. If that includes");
  expect(words(lowered)).not.toContain("not counted");
});

test("Dollars beside rupees on one link are still to be settled, and the step says which", async () => {
  const paidInOtherCurrency = { amountMinor: 9900, currency: "USD", leftMinor: 9900 };
  list([
    { ...LINK, canCancel: false, paidInOtherCurrency, receivedMinor: 1_500_000, status: "paid" },
  ]);
  const page = await open();
  expect(words(page)).toContain(
    "INR 15,000 received. USD 99 received, not counted on this invoice"
  );
  expect(words(page)).toContain("Refund the USD 99 in Cashfree");
  expect(section(page).querySelector(".text-portal-attention")).toBeTruthy();
});

test("Somebody who may only read sees what was paid, and no step", async () => {
  const paidInOtherCurrency = { amountMinor: 9900, currency: "USD", leftMinor: 9900 };
  list([{ ...LINK, canCancel: false, paidInOtherCurrency }], { canManage: false });
  const page = await open(READER);
  expect(words(page)).toContain("Paid in USD");
  expect(words(page)).toContain("USD 99 received, not added automatically");
  expect(words(page)).not.toMatch(ANY_STEP);
});

test("The amount with its paise, the email and the days go out as they were chosen", async () => {
  const page = await openForm();
  await type(page, "amount", "1,000.50");
  await type(page, "customerPhone", PHONE);
  await type(page, "customerEmail", "rohan@example.com");
  await click([...section(page).querySelectorAll('[role="checkbox"]')][1]);
  await click(field(page, "expiresInDays"));
  await until(() => document.querySelector('[role="option"]'));
  await click(
    [...document.querySelectorAll('[role="option"]')].find((one) => one.textContent === "14 days")
  );
  answers = [reply(MADE)];
  await click(button(page, SEND));
  await until(() => button(page, "Done"));
  expect(sent[0].body).toMatchObject({
    amount: 1000.5,
    customerEmail: "rohan@example.com",
    expiresInDays: 14,
    sendEmail: true,
    sendSms: true,
  });
});

test("A cancel that was refused, or came too late, is never said to be done", async () => {
  list([LINK]);
  const page = await open();
  await click(button(page, "Cancel link"));
  await settle(30);
  answers = [
    reply({ error: "Cashfree did not cancel the link. Try again shortly." }, 502),
    reply({ status: "expired" }),
  ];
  await pressInDialog("submit");
  expect(dialogText()).toContain("Cashfree did not cancel the link.");
  expect(document.body.textContent).not.toContain("Payment link cancelled.");
  await pressInDialog("submit");
  expect(dialogText()).toBe("");
  expect(document.body.textContent).toContain("The link was not cancelled. It is expired.");
  expect(document.body.textContent).not.toContain("Payment link cancelled.");
});

test("While a link waits for its check, that is the only step offered", async () => {
  list([{ ...LINK, ...ENDED }]);
  const page = await open();
  const step = "Press Check status on it before you make a new one.";
  // 15,000 of 45,000 is asked for, but the server refuses any new link until the check.
  expect(button(page, "New link")).toBeUndefined();
  expect(saying(page, step).className).toContain("text-portal-attention");
  expect(pill(page).textContent).toBe("Expired, not checked");
  expect(pill(page).getAttribute("aria-label")).not.toContain("can no longer pay");
  expect(pill(page).className).toContain("text-portal-attention");
  const own = "It may have been paid just before it expired. Press Check status.";
  expect(saying(page, own).className).toContain("text-portal-attention");
  expect(button(page, "Copy link")).toBeUndefined();
  // Checked by somebody else, and still open at Cashfree: the rest can be asked for again.
  list([{ ...LINK, ...ENDED, checkedAfterEnd: true }]);
  await act(async () => page.redraw());
  expect(words(page)).not.toContain(step);
  expect(pill(page).textContent).toBe("Expired, not closed");
  expect(button(page, "New link")).toBeDefined();
});

test("Who may only read is told what is known, and no step they cannot take", async () => {
  list([{ ...LINK, ...ENDED, canCancel: false }], { canManage: false });
  const page = await open(READER);
  expect(words(page)).toContain("Expired, not checked");
  expect(words(page)).toContain("Nobody has checked yet.");
  expect(words(page)).not.toContain("Press ");
});

test("What a check said before a link's end is not shown after it", async () => {
  list([LINK]);
  const { after, page } = await openWithClock();
  answers = [reply({ status: "active" })];
  await click(button(page, "Check status"));
  expect(words(page)).toContain("IST. The customer has not paid yet.");
  await after(7 * DAY);
  expect(words(page)).not.toContain("The customer has not paid yet.");
  expect(words(page)).toContain("Press Check status.");
  expect(button(page, "Cancel link")).toBeUndefined();
});

test("A link found paid or unknown is not offered to be sent or cancelled", async () => {
  list([LINK]);
  const page = await open();
  answers = [
    reply({ finding: "paid", message: "Cashfree says INR 15,000 was paid.", status: "active" }),
    reply({ finding: "unknown", message: "So do not send it again.", status: "active" }),
  ];
  const names = () =>
    [...section(page).querySelectorAll("li button")].map(({ textContent }) => textContent);
  await click(button(page, "Check status"));
  expect(pill(page).textContent).toBe("Paid, not added yet");
  expect(names()).toEqual(["Check status"]);
  await click(button(page, "Check status"));
  expect(pill(page).textContent).toBe("Not known to Cashfree");
  expect(names()).toEqual(["Check status"]);
});

test("A corrected form over a full balance says which step frees it, not INR 0", async () => {
  const page = await openForm();
  await type(page, "customerPhone", PHONE);
  answers = [
    reply({ error: "Cashfree did not answer." }, 502),
    reply({ error: "That link may already have gone out.", newRequest: true }, 409),
  ];
  await click(button(page, SEND));
  list([{ ...LINK, amountMinor: 4_500_000, canCancel: false, status: "creating", url: null }]);
  await act(async () => page.redraw());
  await click(button(page, SEND));
  expect(words(page)).not.toContain("INR 0");
  await click(button(page, SEND));
  expect(sent).toHaveLength(2);
  expect(errorOf(page, "amount")).toContain("Press Check status on the one that is not confirmed.");
});

test("Dates are the day it is in India", async () => {
  list([{ ...LINK, createdAt: "2026-12-25T20:00:00.000Z" }]);
  const page = await open();
  expect(words(page)).toContain("Made by Asha Mills on 26/12/2026");
});

test("A settled invoice asks staff to cancel a link the customer can still pay", async () => {
  balance(0);
  // With new links off too: the open one can still be paid and still be cancelled.
  for (const enabled of [true, false]) {
    list([LINK], { enabled });
    // biome-ignore lint/performance/noAwaitInLoops: one page at a time.
    const page = await open();
    const hint = saying(page, "Press Cancel link on it so they do not pay twice.");
    expect(hint.className).toContain("text-portal-attention");
    expect(button(page, "Cancel link")).toBeDefined();
    expect(button(page, "New link")).toBeUndefined();
    await endPage();
  }
  list([{ ...LINK, canCancel: false, receivedMinor: 1_500_000, status: "paid" }]);
  const page = await open();
  expect(saying(page, "nothing left to ask for").className).not.toContain("attention");
});

test("After Cancel link the focus is on the row, whichever news comes first", async () => {
  const gone = () => list([{ ...LINK, canCancel: false, status: "cancelled" }]);
  for (const newsFirst of [true, false]) {
    list([LINK]);
    // biome-ignore lint/performance/noAwaitInLoops: one page at a time.
    const page = await open();
    button(page, "Cancel link").focus();
    await click(button(page, "Cancel link"));
    await settle(30);
    const { promise, resolve } = Promise.withResolvers();
    answers = [promise];
    await click(document.querySelector('[data-testid="portal-confirm-submit"]'));
    if (newsFirst) {
      gone();
      await act(async () => page.redraw());
    }
    await act(async () => resolve(reply({ status: "cancelled" })));
    await until(() => dialogText() === "");
    await settle(30);
    gone();
    await act(async () => page.redraw());
    await settle(30);
    const { activeElement } = document;
    expect(activeElement.tagName).toBe("LI");
    expect(activeElement.className).toContain("focus-visible:outline-citius-blue");
    await endPage();
  }
});

test("The first load says so", async () => {
  server.reads["crm/paymentLinks:listForInvoice"] = () => undefined;
  const page = await open();
  expect(words(page)).toContain("Loading payment links…");
  expect(button(page, "New link")).toBeUndefined();
});
