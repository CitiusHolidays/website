import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

/**
 * Random sets of Cashfree notifications, repeated and in random order, with staff editing the
 * invoice in between, go through the real mutation. After every step the links and invoices must
 * match a second calculation written from the money rules L1 to L7 in docs/PAYMENT_LINKS.md. That
 * calculation shares no code with the real one. Everything here is made up.
 */

const RUNS = 200;
const NOW = Date.parse("2026-12-22T06:00:00Z");
const SECRET = "synthetic-payment-secret";
const TOKEN = "https://payment-events.test|farah";
const EXPECTED_MINOR = 10_000_000;

type LinkEvent = typeof api.crm.paymentLinkEvents.recordCashfreeLinkEvent._args.event;
type MoneyEvent = Exclude<LinkEvent, { kind: "link_status" }>;
type Step =
  | { event: LinkEvent; kind: "event" }
  | { invoice: 0 | 1; kind: "staff"; receivedMinor: number };

/** The first two links share an invoice; the last is one Cashfree knows and Citius does not. */
const LINKS = [
  { invoice: 0, linkId: "cit_a" },
  { invoice: 0, linkId: "cit_b" },
  { invoice: 1, linkId: "cit_c" },
] as const;
const UNKNOWN_LINK = "cit_unknown";
/** Sorting before and after every id of ours. */
const STRAY_LINKS = ["1234567", "zzz"];

function dice(seed: number) {
  let state = seed;
  const next = () => {
    state = (state * 48_271) % 2_147_483_647;
    return state;
  };
  // The first few numbers of neighbouring seeds are alike.
  next();
  next();
  next();
  const below = (limit: number) => next() % limit;
  return {
    amount: () => 1 + below(5000),
    below,
    chance: (percent: number) => below(100) < percent,
    shuffle: <T>(items: T[]) => {
      const left = [...items];
      return items.flatMap(() => left.splice(below(left.length), 1));
    },
  };
}
type Dice = ReturnType<typeof dice>;

/** Mostly the link, often nothing, and now and then an id that is no link here. */
function namedLink(roll: Dice, linkId: string) {
  if (roll.chance(50)) {
    return linkId;
  }
  return roll.chance(20) ? STRAY_LINKS[roll.below(STRAY_LINKS.length)] : undefined;
}

/** One order of a link, as Cashfree might report it. */
function orderEvents(roll: Dice, linkId: string, orderId: string): LinkEvent[] {
  const events: LinkEvent[] = [];
  const amountMinor = roll.amount();
  // An order has one currency at Cashfree. Now and then a payment says another one all the same.
  const currency = roll.chance(75) ? "INR" : "USD";
  const paymentIds = [`${orderId}-p1`, `${orderId}-p2`].slice(0, roll.below(3));
  for (const paymentId of paymentIds) {
    events.push({
      amountMinor: roll.chance(80) ? amountMinor : roll.amount(),
      currency: roll.chance(90) ? currency : "INR",
      kind: "payment",
      linkId: namedLink(roll, linkId),
      orderId,
      paymentId,
    });
  }
  if (roll.chance(70)) {
    // Now and then it names a link that is not ours, and only a payment says whose order it is.
    const named = roll.chance(85) ? linkId : STRAY_LINKS[roll.below(STRAY_LINKS.length)];
    events.push({ amountMinor, kind: "link_order", linkId: named, orderId });
  }
  for (let index = roll.below(4); index > 0; index -= 1) {
    // Sometimes the payment it names is never reported at all.
    const paymentId = roll.chance(65) ? `${orderId}-p${1 + roll.below(2)}` : undefined;
    events.push({
      amountMinor: roll.chance(40) ? amountMinor : roll.amount(),
      automatic: roll.chance(30),
      kind: "refund",
      orderId: !paymentId || roll.chance(70) ? orderId : undefined,
      paymentId,
      refundId: `${orderId}-r${index}`,
    });
  }
  return events;
}

const leavesLinkOut = (event: LinkEvent) => event.kind === "payment" && !event.linkId;

/** The same notification again, now and then without an id the other copy had. */
function repeat(roll: Dice, event: LinkEvent): LinkEvent {
  if (event.kind === "payment" && roll.chance(30)) {
    const { linkId: _linkId, ...rest } = event;
    return rest;
  }
  if (event.kind === "payment" && !event.linkId) {
    // The first copy left the link out, and this one names it.
    return { ...event, linkId: event.orderId.split("-o")[0] };
  }
  if (event.kind === "refund" && event.paymentId && roll.chance(30)) {
    const { orderId: _orderId, ...rest } = event;
    return rest;
  }
  return event;
}

function scenario(roll: Dice): Step[] {
  const linkIds = [...LINKS.map(({ linkId }) => linkId), UNKNOWN_LINK];
  const once = linkIds.flatMap((linkId) => {
    const orders = Array.from({ length: roll.below(4) }, (_, index) => `${linkId}-o${index}`);
    const events = orders.flatMap((orderId) => orderEvents(roll, linkId, orderId));
    for (const status of ["cancelled", "expired"] as const) {
      if (roll.chance(20)) {
        events.push({ kind: "link_status", linkId, status });
      }
    }
    return events;
  });
  const repeats = once
    .filter((event) => roll.chance(leavesLinkOut(event) ? 95 : 35))
    .map((event) => repeat(roll, event));
  const steps = [...once, ...repeats].map((event): Step => ({ event, kind: "event" }));
  const edits = Array.from(
    { length: roll.chance(60) ? 1 + roll.below(3) : 0 },
    (): Step => ({
      invoice: roll.chance(70) ? 0 : 1,
      kind: "staff",
      receivedMinor: roll.chance(60) ? roll.below(8000) : roll.below(300),
    })
  );
  return roll.shuffle([...steps, ...edits]);
}

/** What has been said so far, each thing once, with every id any copy of it carried. */
class Heard {
  readonly links = new Map<string, Extract<MoneyEvent, { kind: "link_order" }>>();
  readonly payments = new Map<string, Extract<MoneyEvent, { kind: "payment" }>>();
  readonly refunds = new Map<string, Extract<MoneyEvent, { kind: "refund" }>>();
  readonly statuses = new Set<string>();

  hear(event: LinkEvent) {
    if (event.kind === "link_status") {
      this.statuses.add(`${event.linkId} ${event.status}`);
    } else if (event.kind === "link_order") {
      this.links.set(event.orderId, event);
    } else if (event.kind === "payment") {
      const linkId = event.linkId ?? this.payments.get(event.paymentId)?.linkId;
      this.payments.set(event.paymentId, { ...event, linkId });
    } else {
      const orderId = event.orderId ?? this.refunds.get(event.refundId)?.orderId;
      this.refunds.set(event.refundId, { ...event, orderId });
    }
  }

  snapshot() {
    return [
      ...[this.links, this.payments, this.refunds].flatMap((facts) =>
        [...facts].map(([key, fact]) => JSON.stringify([key, ...Object.entries(fact).sort()]))
      ),
      ...this.statuses,
    ]
      .sort()
      .join();
  }

  private ordersOf(linkId: string) {
    return new Set(
      [...this.payments.values(), ...this.links.values()]
        .filter((fact) => fact.linkId === linkId)
        .map((fact) => fact.orderId)
    );
  }

  /** L1 for one link: the orders that anything heard so far ties to it. */
  money(linkId: string) {
    const orders = this.ordersOf(linkId);
    const money = { paid: 0, received: 0 };
    for (const orderId of orders) {
      const { left, paid } = this.successes(orderId) ?? this.linkFigure(orderId);
      money.paid += paid;
      money.received += Math.max(0, left);
    }
    return money;
  }

  /** L7: what came in on the link in another currency, and how much of it did not go back. */
  otherMoney(linkId: string) {
    let amountMinor = 0;
    let leftMinor = 0;
    for (const orderId of this.ordersOf(linkId)) {
      let rupees = 0;
      let others = 0;
      for (const payment of this.payments.values()) {
        if (payment.orderId === orderId) {
          const back = this.refunded((refund) => refund.paymentId === payment.paymentId);
          const kept = Math.max(0, payment.amountMinor - back);
          rupees += payment.currency === "INR" ? kept : 0;
          others += payment.currency === "INR" ? 0 : kept;
          amountMinor += payment.currency === "INR" ? 0 : payment.amountMinor;
        }
      }
      const loose = this.refunded((refund) => !refund.paymentId && refund.orderId === orderId);
      leftMinor += Math.max(0, others - Math.max(0, loose - rupees));
    }
    return amountMinor > 0 ? { amountMinor, currency: "USD", leftMinor } : undefined;
  }

  private refunded(which: (refund: Extract<MoneyEvent, { kind: "refund" }>) => boolean) {
    let sum = 0;
    for (const refund of this.refunds.values()) {
      sum += which(refund) ? refund.amountMinor : 0;
    }
    return sum;
  }

  /** Rupees only, but a success in any currency takes the place of the link's figure. Each less the refunds naming it, then less the order's refunds that name none. */
  private successes(orderId: string) {
    let found = false;
    let left = 0;
    let paid = 0;
    for (const { amountMinor, currency, orderId: order, paymentId } of this.payments.values()) {
      found ||= order === orderId;
      if (order === orderId && currency === "INR") {
        paid += amountMinor;
        left += Math.max(0, amountMinor - this.refunded((r) => r.paymentId === paymentId));
      }
    }
    left -= this.refunded((refund) => !refund.paymentId && refund.orderId === orderId);
    return found ? { left, paid } : null;
  }

  /** With no success known: the link's own figure less the refunds staff made on the order. */
  private linkFigure(orderId: string) {
    const paid = this.links.get(orderId)?.amountMinor ?? 0;
    const refunded = this.refunded((refund) => refund.orderId === orderId && !refund.automatic);
    return { left: paid - refunded, paid };
  }

  status(linkId: string) {
    const { paid, received } = this.money(linkId);
    if (paid > 0) {
      const kept = received > 0 ? "part_refunded" : "refunded";
      return received === paid ? "paid" : kept;
    }
    const closed = ["cancelled", "expired"].find((s) => this.statuses.has(`${linkId} ${s}`));
    return closed ?? "active";
  }
}

async function office() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const invoices = await t.run(async (ctx) => {
    const at = { createdAt: NOW, updatedAt: NOW };
    await ctx.db.insert("authIdentityLinks", {
      ...at,
      canonicalAuthUserId: TOKEN,
      legacyAuthUserId: "farah",
      status: "linked",
    });
    await ctx.db.insert("staffUsers", {
      ...at,
      active: true,
      authUserId: TOKEN,
      email: "farah@example.invalid",
      emailNormalized: "farah@example.invalid",
      name: "farah",
      roles: ["Finance"],
    });
    const jobCardId = await ctx.db.insert("jobCards", {
      ...at,
      clientName: "Acme",
      confirmedPax: 2,
      createdBy: "someone",
      jobCode: "JC-1",
      status: "Open",
    });
    const invoice = async (invoiceNumber: string) =>
      await ctx.db.insert("invoices", {
        ...at,
        balanceAmount: EXPECTED_MINOR / 100,
        createdBy: "someone",
        dueDate: "",
        expectedAmount: EXPECTED_MINOR / 100,
        hasOutstandingBalance: true,
        invoiceNumber,
        jobCardId,
        receivedAmount: 0,
        status: "Generated",
      });
    const ids: [Id<"invoices">, Id<"invoices">] = [await invoice("INV-0"), await invoice("INV-1")];
    for (const link of LINKS) {
      await ctx.db.insert("paymentLinks", {
        ...at,
        amountMinor: 5000,
        clientRequestId: `request-${link.linkId}`,
        createAttempts: 1,
        createdByName: "farah",
        customerName: "Synthetic Customer",
        expiresAt: NOW + 1,
        idempotencyKey: `key-${link.linkId}`,
        invoiceId: ids[link.invoice],
        jobCardId,
        lastAttemptAt: NOW,
        linkId: link.linkId,
        notifyEmail: false,
        notifySms: false,
        phoneEnding: "0000",
        purpose: "Synthetic purpose",
        receivedMinor: 0,
        refundedMinor: 0,
        status: "active",
      });
    }
    return ids;
  });
  const finance = t.withIdentity({
    email: "farah@example.invalid",
    issuer: "https://payment-events.test",
    subject: "farah",
    tokenIdentifier: TOKEN,
  });
  return { finance, invoices, t };
}

const seen = {
  bothCurrencies: 0,
  clampedRefunds: 0,
  dollarsJoinedByRepeat: 0,
  joinedLater: 0,
  otherCurrency: 0,
  otherCurrencyTakenOff: 0,
  refundsBeforePayment: 0,
  repeats: 0,
  replacedLinkFigure: 0,
  severalOrders: 0,
  staffEdits: 0,
  strayLinkIds: 0,
};

/** Counts how often the cases that matter came up, so the test cannot pass by missing them. */
function notice(heard: Heard, event: LinkEvent) {
  if (event.kind === "payment" && !heard.payments.has(event.paymentId)) {
    const refunds = [...heard.refunds.values()];
    seen.strayLinkIds +=
      STRAY_LINKS.includes(event.linkId ?? "") && heard.links.has(event.orderId) ? 1 : 0;
    seen.otherCurrency += event.currency === "INR" ? 0 : 1;
    seen.replacedLinkFigure += heard.links.has(event.orderId) ? 1 : 0;
    seen.refundsBeforePayment += refunds.some((r) => r.paymentId === event.paymentId) ? 1 : 0;
  }
  if (event.kind === "link_order" && !heard.links.has(event.orderId)) {
    const earlier = [...heard.payments.values()].filter((p) => p.orderId === event.orderId);
    seen.joinedLater += earlier.length > 0 && earlier.every((p) => !p.linkId) ? 1 : 0;
    seen.severalOrders += [...heard.links.values()].some((l) => l.linkId === event.linkId) ? 1 : 0;
  }
}

type LinkMoney = ReturnType<Heard["money"]>;

/** A dollar payment that is heard of again never raises a link, whatever id it now names. */
function neverRaised(before: LinkMoney, after: LinkMoney) {
  expect(after.paid).toBeLessThanOrEqual(before.paid);
  expect(after.received).toBeLessThanOrEqual(before.received);
}

async function run(seed: number) {
  const { finance, invoices, t } = await office();
  const heard = new Heard();
  const invoiceMinor = [0, 0];
  const unapplied = new Map<string, number>();
  for (const step of scenario(dice(seed))) {
    if (step.kind === "staff") {
      seen.staffEdits += 1;
      invoiceMinor[step.invoice] = step.receivedMinor;
      await finance.mutation(api.crm.finance.updateInvoice, {
        invoiceId: invoices[step.invoice],
        receivedAmount: step.receivedMinor / 100,
      });
    } else {
      const { event } = step;
      notice(heard, event);
      const before = heard.snapshot();
      const had = LINKS.map(({ linkId }) => heard.money(linkId));
      const others = LINKS.map(({ linkId }) => heard.otherMoney(linkId)?.amountMinor);
      const knownDollars =
        event.kind === "payment" && event.currency !== "INR" && heard.payments.has(event.paymentId);
      heard.hear(event);
      const isRepeat = heard.snapshot() === before;
      seen.repeats += isRepeat ? 1 : 0;
      if (knownDollars) {
        LINKS.forEach(({ linkId }, index) => {
          neverRaised(had[index], heard.money(linkId));
          const joined = heard.otherMoney(linkId)?.amountMinor !== others[index];
          seen.dollarsJoinedByRepeat += joined ? 1 : 0;
        });
      }
      LINKS.forEach(({ invoice, linkId }, index) => {
        // L3: exactly the change of this link, on top of what the invoice says now.
        const now = heard.money(linkId);
        const delta = now.received - had[index].received;
        // L7: a number that was never rupees comes off again. Nothing of it is a refund to look into.
        const neverRupees =
          event.kind === "payment" && event.currency !== "INR" && now.paid < had[index].paid;
        seen.otherCurrencyTakenOff += neverRupees ? 1 : 0;
        seen.bothCurrencies += now.paid > 0 && heard.otherMoney(linkId) ? 1 : 0;
        const wanted = (invoiceMinor[invoice] ?? 0) + delta;
        invoiceMinor[invoice] = Math.max(0, wanted);
        if (wanted < 0 && !neverRupees) {
          seen.clampedRefunds += 1;
          unapplied.set(linkId, (unapplied.get(linkId) ?? 0) - wanted);
        }
      });
      const { outcome } = await t.mutation(api.crm.paymentLinkEvents.recordCashfreeLinkEvent, {
        event,
        serverSecret: SECRET,
      });
      expect(outcome === "duplicate").toBe(isRepeat);
      if ("linkId" in event && event.linkId === UNKNOWN_LINK && !isRepeat) {
        expect(outcome).toBe("unmatched");
      }
    }

    const actual = await t.run(async (ctx) => ({
      invoices: await Promise.all(invoices.map((id) => ctx.db.get("invoices", id))),
      links: await ctx.db.query("paymentLinks").collect(),
    }));
    expect(
      actual.links.map((link: Doc<"paymentLinks">) => ({
        linkId: link.linkId,
        other: link.paidInOtherCurrency,
        receivedMinor: link.receivedMinor,
        refundedMinor: link.refundedMinor,
        status: link.status,
        unapplied: link.unappliedRefundMinor ?? 0,
      }))
    ).toEqual(
      LINKS.map(({ linkId }) => {
        const { paid, received } = heard.money(linkId);
        return {
          linkId,
          other: heard.otherMoney(linkId),
          receivedMinor: received,
          refundedMinor: paid - received,
          status: heard.status(linkId),
          unapplied: unapplied.get(linkId) ?? 0,
        };
      })
    );
    expect(
      actual.invoices.map((invoice) => ({
        balance: invoice?.balanceAmount,
        received: invoice?.receivedAmount,
      }))
    ).toEqual(
      invoiceMinor.map((minor) => ({
        balance: EXPECTED_MINOR / 100 - minor / 100,
        received: minor / 100,
      }))
    );
  }
  const facts = await t.run((ctx) => ctx.db.query("paymentLinkFacts").collect());
  // L4: nothing said was thrown away, and nothing is there twice.
  expect(facts).toHaveLength(
    heard.links.size + heard.payments.size + heard.refunds.size + heard.statuses.size
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("PAYMENT_MUTATION_SECRET", SECRET);
  // Every order named by a stray id as well is reported.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("any notifications in any order leave the money the rules give", {
  timeout: 60_000,
}, async () => {
  for (let seed = 1; seed <= RUNS; seed += 1) {
    try {
      await run(seed);
    } catch (error) {
      if (error instanceof Error) {
        error.message = `Seed ${seed}: ${error.message}`;
      }
      throw error;
    }
  }
  for (const [name, times] of Object.entries(seen)) {
    expect(times, name).toBeGreaterThan(RUNS / 20);
  }
});
