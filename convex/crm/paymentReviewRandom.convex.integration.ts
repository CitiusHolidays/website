// biome-ignore-all lint/performance/noAwaitInLoops: every step happens after the one before it.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import {
  type Company,
  company,
  DUE,
  HOUR,
  NOW,
  setUpPayments,
  tearDownPayments,
} from "./paymentReview.fixture";

/**
 * Random payments, repeats, late notices, refunds, edits, deletions, marks and runs of the job, in
 * random order. After every step the page is compared with a slow and simple count, made from the
 * steps alone and never from the database.
 */

const RUNS = 40;
const STEPS = 28;
const MINUTE = 60 * 1000;

/** A small repeatable random source (mulberry32). */
function dice(seed: number) {
  let state = Math.imul(seed, 0x9e_37_79_b1);
  const roll = (sides: number) => {
    state = Math.trunc(state + 0x6d_2b_79_f5);
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % sides;
  };
  return { one: <Item>(items: readonly Item[]) => items[roll(items.length)], roll };
}
type Dice = ReturnType<typeof dice>;

interface Payment {
  amount: number;
  currency: string;
  id: string;
  /** Absent while no notice named one. */
  link?: string;
  order: string;
}
interface Refund {
  amount: number;
  id: string;
  order?: string;
  payment?: string;
}
interface Money {
  deleted: boolean;
  expected: number;
  received: number;
  unapplied: number;
}
/** What the page should show of a row, and whatever must be new for a mark to stop covering it. */
interface Expected {
  covers: string;
  row: string;
}

const total = (amounts: number[]) => amounts.reduce((sum, amount) => sum + amount, 0);

/** Everything that happened, as plain lists. */
class Story {
  bookingPaid = new Map<string, number>();
  bookingRefunds: { amount: number; payment: string }[] = [];
  closed = new Set<string>();
  linkOrders: { amount: number; link: string; order: string }[] = [];
  marks = new Set<string>();
  money = new Map<string, Money>();
  payments: Payment[] = [];
  refunds: Refund[] = [];

  constructor(readonly ours: readonly string[]) {
    for (const link of ours) {
      this.money.set(link, { deleted: false, expected: 100_000, received: 0, unapplied: 0 });
    }
  }

  linkOf(order: string) {
    const named = [
      ...this.payments.filter((payment) => payment.order === order).map(({ link }) => link),
      ...this.linkOrders.filter((notice) => notice.order === order).map(({ link }) => link),
    ];
    return named.find((link) => link && this.ours.includes(link));
  }

  /** What each payment of an order still holds, once every refund has come off. */
  held(order: string) {
    const payments = this.payments
      .filter((payment) => payment.order === order)
      .map((payment) => {
        const named = this.refunds.filter((refund) => refund.payment === payment.id);
        const back = Math.min(payment.amount, total(named.map(({ amount }) => amount)));
        return { ...payment, back };
      });
    const ours = this.linkOf(order) !== undefined;
    const credited = ({ currency }: Payment) => ours && currency === "INR";
    let loose = total(
      this.refunds
        .filter((refund) => refund.order === order && !refund.payment)
        .map(({ amount }) => amount)
    );
    const inTurn = [
      ...payments.filter(credited),
      ...payments.filter((payment) => !credited(payment)),
    ];
    const byName = (list: typeof inTurn) =>
      list.sort((one, other) => (one.id < other.id ? -1 : 1));
    return [
      ...byName(inTurn.filter(credited)),
      ...byName(inTurn.filter((payment) => !credited(payment))),
    ].map((payment) => {
      const taken = Math.min(loose, payment.amount - payment.back);
      loose -= taken;
      return { ...payment, back: payment.back + taken, credited: credited(payment) };
    });
  }

  ordersOf(link: string) {
    const orders = [...this.payments, ...this.linkOrders].map(({ order }) => order);
    return [...new Set(orders)].filter((order) => this.linkOf(order) === link);
  }

  /** A link's money: what came in, what went back, and which payments and refunds those were. */
  linkMoney(link: string) {
    const parts = this.ordersOf(link).map((order) => {
      const inRupees = this.held(order).filter(({ credited }) => credited);
      const notices = this.linkOrders.filter((notice) => notice.order === order);
      const names = this.payments.filter((payment) => payment.order === order).map(({ id }) => id);
      const refunds = this.refunds.filter(
        (refund) => refund.order === order || (refund.payment && names.includes(refund.payment))
      );
      if (inRupees.length > 0) {
        return {
          back: total(inRupees.map(({ back }) => back)),
          paid: total(inRupees.map(({ amount }) => amount)),
          units: inRupees.map((_, index) => `${order}#${index}`),
          went: refunds.map(({ id }) => id),
        };
      }
      const paid = notices[0]?.amount ?? 0;
      const back = Math.min(paid, total(refunds.map(({ amount }) => amount)));
      return {
        back,
        paid,
        units: notices.length > 0 ? [`${order}#0`] : [],
        went: refunds.map(({ id }) => id),
      };
    });
    const paid = total(parts.map((part) => part.paid));
    const back = total(parts.map((part) => part.back));
    return {
      back,
      left: paid - back,
      names: [...parts.flatMap(({ units }) => units), ...parts.flatMap(({ went }) => went)].sort(),
    };
  }

  /** Runs `change`, and moves each invoice by what that changed on its link. */
  apply(change: () => void) {
    const before = this.ours.map((link) => this.linkMoney(link).left);
    change();
    for (const [index, link] of this.ours.entries()) {
      const delta = this.linkMoney(link).left - before[index];
      const money = this.money.get(link);
      if (money && !money.deleted) {
        const wanted = money.received + delta;
        money.received = Math.max(0, wanted);
        money.unapplied += Math.max(0, -wanted);
      }
    }
  }

  open(now: number): Expected[] {
    const found: Expected[] = [];
    const add = (kind: string, place: string, facts: (number | string)[], names: string[] = []) =>
      found.push({
        covers: JSON.stringify([kind, place, facts, names]),
        row: JSON.stringify([kind, ...facts]),
      });
    for (const order of new Set([...this.payments, ...this.linkOrders].map((one) => one.order))) {
      const held = this.held(order);
      const ours = this.linkOf(order) !== undefined;
      for (const payment of held.filter(({ amount, back, credited }) => !credited && amount > back)) {
        const kind = ours ? "other_currency" : "unknown_payment";
        add(kind, payment.id, [payment.amount, payment.back, payment.id]);
      }
      const notice = this.linkOrders.find((one) => one.order === order);
      if (held.length === 0 && notice && !ours) {
        const refunds = this.refunds.filter((refund) => refund.order === order);
        const back = total(refunds.map(({ amount }) => amount));
        if (back < notice.amount) {
          add("unknown_payment", order, [notice.amount, back, order]);
        }
      }
    }
    for (const link of this.ours) {
      const { back, left, names } = this.linkMoney(link);
      const money = this.money.get(link);
      if (!money) {
        continue;
      }
      const untouched = left === 0 && back === 0;
      if (untouched && !this.closed.has(link) && now >= NOW + 24 * HOUR) {
        add("link_not_checked", link, [100_000, 0, link]);
      }
      if (money.deleted) {
        if (left > 0) {
          add("invoice_gone", link, [left, back, link], names);
        }
        continue;
      }
      if (money.unapplied > 0) {
        add("refund_not_applied", link, [money.unapplied, back, link]);
      }
      const extra = money.received - money.expected;
      if (left > 0 && extra > 0) {
        add("invoice_overpaid", link, [money.received, back, link], [String(money.expected), ...names]);
      }
      if (left - 100_000 > Math.max(0, extra)) {
        add("link_overpaid", link, [left, back, link], names);
      }
    }
    for (const [payment, amount] of this.bookingPaid) {
      const back = total(
        this.bookingRefunds.filter((one) => one.payment === payment).map((one) => one.amount)
      );
      if (back < amount) {
        add("booking_amount", payment, [amount, back, payment]);
      }
    }
    return found;
  }
}

/** One random thing that happens, to the made-up company and to the story of it. */
async function step(c: Company, story: Story, { one, roll }: Dice, number: number) {
  const { ours } = story;
  const amount = one([25_000, 50_000, 100_000]);
  const pay = async (payment: Payment) =>
    await c.event({
      amountMinor: payment.amount,
      currency: payment.currency,
      kind: "payment",
      linkId: payment.link,
      orderId: payment.order,
      paymentId: payment.id,
    });
  const orders = [...new Set(story.payments.map(({ order }) => order))];
  switch (one(["pay", "pay", "stray", "late", "notice", "refund", "refund", "loose", "book", "edit", "delete", "mark", "mark", "undo", "job", "job", "time"] as const)) {
    case "pay": {
      const link = one(ours);
      const same = story.ordersOf(link);
      const payment = {
        amount,
        currency: roll(8) === 0 ? "USD" : "INR",
        id: `p${number}`,
        link,
        order: same.length > 0 && roll(2) === 0 ? one(same) : `o${number}`,
      };
      // The link's own notice names no currency: the ledger's old fault, which is not tested here.
      if (payment.currency === "USD") {
        payment.order = `usd${number}`;
      }
      story.apply(() => story.payments.push(payment));
      await pay(payment);
      return;
    }
    case "stray": {
      const strays = orders.filter((order) => !story.linkOf(order));
      const payment = {
        amount,
        currency: roll(4) === 0 ? "USD" : "INR",
        id: `p${number}`,
        order: strays.length > 0 && roll(2) === 0 ? one(strays) : `o${number}`,
      };
      story.apply(() => story.payments.push(payment));
      await pay(payment);
      return;
    }
    case "late": {
      // The same payment again, as it was, or now with the link it was for.
      const payment = one(story.payments);
      if (!payment) {
        return;
      }
      const usd = story.payments.some(
        ({ currency, order }) => order === payment.order && currency === "USD"
      );
      story.apply(() => {
        if (!(payment.link || story.linkOf(payment.order) || usd) && roll(2) === 0) {
          payment.link = one(ours);
        }
      });
      await pay(payment);
      return;
    }
    case "notice": {
      const known = story.payments.filter(
        ({ currency, link, order }) => link && currency === "INR" && !order.startsWith("usd")
      );
      const about = one(known);
      const unknown = roll(3) === 0 || !about?.link;
      const notice = unknown
        ? { amount, link: roll(2) === 0 ? one(ours) : "not-ours", order: `n${number}` }
        : { amount: about.amount, link: about.link ?? "", order: about.order };
      if (story.linkOrders.some(({ order }) => order === notice.order)) {
        return;
      }
      story.apply(() => story.linkOrders.push(notice));
      await c.event({
        amountMinor: notice.amount,
        kind: "link_order",
        linkId: notice.link,
        orderId: notice.order,
      });
      return;
    }
    case "refund": {
      const payment = one(story.payments);
      if (!payment) {
        return;
      }
      const refund = { amount: roll(2) ? payment.amount : 25_000, id: `r${number}`, payment: payment.id };
      story.apply(() => story.refunds.push(refund));
      await c.refund(refund.amount, payment.id, refund.id);
      return;
    }
    case "loose": {
      // A refund that names only its order, or an earlier one that now names its payment too.
      const earlier = story.refunds.find(({ payment }) => !payment);
      if (earlier && roll(2) === 0) {
        const payment = one(story.payments.filter(({ order }) => order === earlier.order));
        if (payment) {
          story.apply(() => {
            earlier.payment = payment.id;
          });
          await c.event({
            amountMinor: earlier.amount,
            automatic: false,
            kind: "refund",
            orderId: earlier.order,
            paymentId: payment.id,
            refundId: earlier.id,
          });
        }
        return;
      }
      const order = one([...orders, ...story.linkOrders.map((notice) => notice.order)]);
      if (!order) {
        return;
      }
      const refund = { amount: 25_000 * (1 + roll(3)), id: `r${number}`, order };
      story.apply(() => story.refunds.push(refund));
      await c.event({
        amountMinor: refund.amount,
        automatic: false,
        kind: "refund",
        orderId: order,
        refundId: refund.id,
      });
      return;
    }
    case "book": {
      const [paid] = story.bookingPaid.keys();
      if (paid && roll(2) === 0) {
        const back = 1000 * (1 + roll(3)) * (roll(3) === 0 ? 1000 : 1);
        story.bookingRefunds.push({ amount: back, payment: paid });
        await c.t.mutation(api.bookings.markRefundedByPaymentId, {
          orderId: "cit_bk_1",
          paymentId: paid,
          reason: "Refund",
          refundAmount: back,
          refundId: `b${number}`,
          serverSecret: "synthetic-payment-secret",
        });
        return;
      }
      const wrong = 1_000_000 + number;
      expect(wrong).not.toBe(DUE);
      story.bookingPaid.set(`b${number}`, wrong);
      await c.book(wrong, `b${number}`);
      return;
    }
    case "edit": {
      const [index, link] = one([...ours.entries()]);
      const money = story.money.get(link);
      if (!money || money.deleted) {
        return;
      }
      if (roll(2)) {
        money.expected = one([50_000, 100_000, 300_000]);
      } else {
        money.received = one([0, 50_000, 100_000]);
      }
      await c.as("Finance").mutation(api.crm.finance.updateInvoice, {
        expectedAmount: money.expected / 100,
        invoiceId: [c.mice, c.cement][index].invoiceId,
        receivedAmount: money.received / 100,
      });
      return;
    }
    case "delete": {
      const [index, link] = one([...ours.entries()]);
      const money = story.money.get(link);
      const { back, left } = story.linkMoney(link);
      if (!money || money.deleted || left + back > 0) {
        return;
      }
      story.closed.add(link);
      money.deleted = true;
      await c.event({ kind: "link_status", linkId: link, status: "expired" });
      await c.as("Finance").mutation(api.crm.finance.removeInvoice, {
        invoiceId: [c.mice, c.cement][index].invoiceId,
      });
      return;
    }
    case "mark": {
      const row = one((await c.list()).rows.filter(({ canCheck, checked }) => canCheck && !checked));
      if (row) {
        const shown = shownAs(row);
        const same = story.open(Date.now()).filter((entry) => entry.row === shown);
        // Two links can hold the same amounts, never the same id in Cashfree.
        expect(same).toHaveLength(1);
        story.marks.add(same[0].covers);
        await c.mark(row.id);
      }
      return;
    }
    case "undo": {
      const row = one((await c.list()).rows.filter(({ checked }) => checked));
      if (row) {
        const shown = shownAs(row);
        for (const { covers } of story.open(Date.now()).filter((entry) => entry.row === shown)) {
          story.marks.delete(covers);
        }
        await c.undo(row.id);
      }
      return;
    }
    case "job":
      await c.runJob();
      return;
    case "time":
      vi.setSystemTime(Date.now() + one([MINUTE, 15 * MINUTE, 15 * MINUTE, 26 * HOUR]));
      return;
    default:
  }
}

type Row = Awaited<ReturnType<Company["list"]>>["rows"][number];
const shownAs = ({ amountMinor, kind, paymentId, refundedMinor }: Row) =>
  JSON.stringify([kind, amountMinor, refundedMinor, paymentId]);

async function live(seed: number) {
  const c = await company();
  const story = new Story([c.mice.linkId, c.cement.linkId]);
  const random = dice(seed);
  for (let number = 1; number <= STEPS; number += 1) {
    // No two things happen in the same instant.
    vi.setSystemTime(Date.now() + 1);
    await step(c, story, random, number);
    const { complete, rows } = await c.list();
    const shown = rows.map((row) => `${shownAs(row)} ${row.checked !== null}`).sort();
    const expected = story
      .open(Date.now())
      .map(({ covers, row }) => `${row} ${story.marks.has(covers)}`)
      .sort();
    expect(shown, `seed ${seed}, step ${number}`).toEqual(expected);
    expect(complete).toBe(true);
    const open = rows.filter(({ checked }) => checked === null).length;
    expect(await c.waiting()).toEqual({ complete: true, total: open });
  }
}

beforeEach(setUpPayments);
afterEach(tearDownPayments);

test.each(Array.from({ length: RUNS }, (_, index) => index + 1))(
  "random payments, seed %i: the page holds exactly what is open",
  live
);
