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

/** A small repeatable random source. */
function dice(seed: number) {
  let state = seed;
  const roll = (sides: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % sides;
  };
  // The first few numbers of neighbouring seeds are alike.
  for (let warm = 0; warm < 5; warm += 1) {
    roll(2);
  }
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

const byText = (one: string, other: string) => one.localeCompare(other);
const total = (amounts: number[]) => amounts.reduce((sum, amount) => sum + amount, 0);

const expected = (
  kind: string,
  place: string,
  facts: (number | string)[],
  names: string[] = []
): Expected => ({
  covers: JSON.stringify([kind, place, facts, names]),
  row: JSON.stringify([kind, ...facts]),
});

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

  readonly ours: readonly string[];

  constructor(ours: readonly string[]) {
    this.ours = ours;
    for (const link of ours) {
      this.money.set(link, { deleted: false, expected: 100_000, received: 0, unapplied: 0 });
    }
  }

  linkOf(order: string) {
    const named = [
      ...this.payments.filter((payment) => payment.order === order).map(({ link }) => link),
      ...this.linkOrders.filter((notice) => notice.order === order).map(({ link }) => link),
    ];
    return named.find((link) => link && this.money.has(link));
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
    const inTurn = payments.sort(
      (one, other) =>
        Number(credited(other)) - Number(credited(one)) || (one.id < other.id ? -1 : 1)
    );
    return inTurn.map((payment) => {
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
      const own = this.payments.filter((payment) => payment.order === order);
      const names = new Set(own.map(({ id }) => id));
      const refunds = this.refunds.filter(
        (refund) => refund.order === order || (refund.payment && names.has(refund.payment))
      );
      // One payment in any currency takes the place of the link's own figure.
      if (own.length > 0) {
        return {
          back: total(inRupees.map((payment) => payment.back)),
          other: total(own.map((one) => (one.currency === "INR" ? 0 : one.amount))),
          paid: total(inRupees.map(({ amount }) => amount)),
          units: inRupees.map((_, index) => `${order}#${index}`),
          went: refunds.map(({ id }) => id),
        };
      }
      const paid = notices[0]?.amount ?? 0;
      const back = Math.min(paid, total(refunds.map(({ amount }) => amount)));
      return {
        back,
        other: 0,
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
      names: [...parts.flatMap(({ units }) => units), ...parts.flatMap(({ went }) => went)].sort(
        byText
      ),
      other: total(parts.map((part) => part.other)),
      paid,
    };
  }

  /** Whether money in another currency came in on the link and has not all gone back. */
  holdsOther(link: string) {
    return this.ordersOf(link).some((order) =>
      this.held(order).some(({ amount, back, credited }) => !credited && amount > back)
    );
  }

  /** Runs `change`, and moves each invoice by what that changed on its link. */
  apply(change: () => void) {
    const before = this.ours.map((link) => this.linkMoney(link));
    change();
    for (const [index, link] of this.ours.entries()) {
      const now = this.linkMoney(link);
      const delta = now.left - before[index].left;
      const neverRupees = now.other > before[index].other && now.paid < before[index].paid;
      const money = this.money.get(link);
      if (money && !money.deleted) {
        const wanted = money.received + delta;
        money.received = Math.max(0, wanted);
        money.unapplied += neverRupees ? 0 : Math.max(0, -wanted);
      }
    }
  }

  openStrays(): Expected[] {
    const orders = [...this.payments, ...this.linkOrders].map((one) => one.order);
    return [...new Set(orders)].flatMap((order) => {
      const held = this.held(order);
      const ours = this.linkOf(order) !== undefined;
      const notice = this.linkOrders.find((one) => one.order === order);
      if (held.length === 0 && notice && !ours) {
        const refunds = this.refunds.filter((refund) => refund.order === order);
        const back = total(refunds.map(({ amount }) => amount));
        return back < notice.amount
          ? [expected("unknown_payment", order, [notice.amount, back, order])]
          : [];
      }
      const kind = ours ? "other_currency" : "unknown_payment";
      return held
        .filter(({ amount, back, credited }) => !credited && amount > back)
        .map(({ amount, back, id }) => expected(kind, id, [amount, back, id]));
    });
  }

  openOnLink(link: string, money: Money, now: number): Expected[] {
    const { back, left, names, other } = this.linkMoney(link);
    const found: Expected[] = [];
    if (left + back + other === 0 && !this.closed.has(link) && now >= NOW + 24 * HOUR) {
      found.push(expected("link_not_checked", link, [100_000, 0, link]));
    }
    if (money.deleted) {
      return left > 0
        ? [...found, expected("invoice_gone", link, [left, back, link], names)]
        : found;
    }
    if (money.unapplied > 0) {
      found.push(expected("refund_not_applied", link, [money.unapplied, back, link]));
    }
    const extra = money.received - money.expected;
    if (left > 0 && extra > 0) {
      const covers = [String(money.expected), ...names];
      found.push(expected("invoice_overpaid", link, [money.received, back, link], covers));
    }
    if (left - 100_000 > Math.max(0, extra)) {
      found.push(expected("link_overpaid", link, [left, back, link], names));
    }
    return found;
  }

  openBookings(): Expected[] {
    return [...this.bookingPaid].flatMap(([payment, amount]) => {
      const refunds = this.bookingRefunds.filter((one) => one.payment === payment);
      const back = total(refunds.map((one) => one.amount));
      return back < amount ? [expected("booking_amount", payment, [amount, back, payment])] : [];
    });
  }

  open(now: number): Expected[] {
    const onLinks = [...this.money].flatMap(([link, money]) => this.openOnLink(link, money, now));
    return [...this.openStrays(), ...onLinks, ...this.openBookings()];
  }
}

interface World {
  c: Company;
  dice: Dice;
  /** Which step it is, to give everything an id of its own. */
  number: number;
  story: Story;
}

const AMOUNTS = [25_000, 50_000, 100_000];
const ordersIn = ({ story }: World) => [...new Set(story.payments.map(({ order }) => order))];

const notify = async ({ c }: World, payment: Payment) =>
  await c.event({
    amountMinor: payment.amount,
    currency: payment.currency,
    kind: "payment",
    linkId: payment.link,
    orderId: payment.order,
    paymentId: payment.id,
  });

/** Everything that can happen, to the made-up company and to the story of it. */
const HAPPENS = {
  book: async (world: World) => {
    const {
      c,
      dice: { roll },
      number,
      story,
    } = world;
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
  },
  delete: async (world: World) => {
    const {
      c,
      dice: { one },
      story,
    } = world;
    const [index, link] = one([...story.ours.entries()]);
    const money = story.money.get(link);
    const { back, left } = story.linkMoney(link);
    if (!money || money.deleted || left + back > 0) {
      return;
    }
    const removal = () =>
      c.as("Finance").mutation(api.crm.finance.removeInvoice, {
        invoiceId: [c.mice, c.cement][index].invoiceId,
      });
    if (story.holdsOther(link)) {
      await expect(removal()).rejects.toThrow("paid in another currency");
      return;
    }
    story.closed.add(link);
    money.deleted = true;
    await c.event({ kind: "link_status", linkId: link, status: "expired" });
    await removal();
  },
  edit: async (world: World) => {
    const {
      c,
      dice: { one, roll },
      story,
    } = world;
    const [index, link] = one([...story.ours.entries()]);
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
  },
  job: async ({ c }: World) => await c.runJob(),
  late: async (world: World) => {
    const {
      dice: { one, roll },
      story,
    } = world;
    // The same payment again, as it was, or now with the link it was for.
    const payment = one(story.payments);
    if (!payment) {
      return;
    }
    story.apply(() => {
      if (!(payment.link || story.linkOf(payment.order)) && roll(2) === 0) {
        payment.link = one(story.ours);
      }
    });
    await notify(world, payment);
  },
  loose: async (world: World) => {
    const {
      c,
      dice: { one, roll },
      number,
      story,
    } = world;
    const orders = ordersIn(world);
    // A refund that names only its order, or an earlier one that now names its payment too.
    const earlier = story.refunds.find((known) => !known.payment);
    if (earlier && roll(2) === 0) {
      const payment = one(story.payments.filter((known) => known.order === earlier.order));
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
    const named = story.linkOrders.map((notice) => notice.order);
    const order = one([...orders, ...named]);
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
  },
  mark: async (world: World) => {
    const {
      c,
      dice: { one },
      story,
    } = world;
    const row = one((await c.list()).rows.filter(({ canCheck, checked }) => canCheck && !checked));
    if (row) {
      const shown = shownAs(row);
      const same = story.open(Date.now()).filter((entry) => entry.row === shown);
      // Two links can hold the same amounts, never the same id in Cashfree.
      expect(same).toHaveLength(1);
      story.marks.add(same[0].covers);
      await c.mark(row.id);
    }
  },
  notice: async (world: World) => {
    const {
      c,
      dice: { one, roll },
      number,
      story,
    } = world;
    const amount = one(AMOUNTS);
    const known = story.payments.filter(({ link }) => link);
    const about = one(known);
    const unknown = roll(3) === 0 || !about?.link;
    const notice = unknown
      ? { amount, link: roll(2) === 0 ? one(story.ours) : "not-ours", order: `n${number}` }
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
  },
  pay: async (world: World) => {
    const {
      dice: { one, roll },
      number,
      story,
    } = world;
    const amount = one(AMOUNTS);
    const link = one(story.ours);
    const same = story.ordersOf(link);
    const payment = {
      amount,
      currency: roll(8) === 0 ? "USD" : "INR",
      id: `p${number}`,
      link,
      order: same.length > 0 && roll(2) === 0 ? one(same) : `o${number}`,
    };
    story.apply(() => story.payments.push(payment));
    await notify(world, payment);
  },
  refund: async (world: World) => {
    const {
      c,
      dice: { one, roll },
      number,
      story,
    } = world;
    const payment = one(story.payments);
    if (!payment) {
      return;
    }
    const refund = {
      amount: roll(2) ? payment.amount : 25_000,
      id: `r${number}`,
      payment: payment.id,
    };
    story.apply(() => story.refunds.push(refund));
    await c.refund(refund.amount, payment.id, refund.id);
  },
  stray: async (world: World) => {
    const {
      dice: { one, roll },
      number,
      story,
    } = world;
    const amount = one(AMOUNTS);
    const orders = ordersIn(world);
    const strays = orders.filter((order) => !story.linkOf(order));
    const payment = {
      amount,
      currency: roll(4) === 0 ? "USD" : "INR",
      id: `p${number}`,
      order: strays.length > 0 && roll(2) === 0 ? one(strays) : `o${number}`,
    };
    story.apply(() => story.payments.push(payment));
    await notify(world, payment);
  },
  time: ({ dice: { one } }: World) => {
    vi.setSystemTime(Date.now() + one([MINUTE, 15 * MINUTE, 15 * MINUTE, 26 * HOUR]));
    return Promise.resolve();
  },
  undo: async (world: World) => {
    const {
      c,
      dice: { one },
      story,
    } = world;
    const row = one((await c.list()).rows.filter(({ checked }) => checked));
    if (row) {
      const shown = shownAs(row);
      for (const { covers } of story.open(Date.now()).filter((entry) => entry.row === shown)) {
        story.marks.delete(covers);
      }
      await c.undo(row.id);
    }
  },
} satisfies Record<string, (world: World) => Promise<void>>;

/** What is likelier is here more than once. */
const LIKELY: readonly (keyof typeof HAPPENS)[] = [
  "pay",
  "pay",
  "stray",
  "late",
  "notice",
  "refund",
  "refund",
  "loose",
  "book",
  "edit",
  "delete",
  "mark",
  "mark",
  "undo",
  "job",
  "job",
  "time",
];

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
    await HAPPENS[random.one(LIKELY)]({ c, dice: random, number, story });
    const { complete, rows } = await c.list();
    const shown = rows.map((row) => `${shownAs(row)} ${row.checked !== null}`);
    const open = story.open(Date.now());
    const wanted = open.map(({ covers, row }) => `${row} ${story.marks.has(covers)}`);
    expect([...shown].sort(byText), `seed ${seed}, step ${number}`).toEqual(
      [...wanted].sort(byText)
    );
    expect(complete).toBe(true);
    const unchecked = rows.filter(({ checked }) => checked === null).length;
    expect(await c.waiting()).toEqual({ complete: true, total: unchecked });
  }
}

beforeEach(setUpPayments);
afterEach(tearDownPayments);

test.each(Array.from({ length: RUNS }, (_, index) => index + 1))(
  "random payments, seed %i: the page holds exactly what is open",
  live
);
