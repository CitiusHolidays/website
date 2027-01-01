// biome-ignore-all lint/performance/noAwaitInLoops: every step happens after the one before it.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type CashfreeWebhookDeps, processCashfreeWebhook } from "../src/lib/cashfree/webhook";
import type { JsonObject } from "../src/lib/jsonValue";
import { api, internal } from "./_generated/api";
import { ALL_ROLES } from "./crm/lib/rolePolicy";
import {
  type Company,
  company,
  DUE,
  HOUR,
  kinds,
  SECRET,
  setSwitch,
  setUpPayments,
  tearDownPayments,
} from "./crm/paymentReview.fixture";
import { modules } from "./test.setup";

/**
 * Money Cashfree took for a website order that no booking here carries. Each notice is the provider's
 * text, read and sent on by the webhook's own code into the real mutations. Every payment is made up.
 */

const MINUTE = 60 * 1000;
const ORDER = "cit_bk_nobody000001";
const OURS = new Set(["booking_not_saved", "booking_without_payment"]);

const nothingFails = { writing: false };
const faults = { ...nothingFails };
/** The real functions, except that writing the payment down can be made to fail. */
const functions = {
  ...modules,
  "./unbookedPayments.ts": async () => {
    const real = await import("./unbookedPayments");
    return {
      ...real,
      get record() {
        if (faults.writing) {
          throw new Error("The write failed");
        }
        return real.record;
      },
    };
  },
};

beforeEach(setUpPayments);
afterEach(() => {
  Object.assign(faults, nothingFails);
  tearDownPayments();
});

const byText = (one: string, other: string) => one.localeCompare(other);

/** One delivery of the webhook. A throw is what Cashfree is answered with an error. */
async function deliver({ t }: Company, type: string, data: JsonObject) {
  const deps: CashfreeWebhookDeps = {
    confirmBookingByOrderId: (args) => t.mutation(api.bookings.confirmBookingByOrderId, args),
    getServerSecret: () => SECRET,
    markPaymentFailedByOrderId: (args) => t.mutation(api.bookings.markPaymentFailedByOrderId, args),
    markRefundedByPaymentId: (args) => t.mutation(api.bookings.markRefundedByPaymentId, args),
    recordLinkEvent: (args) => t.mutation(api.crm.paymentLinkEvents.recordCashfreeLinkEvent, args),
  };
  return (await processCashfreeWebhook(JSON.stringify({ data, type }), deps)).action;
}

interface Paid {
  amount?: number;
  currency?: string;
  id?: string;
  order?: string;
}
const attempt = (
  c: Company,
  status: string,
  { amount = DUE, currency = "INR", id = "5001", order = ORDER }: Paid = {}
) =>
  deliver(c, `PAYMENT_${status}_WEBHOOK`, {
    customer_details: { customer_name: "Asha Example", customer_phone: "9999900001" },
    order: { order_amount: amount / 100, order_currency: currency, order_id: order },
    payment: { cf_payment_id: id, payment_message: "For Asha", payment_status: status },
  });
const paid = (c: Company, payment?: Paid) => attempt(c, "SUCCESS", payment);
const refunded = (
  c: Company,
  amount: number,
  {
    id = "5001",
    order = ORDER,
    refund = "r1",
  }: { id?: string; order?: string; refund?: string } = {}
) =>
  deliver(c, "REFUND_STATUS_WEBHOOK", {
    refund: {
      cf_payment_id: id,
      cf_refund_id: refund,
      order_id: order,
      refund_amount: amount / 100,
      refund_status: "SUCCESS",
    },
  });

/** The booking of an order, as checkout saves it. */
const saveBooking = ({ t }: Company, order = ORDER) =>
  t.run(async (ctx) => {
    const trip = await ctx.db.query("trips").first();
    if (!trip) {
      throw new Error("The fixture has no trip");
    }
    await ctx.db.insert("bookings", {
      createdAt: Date.now(),
      currency: "INR",
      providerOrderId: order,
      providerPaymentId: "",
      razorpayOrderId: order,
      razorpayPaymentId: "",
      status: "pending",
      totalAmount: DUE,
      travelers: 1,
      tripId: trip._id,
      updatedAt: Date.now(),
      userId: "made-up-customer",
    });
  });
/** What the page shows of these payments. After a day it also has links of the fixture that ended. */
const mine = async (c: Company) => (await c.list()).rows.filter(({ kind }) => OURS.has(kind));
const stored = ({ t }: Company) => t.run((ctx) => ctx.db.query("unbookedPayments").collect());

test("Finance can trace it from the row alone", async () => {
  const c = await company();
  const from = Date.now();
  expect(await paid(c)).toBe("booking.payment");
  await c.later(3 * MINUTE);
  const rows = await mine(c);
  expect(rows).toMatchObject([
    {
      amountMinor: DUE,
      canCheck: true,
      currency: "INR",
      invoiceId: null,
      kind: "booking_not_saved",
      orderId: ORDER,
      paymentId: "5001",
      refundedMinor: 0,
    },
  ]);
  // When it was paid, not when it was written down.
  expect(rows[0].since - from).toBeLessThan(MINUTE);
  expect((await c.waiting()).total).toBe(1);
});

test("the record holds ids, an amount and times, and nothing about a person", async () => {
  const c = await company();
  await paid(c);
  await c.later(3 * MINUTE);
  const [row] = await stored(c);
  expect(Object.keys(row).sort(byText)).toEqual([
    "_creationTime",
    "_id",
    "amountMinor",
    "createdAt",
    "currency",
    "orderId",
    "paidAt",
    "paymentId",
  ]);
});

test.each(ALL_ROLES)("%s sees it exactly when they see website bookings here", async (role) => {
  const c = await company();
  await c.book(DUE - 100);
  await paid(c);
  await c.later(3 * MINUTE);
  const seen = await c.list(role).then(kinds, () => "refused");
  const booking = Array.isArray(seen) && seen.includes("booking_amount");
  expect(Array.isArray(seen) && seen.includes("booking_not_saved")).toBe(booking);
  expect(booking).toBe(
    ["Admin", "Directors", "Finance", "Accounts", "Accounts Head", "Director Cement"].includes(role)
  );
});

describe("once", () => {
  test("two notices at the same moment, and later repeats", async () => {
    const c = await company();
    await Promise.all([paid(c), paid(c)]);
    await c.later(3 * MINUTE);
    await paid(c);
    await c.later(25 * HOUR);
    expect(await stored(c)).toHaveLength(1);
    expect(kinds({ rows: await mine(c) })).toEqual(["booking_not_saved"]);
  });

  test("two writes at the same moment", async () => {
    const c = await company();
    const payment = {
      amountMinor: DUE,
      currency: "INR",
      orderId: ORDER,
      paidAt: Date.now(),
      paymentId: "5001",
    };
    await Promise.all([1, 2, 3].map(() => c.t.mutation(internal.unbookedPayments.record, payment)));
    expect(await stored(c)).toHaveLength(1);
  });

  test("two payments on one order are two rows, and each goes with its own refund", async () => {
    const c = await company();
    await paid(c);
    await paid(c, { id: "5002" });
    await c.later(3 * MINUTE);
    expect(kinds(await c.list())).toEqual(["booking_not_saved", "booking_not_saved"]);
    await refunded(c, DUE, { id: "5002" });
    expect(await mine(c)).toMatchObject([{ paymentId: "5001" }]);
  });
});

describe("an ordinary payment leaves nothing here", () => {
  test("its booking was there", async () => {
    const c = await company();
    await saveBooking(c);
    await paid(c);
    await c.later(25 * HOUR);
    expect(await stored(c)).toEqual([]);
    expect(await mine(c)).toEqual([]);
  });

  test("its booking was saved a moment later, and then told of the payment", async () => {
    const c = await company();
    await paid(c);
    await saveBooking(c);
    await paid(c);
    await c.later(25 * HOUR);
    expect(await stored(c)).toEqual([]);
    expect(await mine(c)).toEqual([]);
  });

  test("a failed or dropped try, a payment link and an unreadable notice", async () => {
    const c = await company();
    await attempt(c, "FAILED");
    await attempt(c, "USER_DROPPED");
    await paid(c, { id: "5003", order: "CFPay_link_1" });
    await expect(paid(c, { amount: Number.NaN })).rejects.toThrow("order_amount is not an amount");
    await c.later(25 * HOUR);
    expect(await stored(c)).toEqual([]);
  });
});

describe("a booking that was saved after the notice", () => {
  test("does not hide the money while it does not have the payment", async () => {
    const c = await company();
    await paid(c);
    await saveBooking(c);
    await c.later(3 * MINUTE);
    expect(await mine(c)).toMatchObject([
      { expectedMinor: DUE, kind: "booking_without_payment", subject: "Fixture Yatra" },
    ]);
  });

  test("ends the row once it was paid with it, and a mark never covered the change", async () => {
    const c = await company();
    await paid(c);
    await c.later(3 * MINUTE);
    await c.mark((await c.list()).rows[0].id);
    await saveBooking(c);
    expect(await mine(c)).toMatchObject([{ checked: null }]);
    await paid(c);
    expect(await mine(c)).toEqual([]);
  });

  test("hands a wrong amount over to the booking's own row", async () => {
    const c = await company();
    await paid(c, { amount: DUE - 100 });
    await c.later(3 * MINUTE);
    await saveBooking(c);
    await paid(c, { amount: DUE - 100 });
    expect(kinds(await c.list())).toEqual(["booking_amount"]);
  });
});

describe("refunds", () => {
  test("a part keeps the row, shows what went back and drops an earlier mark", async () => {
    const c = await company();
    await paid(c, { amount: 9900, currency: "USD" });
    await c.later(3 * MINUTE);
    await c.mark((await c.list()).rows[0].id);
    await refunded(c, 1000);
    expect(await mine(c)).toMatchObject([
      { amountMinor: 9900, checked: null, currency: "USD", refundedMinor: 1000 },
    ]);
    await refunded(c, 8900, { refund: "r2" });
    await refunded(c, 8900, { refund: "r2" });
    expect(await mine(c)).toEqual([]);
  });

  test("one that was heard of first counts", async () => {
    const c = await company();
    await refunded(c, DUE);
    await paid(c);
    await c.later(25 * HOUR);
    expect(await mine(c)).toEqual([]);
  });

  // The webhook has always refused this one (400), because a booking's refund must name its payment.
  // The money then stays on the page, which is the safe side, until somebody marks it.
  test("one that names only its order is refused, and the row stays", async () => {
    const c = await company();
    await paid(c);
    await c.later(3 * MINUTE);
    await expect(refunded(c, DUE, { id: "" })).rejects.toThrow("cf_payment_id is missing");
    expect(await mine(c)).toMatchObject([{ refundedMinor: 0 }]);
  });
});

describe("a fault in writing it down", () => {
  test("changes no answer, and a later try writes it", async () => {
    const c = await company({ functions });
    faults.writing = true;
    expect(await paid(c)).toBe("booking.payment");
    await c.later(3 * MINUTE);
    expect(await stored(c)).toEqual([]);
    faults.writing = false;
    await c.later(HOUR);
    expect(kinds({ rows: await mine(c) })).toEqual(["booking_not_saved"]);
  });

  test("does not hold up a payment that has its booking", async () => {
    const c = await company({ functions });
    faults.writing = true;
    await saveBooking(c);
    await paid(c);
    const booking = await c.t.run((ctx) =>
      ctx.db
        .query("bookings")
        .withIndex("by_providerOrderId", (q) => q.eq("providerOrderId", ORDER))
        .unique()
    );
    expect(booking?.status).toBe("confirmed");
  });
});

test("an amount that is no number is still money that came in", async () => {
  const c = await company();
  await c.t.mutation(api.bookings.confirmBookingByOrderId, {
    orderId: ORDER,
    paidAmount: Number.NaN,
    paidCurrency: "INR",
    paymentId: "5001",
    providerEventId: "made-up",
    reason: "Payment",
    serverSecret: SECRET,
  });
  await c.later(3 * MINUTE);
  expect(await mine(c)).toMatchObject([{ amountMinor: null, kind: "booking_not_saved" }]);
});

test("it is recorded while the page is switched off, and there when it goes on", async () => {
  const c = await company({ on: false });
  await paid(c);
  await c.later(3 * MINUTE);
  expect(await mine(c)).toEqual([]);
  await setSwitch(c.t, "enabled");
  expect(kinds({ rows: await mine(c) })).toEqual(["booking_not_saved"]);
});

test("it stays on the page after the job has passed it, also a day later", async () => {
  const c = await company();
  await paid(c);
  await c.later(HOUR);
  await c.runJob();
  await c.later(26 * HOUR);
  await c.runJob();
  expect(kinds({ rows: await mine(c) })).toEqual(["booking_not_saved"]);
  await refunded(c, DUE);
  await c.later(26 * HOUR);
  await c.runJob();
  expect(await mine(c)).toEqual([]);
  expect(await c.t.run((ctx) => ctx.db.query("paymentReviewFinds").collect())).toEqual([]);
});

test("recording it books, refunds, emails and tells nobody", async () => {
  const c = await company();
  const count = () =>
    c.t.run(async (ctx) => {
      const rows = await Promise.all([
        ctx.db.query("bookings").collect(),
        ctx.db.query("bookingPaymentEvents").collect(),
        ctx.db.query("notifications").collect(),
        ctx.db.query("notificationEmailOutbox").collect(),
        ctx.db.query("paymentLinkFacts").collect(),
      ]);
      return JSON.stringify(rows);
    });
  const before = await count();
  await paid(c);
  await c.later(25 * HOUR);
  expect(await count()).toBe(before);
});

test("the retention run takes it only after eight years", async () => {
  const c = await company();
  await c.t.run(async (ctx) => {
    const payment = { amountMinor: DUE, currency: "INR", orderId: ORDER };
    const old = Date.parse("2018-12-01T06:00:00Z");
    await ctx.db.insert("unbookedPayments", {
      ...payment,
      createdAt: old,
      paidAt: old,
      paymentId: "old",
    });
    await ctx.db.insert("unbookedPayments", {
      ...payment,
      createdAt: Date.now(),
      paidAt: Date.now(),
      paymentId: "new",
    });
    await ctx.db.insert("operationalControlStates", {
      key: "jobs.retire_financial_records",
      reason: "Synthetic",
      revision: 1,
      state: "enabled",
      updatedAt: Date.now(),
      updatedBy: "synthetic",
      updatedByName: "Synthetic",
    });
  });
  await c.t.mutation(internal.crm.retention.financialRecords.purgeExpired, {});
  await c.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect((await stored(c)).map(({ paymentId }) => paymentId)).toEqual(["new"]);
});

/** A small repeatable random source. */
function dice(seed: number) {
  let state = seed * 7919 + 17;
  return (sides: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return Math.floor(state / 7) % sides;
  };
}

interface Known {
  amount: number;
  back: Map<string, number>;
  /** Some booking had its order when a notice of it came. */
  carried: boolean;
  heard: boolean;
  order: string;
}

const ORDERS = ["cit_bk_random00001", "cit_bk_random00002", "cit_bk_random00003"];

/** What happens to made-up payments in one random life, with a plain list of it beside. */
async function live(seed: number) {
  const c = await company({ functions });
  const roll = dice(seed);
  const saved = new Set<string>();
  const payments = new Map<string, Known>();
  const steps = {
    fail: async (id: string, { order }: Known) => {
      await attempt(c, "FAILED", { id: `9${id}`, order });
    },
    pay: async (id: string, payment: Known) => {
      payment.heard = true;
      payment.carried ||= saved.has(payment.order);
      const notice = () => paid(c, { ...payment, id });
      await Promise.all(roll(3) === 0 ? [notice(), notice()] : [notice()]);
    },
    refund: async (id: string, { amount, back, order }: Known) => {
      const refund = `${id}${roll(3)}`;
      const part = back.get(refund) ?? [amount, amount / 2, 1000][roll(3)];
      back.set(refund, part);
      await refunded(c, part, { id, order, refund });
    },
    save: async (_id: string, { order }: Known) => {
      if (!saved.has(order)) {
        saved.add(order);
        await saveBooking(c, order);
      }
    },
  };
  const likely = ["pay", "pay", "pay", "refund", "save", "fail"] as const;
  for (let round = 0; round < 10; round += 1) {
    // A few things in one moment, and then time for what follows from them.
    faults.writing = roll(4) === 0;
    for (let count = 1 + roll(4); count > 0; count -= 1) {
      const id = String(7001 + roll(5));
      const payment = payments.get(id) ?? {
        amount: roll(3) === 0 ? DUE - 5000 : DUE,
        back: new Map<string, number>(),
        carried: false,
        heard: false,
        order: ORDERS[roll(ORDERS.length)],
      };
      payments.set(id, payment);
      await steps[likely[roll(likely.length)]](id, payment);
    }
    await c.later(3 * MINUTE);
    if (faults.writing) {
      faults.writing = false;
      await c.later(HOUR);
    }
    if (roll(3) === 0) {
      await c.runJob();
    }
    const open = [...payments].filter(
      ([, { amount, back, heard }]) =>
        heard && [...back.values()].reduce((sum, part) => sum + part, 0) < amount
    );
    const { complete, rows } = await c.list();
    const shown = rows.flatMap(({ kind, paymentId }) => (OURS.has(kind) ? (paymentId ?? "") : []));
    const expected = open.filter(([, { carried }]) => !carried).map(([id]) => id);
    const at = `seed ${seed}, round ${round}`;
    expect(complete, at).toBe(true);
    expect(shown.sort(byText), at).toEqual(expected.sort(byText));
    for (const { kind, paymentId } of rows.filter((row) => OURS.has(row.kind))) {
      const order = payments.get(paymentId ?? "")?.order ?? "";
      expect(kind, at).toBe(saved.has(order) ? "booking_without_payment" : "booking_not_saved");
    }
    // Money that is neither shown nor what a booking stands on would be lost.
    const paidWith = await c.t.run(async (ctx) =>
      (await ctx.db.query("bookings").collect()).flatMap(({ providerPaymentId, status }) =>
        status === "confirmed" ? (providerPaymentId ?? []) : []
      )
    );
    const found = [...rows.map(({ paymentId }) => paymentId ?? ""), ...paidWith];
    expect(found.sort(byText), at).toEqual(open.map(([id]) => id).sort(byText));
  }
}

test.each(Array.from({ length: 60 }, (_, index) => index + 1))(
  "random life %i: shown is what was paid, not fully refunded and not carried by a booking",
  live
);
