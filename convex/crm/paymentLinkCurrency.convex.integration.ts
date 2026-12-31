// biome-ignore-all lint/performance/noAwaitInLoops: every step happens after the one before it.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import {
  netPaymentLink,
  nextLinkStatus,
  type PaymentLinkMoneyFact,
  type PaymentLinkStatus,
  statusWithoutMoney,
} from "./lib/paymentLinkMoney";
import {
  type Company,
  company,
  HOUR,
  kinds,
  SECRET,
  setUpPayments,
  tearDownPayments,
} from "./paymentReview.fixture";

/**
 * A payment on a link in another currency than the link's is never counted as rupees, whatever is
 * heard first, and an ordinary rupee payment goes exactly as it did before that rule. Made up.
 */

beforeEach(setUpPayments);
afterEach(tearDownPayments);

const ORDER = "order-1";
const DOLLARS = 9900;
const orderNotice = (c: Company, amountMinor = DOLLARS, orderId = ORDER) =>
  c.event({ amountMinor, kind: "link_order", linkId: c.mice.linkId, orderId });
const payment = (
  c: Company,
  currency: string,
  amountMinor = DOLLARS,
  paymentId = "p1",
  orderId = ORDER
) => c.event({ amountMinor, currency, kind: "payment", linkId: c.mice.linkId, orderId, paymentId });
const back = (
  c: Company,
  amountMinor: number,
  refundId: string,
  paymentId?: string,
  orderId = ORDER
) => c.event({ amountMinor, automatic: false, kind: "refund", orderId, paymentId, refundId });

const now = (c: Company) =>
  c.t.run(async (ctx) => {
    const [invoice, link] = await Promise.all([
      ctx.db.get("invoices", c.mice.invoiceId),
      ctx.db.get("paymentLinks", c.mice.link),
    ]);
    return {
      balance: invoice?.balanceAmount,
      invoice: invoice?.status,
      link: link?.status,
      open: invoice?.hasOutstandingBalance,
      other: link?.paidInOtherCurrency,
      received: invoice?.receivedAmount,
      unapplied: link?.unappliedRefundMinor ?? 0,
    };
  });
const UNTOUCHED = {
  balance: 1000,
  link: "active",
  open: true,
  other: { amountMinor: DOLLARS, currency: "USD", leftMinor: DOLLARS },
  received: 0,
  unapplied: 0,
};

function orders<Item>(items: Item[]): Item[][] {
  return items.length < 2
    ? [items]
    : items.flatMap((item, index) =>
        orders(items.filter((_, other) => other !== index)).map((rest) => [item, ...rest])
      );
}

describe("a dollar payment on a link", () => {
  test("alone, it is on no invoice and once in Payment review", async () => {
    const c = await company();
    await payment(c, "USD");
    expect(await now(c)).toMatchObject(UNTOUCHED);
    expect(kinds(await c.list())).toEqual(["other_currency"]);
  });

  test("with the link's own notice, in every order and repeated, the end is the same", async () => {
    const heard = [
      (c: Company) => orderNotice(c),
      (c: Company) => payment(c, "USD"),
      (c: Company) => orderNotice(c),
      (c: Company) => payment(c, "USD"),
    ];
    for (const steps of orders(heard)) {
      const c = await company();
      for (const step of steps) {
        await step(c);
      }
      expect(await now(c)).toMatchObject(UNTOUCHED);
      expect(kinds(await c.list())).toEqual(["other_currency"]);
    }
  });

  test("the link's notice alone counts at once, and Paid does not stand once the currency is known", async () => {
    const c = await company();
    await orderNotice(c, 100_000);
    expect(await now(c)).toMatchObject({ invoice: "Paid", link: "paid", received: 1000 });
    await payment(c, "USD", 100_000);
    const after = await now(c);
    expect(after).toMatchObject({ balance: 1000, link: "active", open: true, received: 0 });
    expect(after.invoice).not.toBe("Paid");
  });

  test("the log says why the amount came off, and does not call it a refund", async () => {
    const c = await company();
    await orderNotice(c);
    await payment(c, "USD");
    const log = await c.t.run((ctx) => ctx.db.query("activityLogs").collect());
    expect(log.map(({ message }) => message)).toEqual([
      expect.stringContaining("99 received by payment link"),
      expect.stringContaining("99 taken off again: the customer paid the link in another currency"),
    ]);
  });

  test.each(["cancelled", "expired"] as const)(
    "a link that was %s meanwhile goes to that, not to open",
    async (status) => {
      const c = await company();
      await orderNotice(c);
      await c.t.mutation(api.crm.paymentLinks.recordStatus, {
        byStaff: false,
        id: c.mice.link,
        serverSecret: SECRET,
        status,
      });
      expect((await now(c)).link).toBe("paid");
      await payment(c, "USD");
      expect((await now(c)).link).toBe(status);
    }
  );

  test("refunds of it touch no rupees, and end its row", async () => {
    const c = await company();
    await orderNotice(c);
    await back(c, 900, "r1", "p1");
    await payment(c, "USD");
    await back(c, 1000, "r2");
    expect(await now(c)).toMatchObject({ other: { leftMinor: 8000 }, received: 0 });
    expect((await c.list()).rows).toMatchObject([{ kind: "other_currency", refundedMinor: 1900 }]);
    await back(c, 8000, "r3", "p1");
    expect(await now(c)).toMatchObject({
      other: { leftMinor: 0 },
      received: 0,
      unapplied: 0,
    });
    expect((await c.list()).rows).toEqual([]);
  });

  test("staff can ask for the rupees with a new link", async () => {
    const c = await company();
    await payment(c, "USD");
    await c.t.run(async (ctx) => {
      await ctx.db.insert("operationalControlStates", {
        key: "payments.cashfree_payment_links",
        reason: "Synthetic",
        revision: 1,
        state: "enabled",
        updatedAt: Date.now(),
        updatedBy: "synthetic",
        updatedByName: "Synthetic",
      });
    });
    const made = await c.as("Finance").mutation(api.crm.paymentLinks.prepare, {
      amountMinor: 100_000,
      clientRequestId: "request-again",
      customerName: "Asha Example",
      customerPhone: "+919999900001",
      expiresInDays: 7,
      invoiceId: c.mice.invoiceId,
      purpose: "Balance",
      sendEmail: false,
      sendSms: false,
      serverSecret: SECRET,
    });
    expect(made.status).toBe("creating");
  });

  test("past its end it is not also shown as an ended link to check", async () => {
    const c = await company();
    await payment(c, "USD");
    await c.later(25 * HOUR);
    const mine = (await c.list()).rows.filter(({ invoiceId }) => invoiceId === c.mice.invoiceId);
    expect(kinds({ rows: mine })).toEqual(["other_currency"]);
  });

  test("beside a rupee payment on the same link, each counts for itself", async () => {
    const steps = [
      (c: Company) => orderNotice(c),
      (c: Company) => payment(c, "USD"),
      (c: Company) => orderNotice(c, 40_000, "order-2"),
      (c: Company) => payment(c, "INR", 40_000, "p2", "order-2"),
      (c: Company) => back(c, 10_000, "r1", "p2", "order-2"),
    ];
    for (const inTurn of orders(steps)) {
      const c = await company();
      for (const step of inTurn) {
        await step(c);
      }
      expect(await now(c)).toMatchObject({
        balance: 700,
        link: "part_refunded",
        other: { leftMinor: DOLLARS },
        received: 300,
      });
    }
  });
});

test("taking it off leaves other money on the invoice, and tells nobody", async () => {
  const c = await company();
  const otherLink = await c.t.run(async (ctx) => {
    const link = await ctx.db.get("paymentLinks", c.mice.link);
    if (!link) {
      throw new Error("The fixture has no link");
    }
    const { _creationTime, _id, ...copy } = link;
    await ctx.db.insert("paymentLinks", {
      ...copy,
      clientRequestId: "second",
      idempotencyKey: "second",
      linkId: "cit_second",
    });
    return "cit_second";
  });
  await c.pay(otherLink, 20_000, "rupees");
  await orderNotice(c);
  expect((await now(c)).received).toBe(299);
  // Staff type in a bank transfer of 150 on top.
  await c.as("Finance").mutation(api.crm.finance.updateInvoice, {
    invoiceId: c.mice.invoiceId,
    receivedAmount: 449,
  });
  const told = () =>
    c.t.run(async (ctx) => {
      const [scheduled, ...rows] = await Promise.all([
        ctx.db.system.query("_scheduled_functions").collect(),
        ctx.db.query("notifications").collect(),
        ctx.db.query("notificationEmailOutbox").collect(),
        ctx.db.query("customerPhoneMessages").collect(),
      ]);
      return {
        names: scheduled.map(({ name }) => name),
        rows: rows.map(({ length }) => length),
      };
    });
  const before = await told();
  await payment(c, "USD");
  await c.later(HOUR);
  expect(await now(c)).toMatchObject({ balance: 650, received: 350 });
  const after = await told();
  expect(after.rows).toEqual(before.rows);
  // Only the counters of the Finance page follow, as after every change of an invoice.
  const known = new Set(before.names);
  const more = after.names.filter((name) => !known.has(name));
  expect(more.filter((name) => !name.startsWith("crm/metricAggregates:"))).toEqual([]);
});

test("staff who had already taken it off by hand are not asked about a refund", async () => {
  const c = await company();
  await orderNotice(c);
  await c.as("Finance").mutation(api.crm.finance.updateInvoice, {
    invoiceId: c.mice.invoiceId,
    receivedAmount: 0,
  });
  await payment(c, "USD");
  expect(await now(c)).toMatchObject({ received: 0, unapplied: 0 });
  expect(kinds(await c.list())).toEqual(["other_currency"]);
});

/** As the code before left USD 99 that it had added as INR 99: nothing on the link names the dollars. */
async function countedBefore(receivedAmount = 99) {
  const c = await company();
  await payment(c, "USD");
  await orderNotice(c);
  await c.t.run(async (ctx) => {
    await ctx.db.patch("paymentLinks", c.mice.link, {
      paidInOtherCurrency: undefined,
      receivedMinor: DOLLARS,
      status: "paid",
      statusBeforeMoney: undefined,
    });
    await ctx.db.patch("invoices", c.mice.invoiceId, {
      balanceAmount: 1000 - receivedAmount,
      receivedAmount,
    });
  });
  return c;
}

describe("an invoice that the code before counted wrongly", () => {
  /** Staff type in 825, what the dollars were worth, and mark the row. */
  async function putRight() {
    const c = await countedBefore();
    expect(kinds(await c.list())).toEqual(["other_currency_added"]);
    await c.as("Finance").mutation(api.crm.finance.updateInvoice, {
      invoiceId: c.mice.invoiceId,
      receivedAmount: 825,
    });
    await c.mark((await c.list()).rows[0].id);
    return c;
  }
  const whole = (c: Company) =>
    c.t.run(async (ctx) => [
      await ctx.db.get("invoices", c.mice.invoiceId),
      await ctx.db.get("paymentLinks", c.mice.link),
      (await ctx.db.query("activityLogs").collect()).length,
    ]);

  test.each([
    ["the payment's", (c: Company) => payment(c, "USD")],
    ["the link's", (c: Company) => orderNotice(c)],
    [
      "the payment's, without its link",
      (c: Company) =>
        c.event({
          amountMinor: DOLLARS,
          currency: "USD",
          kind: "payment",
          orderId: ORDER,
          paymentId: "p1",
        }),
    ],
  ])("put right by hand and marked, %s notice again changes nothing", async (_name, again) => {
    const c = await putRight();
    const before = await whole(c);
    await again(c);
    await again(c);
    expect(await whole(c)).toEqual(before);
    expect((await c.list()).rows).toMatchObject([
      { checked: { reason: "Settled by phone" }, kind: "other_currency_added" },
    ]);
  });

  test("news about the link that is not about this payment leaves it alone too", async () => {
    const c = await putRight();
    await c.event({ kind: "link_status", linkId: c.mice.linkId, status: "expired" });
    expect(await now(c)).toMatchObject({ link: "paid", received: 825 });
    // Rupees on another order of the link are added, and nothing else moves.
    await payment(c, "INR", 5000, "p2", "order-2");
    expect(await now(c)).toMatchObject({ received: 875 });
    await back(c, 5000, "r2", "p2", "order-2");
    expect(await now(c)).toMatchObject({ received: 825 });
    expect((await c.list()).rows).toMatchObject([{ kind: "other_currency_added" }]);
  });

  test("a notice again that now names the link leaves it alone", async () => {
    const c = await putRight();
    // The first copy of the payment's notice had named no link.
    await c.t.run(async (ctx) => {
      for (const fact of await ctx.db.query("paymentLinkFacts").collect()) {
        if (fact.kind === "payment") {
          await ctx.db.patch("paymentLinkFacts", fact._id, { linkId: undefined });
        }
      }
    });
    const before = await whole(c);
    await payment(c, "USD");
    expect(await whole(c)).toEqual(before);
    expect((await c.list()).rows).toMatchObject([{ checked: {}, kind: "other_currency_added" }]);
  });

  test("rupees that a repeat ties to the link are added, and nothing else moves", async () => {
    const c = await putRight();
    const rupees = {
      amountMinor: 5000,
      currency: "INR",
      kind: "payment" as const,
      orderId: "order-2",
      paymentId: "p2",
    };
    await c.event(rupees);
    expect(await now(c)).toMatchObject({ received: 825 });
    await c.event({ ...rupees, linkId: c.mice.linkId });
    expect(await now(c)).toMatchObject({ received: 875 });
    expect((await c.list()).rows).toMatchObject([{ kind: "other_currency_added" }]);
  });

  test("a second dollar payment on another order takes the wrong amount off too", async () => {
    const c = await countedBefore();
    await payment(c, "USD", 5000, "p2", "order-2");
    expect(await now(c)).toMatchObject({ other: { leftMinor: 14_900 }, received: 0 });
  });

  test("a check of the link's status leaves it alone", async () => {
    const c = await putRight();
    const before = await whole(c);
    for (const status of ["expired", "cancelled"] as const) {
      await c.t.mutation(api.crm.paymentLinks.recordStatus, {
        byStaff: false,
        id: c.mice.link,
        serverSecret: SECRET,
        status,
      });
    }
    await c.runJob();
    expect(await whole(c)).toEqual(before);
  });

  test("its refund is new, and takes the wrong amount off", async () => {
    const c = await countedBefore();
    await back(c, DOLLARS, "r1", "p1");
    expect(await now(c)).toMatchObject({
      balance: 1000,
      link: "active",
      other: { leftMinor: 0 },
      received: 0,
    });
    expect((await c.list()).rows).toEqual([]);
  });
});

describe("a dollar payment that names our link only when it is heard of again", () => {
  const euros = { amountMinor: 3000, currency: "EUR", kind: "payment", paymentId: "p2" } as const;

  test.each([0, 50_000])("adds nothing, with INR %i paise on the link before", async (rupees) => {
    const c = await company();
    if (rupees > 0) {
      await payment(c, "INR", rupees, "p1");
    }
    await c.event({ amountMinor: 4000, kind: "link_order", linkId: "not-ours", orderId: "o2" });
    await c.event({ ...euros, orderId: "o2" });
    await c.event({ ...euros, linkId: c.mice.linkId, orderId: "o2" });
    expect(await now(c)).toMatchObject({ other: { leftMinor: 3000 }, received: rupees / 100 });
  });

  test("adds nothing to either of two links of ours that one order names", async () => {
    const c = await company();
    await c.event({
      amountMinor: DOLLARS,
      kind: "link_order",
      linkId: c.mice.linkId,
      orderId: ORDER,
    });
    const dollars = { ...euros, amountMinor: DOLLARS, currency: "USD", orderId: ORDER };
    await c.event(dollars);
    await c.event({ ...dollars, linkId: c.cement.linkId });
    await c.event({ ...dollars, linkId: c.mice.linkId });
    const received = await c.t.run(async (ctx) =>
      (await ctx.db.query("invoices").collect()).map(({ receivedAmount }) => receivedAmount)
    );
    expect(received).toEqual([0, 0]);
  });
});

test("staff who had typed in the value before the dollars were known read what is true", async () => {
  const c = await company();
  await orderNotice(c);
  await c.as("Finance").mutation(api.crm.finance.updateInvoice, {
    invoiceId: c.mice.invoiceId,
    receivedAmount: 825,
  });
  await payment(c, "USD");
  // Nothing on record tells their correction from any other edit, so the words must allow for it.
  expect(await now(c)).toMatchObject({ received: 726 });
  expect(kinds(await c.list())).toEqual(["other_currency"]);
});

describe("deleting an invoice with a link paid in dollars", () => {
  const remove = (c: Company) =>
    c.as("Finance").mutation(api.crm.finance.removeInvoice, { invoiceId: c.mice.invoiceId });

  test.each(["open", "cancelled", "expired"] as const)(
    "%s: not while Citius holds them, and it goes once they went back",
    async (state) => {
      const c = await company();
      if (state !== "open") {
        await c.event({ kind: "link_status", linkId: c.mice.linkId, status: state });
      }
      await payment(c, "USD");
      await back(c, 900, "r1", "p1");
      await expect(remove(c)).rejects.toThrow(
        "A payment link of this invoice was paid in another currency, and that money has not been refunded. Refund it in Cashfree first, then delete the invoice"
      );
      const jobCardId = await c.t.run(
        async (ctx) => (await ctx.db.get("invoices", c.mice.invoiceId))?.jobCardId
      );
      await expect(
        c.as("Admin").mutation(api.crm.jobCards.remove, { jobCardId: jobCardId ?? "" })
      ).rejects.toThrow("Refund it in Cashfree first, then delete the Job Card");
      await back(c, 9000, "r2", "p1");
      await remove(c);
      expect((await now(c)).invoice).toBeUndefined();
    }
  );

  test("another open link still has to be cancelled first", async () => {
    const c = await company();
    await expect(remove(c)).rejects.toThrow("Cancel the link first");
  });
});

test.each(["inr", "Inr", "INR"])(
  "%s is rupees, on the invoice and in Payment review",
  async (name) => {
    const c = await company();
    await payment(c, name, 40_000);
    await orderNotice(c, 40_000);
    expect(await now(c)).toMatchObject({ link: "paid", received: 400 });
    expect((await now(c)).other).toBeUndefined();
    expect((await c.list()).rows).toEqual([]);
  }
);

/** The rule for rupees as it was on 31 December 2026, copied from the code of that day. */
function asItWas(facts: readonly PaymentLinkMoneyFact[]) {
  const sum = (some: readonly { amountMinor: number }[]) =>
    some.reduce((so, { amountMinor }) => so + amountMinor, 0);
  const refunds = facts.flatMap((fact) => (fact.kind === "refund" ? fact : []));
  const all = { paidMinor: 0, receivedMinor: 0 };
  for (const orderId of new Set(facts.flatMap((f) => (f.kind === "refund" ? [] : f.orderId)))) {
    const payments = facts.flatMap((f) => (f.kind === "payment" && f.orderId === orderId ? f : []));
    const ofOrder = refunds.filter((refund) => refund.orderId === orderId);
    if (payments.length === 0) {
      const paid = sum(
        facts.flatMap((f) => (f.kind === "link_order" && f.orderId === orderId ? f : []))
      );
      all.paidMinor += paid;
      all.receivedMinor += Math.max(0, paid - sum(ofOrder.filter(({ automatic }) => !automatic)));
      continue;
    }
    const kept = payments.map(({ amountMinor, paymentId }) =>
      Math.max(0, amountMinor - sum(refunds.filter((refund) => refund.paymentId === paymentId)))
    );
    const loose = sum(ofOrder.filter(({ paymentId }) => paymentId === undefined));
    all.paidMinor += sum(payments);
    all.receivedMinor += Math.max(0, kept.reduce((total, amount) => total + amount, 0) - loose);
  }
  return all;
}

/** One more thing Cashfree says about a link, in rupees. `more`: a payment lowers the link's figure. */
function nextRupeeNews(
  roll: (sides: number) => number,
  step: number,
  facts: PaymentLinkMoneyFact[]
) {
  const orderId = `o${roll(2)}`;
  const amountMinor = 1 + roll(5000);
  const about = (kind: "link_order" | "payment") =>
    facts.find((fact) => fact.kind === kind && fact.orderId === orderId);
  const notice = about("link_order");
  switch (roll(5)) {
    case 0:
      return { fact: notice ? undefined : ({ amountMinor, kind: "link_order", orderId } as const) };
    case 1:
    case 2: {
      const paymentId = `p${step}`;
      return {
        fact: { amountMinor, currency: "INR", kind: "payment", orderId, paymentId } as const,
        more: !about("payment") && (notice?.amountMinor ?? 0) > amountMinor,
      };
    }
    case 3: {
      const paymentId = roll(2) ? `p${roll(8)}` : undefined;
      const automatic = roll(3) === 0;
      return { fact: { amountMinor, automatic, kind: "refund", orderId, paymentId } as const };
    }
    default:
      return { status: roll(2) ? ("expired" as const) : ("cancelled" as const) };
  }
}

test("ordinary rupee payments go as before, at every step and in any order", () => {
  let state = 7;
  const roll = (sides: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return Math.floor(state / 11) % sides;
  };
  let noticeWasMore = 0;
  for (let life = 0; life < 3000; life += 1) {
    const facts: PaymentLinkMoneyFact[] = [];
    const news: PaymentLinkStatus[] = [];
    let was: PaymentLinkStatus = "active";
    let status: PaymentLinkStatus = "active";
    let statusBeforeMoney: PaymentLinkStatus | undefined;
    for (let step = 0; step < 8; step += 1) {
      const { fact, more, status: reported } = nextRupeeNews(roll, step, facts);
      facts.push(...(fact ? [fact] : []));
      news.push(...(reported ? [reported] : []));
      noticeWasMore += more ? 1 : 0;
      const { other, paidMinor, receivedMinor } = netPaymentLink(facts);
      const before = asItWas(facts);
      expect({ paidMinor, receivedMinor }).toEqual(before);
      expect(other).toBeUndefined();
      was = nextLinkStatus(was, news, before);
      const known = statusWithoutMoney({ status, statusBeforeMoney }, news);
      status = nextLinkStatus(known, [], { paidMinor, receivedMinor });
      statusBeforeMoney = status === known ? undefined : known;
      expect(status).toBe(was);
    }
  }
  expect(noticeWasMore).toBeGreaterThan(300);
});
