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

test("an invoice counted wrongly before is a row of its own, and a further notice corrects it", async () => {
  const c = await company();
  await payment(c, "USD");
  await orderNotice(c);
  // As the ledger left it before it knew better.
  await c.t.run(async (ctx) => {
    await ctx.db.patch("paymentLinks", c.mice.link, {
      paidInOtherCurrency: undefined,
      receivedMinor: DOLLARS,
      status: "paid",
    });
    await ctx.db.patch("invoices", c.mice.invoiceId, { balanceAmount: 901, receivedAmount: 99 });
  });
  expect(kinds(await c.list())).toEqual(["other_currency_added"]);
  await payment(c, "USD");
  expect(await now(c)).toMatchObject({ balance: 1000, link: "active", received: 0 });
  expect(kinds(await c.list())).toEqual(["other_currency"]);
});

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
