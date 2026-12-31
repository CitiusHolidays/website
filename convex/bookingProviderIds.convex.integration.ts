import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { bookingOrderId, bookingPaymentId } from "./lib/bookingProviderIds";
import schema from "./schema";
import { modules } from "./test.setup";

/**
 * A booking's provider ids are moving to neutral column names. Until the old columns go, rows of
 * three kinds exist side by side: old names only, both, and both but written on by an older
 * version. Payments must find and settle all of them. Every id is made up.
 */

const PAYMENT_SECRET = "synthetic-payment-secret";
const MIGRATION_SECRET = "synthetic-migration-secret";
const NOW = Date.parse("2026-12-31T06:00:00Z");
const DUE = 12_500_000;

function harness() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  rateLimiterTest.register(t, "rateLimiter");
  return t;
}
type Harness = ReturnType<typeof harness>;

async function seedTrip(t: Harness) {
  return await t.run((ctx) =>
    ctx.db.insert("trips", {
      availableSeats: 1000,
      createdAt: NOW,
      endDate: "2027-06-18",
      isActive: true,
      name: "Fixture Yatra",
      priceInr: DUE / 2,
      priceUsd: 75_000,
      slug: "fixture-yatra",
      startDate: "2027-06-10",
      totalSeats: 1000,
      updatedAt: NOW,
    })
  );
}

async function seedBooking(t: Harness, key: string, fields: Partial<Doc<"bookings">> = {}) {
  return await t.run(async (ctx) => {
    const trip = await ctx.db.query("trips").first();
    if (!trip) {
      throw new Error("Seed the trip first");
    }
    return await ctx.db.insert("bookings", {
      createdAt: NOW,
      currency: "INR",
      razorpayOrderId: `order_${key}`,
      razorpayPaymentId: "",
      status: "pending",
      totalAmount: DUE,
      travelers: 2,
      tripId: trip._id,
      updatedAt: NOW,
      userId: "fixture-owner",
      ...fields,
    });
  });
}

const allBookings = (t: Harness) => t.run((ctx) => ctx.db.query("bookings").collect());

const pay = (t: Harness, orderId: string, paymentId: string) =>
  t.mutation(api.bookings.confirmBookingByOrderId, {
    orderId,
    paidAmount: DUE,
    paidCurrency: "INR",
    paymentId,
    providerEventId: `paid:${paymentId}`,
    reason: "Synthetic payment",
    serverSecret: PAYMENT_SECRET,
  });

const refund = (t: Harness, paymentId: string) =>
  t.mutation(api.bookings.markRefundedByPaymentId, {
    paymentId,
    reason: "Synthetic refund",
    refundAmount: DUE,
    refundId: `refund_${paymentId}`,
    serverSecret: PAYMENT_SECRET,
  });

const step = (t: Harness, options: { limit?: number; restart?: boolean } = {}) =>
  t.mutation(internal.bookingProviderIdBackfill.backfill, {
    secret: MIGRATION_SECRET,
    ...options,
  });

async function runBackfill(t: Harness, limit: number, restart = false) {
  let result = await step(t, { limit, restart });
  let steps = 1;
  while (result.status === "running") {
    result = await step(t, { limit });
    steps += 1;
  }
  return { ...result, steps };
}

function dice(seed: number) {
  let state = seed;
  return (limit: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % limit;
  };
}

/** Bookings of both kinds, paid and refunded while the backfill goes over them. */
async function randomBookings(pick: ReturnType<typeof dice>) {
  const t = harness();
  await seedTrip(t);
  const expected = Array.from({ length: 6 }, () => ({ payment: "", status: "pending" }));
  for (const index of expected.keys()) {
    const isNew = pick(3) === 0;
    await seedBooking(t, String(index), {
      ...(isNew && { providerOrderId: `order_${index}`, providerPaymentId: "" }),
    });
  }
  const change = async (index: number) => {
    const payment = `pay_${index}`;
    const isPaid = expected[index]?.status !== "pending";
    await (isPaid ? refund(t, payment) : pay(t, `order_${index}`, payment));
    expected[index] = { payment, status: isPaid ? "refunded" : "confirmed" };
  };
  for (let turn = 0; turn < 14; turn += 1) {
    const index = pick(expected.length);
    const isOver = expected[index]?.status === "refunded";
    await (isOver || pick(3) === 0 ? step(t, { limit: 1 + pick(4) }) : change(index));
  }
  const rows = await allBookings(t);
  expect(rows.map((row) => ({ payment: bookingPaymentId(row), status: row.status }))).toEqual(
    expected
  );
  expect(rows.map(({ razorpayPaymentId }) => razorpayPaymentId)).toEqual(
    expected.map(({ payment }) => payment)
  );
  expect(await runBackfill(t, 4)).toMatchObject({ left: 0, status: "verified" });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("PAYMENT_MUTATION_SECRET", PAYMENT_SECRET);
  vi.stubEnv("MIGRATION_SECRET", MIGRATION_SECRET);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("writes and reads", () => {
  test("a new booking and its payment are written under both names", async () => {
    const t = harness();
    const tripId = await seedTrip(t);
    const owner = t.withIdentity({ subject: "owner", tokenIdentifier: "owner" });
    await owner.mutation(api.bookings.createPendingBooking, {
      amount: DUE,
      currency: "INR",
      orderId: "cit_bk_0123456789abcdef",
      serverSecret: PAYMENT_SECRET,
      travelers: 2,
      tripIdentifier: tripId,
    });
    expect(await allBookings(t)).toMatchObject([
      {
        providerOrderId: "cit_bk_0123456789abcdef",
        providerPaymentId: "",
        razorpayOrderId: "cit_bk_0123456789abcdef",
        razorpayPaymentId: "",
      },
    ]);
    await pay(t, "cit_bk_0123456789abcdef", "pay_new");
    expect(await allBookings(t)).toMatchObject([
      { providerPaymentId: "pay_new", razorpayPaymentId: "pay_new", status: "confirmed" },
    ]);
  });

  test.each<[string, Partial<Doc<"bookings">>]>([
    ["old names only", {}],
    ["both names", { providerOrderId: "order_a", providerPaymentId: "" }],
  ])("%s: paid by order, refunded by payment", async (_label, fields) => {
    const t = harness();
    await seedTrip(t);
    await seedBooking(t, "a", fields);
    expect(await pay(t, "order_a", "pay_a")).toMatchObject({ status: "confirmed", success: true });
    expect(await refund(t, "pay_a")).toMatchObject({ status: "refunded" });
    const [booking] = await allBookings(t);
    expect(booking && [bookingOrderId(booking), bookingPaymentId(booking)]).toEqual([
      "order_a",
      "pay_a",
    ]);
    expect(booking?.razorpayPaymentId).toBe("pay_a");
  });

  test("no booking for one provider order is ever made twice, whichever name it is under", async () => {
    const t = harness();
    const tripId = await seedTrip(t);
    await seedBooking(t, "a");
    const owner = t.withIdentity({ subject: "owner", tokenIdentifier: "owner" });
    await expect(
      owner.mutation(api.bookings.createPendingBooking, {
        amount: DUE,
        currency: "INR",
        orderId: "order_a",
        serverSecret: PAYMENT_SECRET,
        travelers: 2,
        tripIdentifier: tripId,
      })
    ).rejects.toThrow("Payment order already has a booking");
  });
});

describe("the backfill", () => {
  test("the dry run counts and writes nothing", async () => {
    const t = harness();
    await seedTrip(t);
    for (const key of ["a", "b", "c"]) {
      await seedBooking(t, key);
    }
    await seedBooking(t, "d", { providerOrderId: "order_d", providerPaymentId: "" });
    const before = await allBookings(t);
    let cursor: string | null = null;
    let wouldChange = 0;
    do {
      const page: { cursor: string | null; wouldChange: number } = await t.query(
        internal.bookingProviderIdBackfill.preview,
        { cursor, limit: 3, secret: MIGRATION_SECRET }
      );
      wouldChange += page.wouldChange;
      ({ cursor } = page);
    } while (cursor);
    expect(wouldChange).toBe(3);
    expect(await allBookings(t)).toEqual(before);
    expect(await t.run((ctx) => ctx.db.query("dataMigrationRegistry").collect())).toEqual([]);
  });

  test("stops and goes on, page by page, and touches nothing but the two columns", async () => {
    const t = harness();
    await seedTrip(t);
    for (let index = 0; index < 7; index += 1) {
      await seedBooking(t, String(index), {
        razorpayPaymentId: index % 2 === 0 ? `pay_${index}` : "",
        razorpaySignature: "synthetic-signature",
      });
    }
    const before = await allBookings(t);
    vi.setSystemTime(NOW + 60_000);
    expect(await step(t, { limit: 3 })).toMatchObject({ changed: 3, stage: "copy" });
    // A payment lands on a row the backfill has done, and on one it has not.
    await pay(t, "order_1", "pay_1");
    await pay(t, "order_5", "pay_5");
    expect(await runBackfill(t, 3)).toMatchObject({ left: 0, status: "verified" });
    const after = await allBookings(t);
    for (const [index, row] of after.entries()) {
      expect(row.providerOrderId).toBe(row.razorpayOrderId);
      expect(row.providerPaymentId).toBe(row.razorpayPaymentId);
      if (![1, 5].includes(index)) {
        const { providerOrderId: _order, providerPaymentId: _payment, ...rest } = row;
        expect(rest).toEqual(before[index]);
      }
    }
    expect(await step(t)).toMatchObject({ looked: 0, status: "verified" });
  });

  test("after an older version has written only the old names, a restart puts it right", async () => {
    const t = harness();
    await seedTrip(t);
    const id = await seedBooking(t, "a");
    await runBackfill(t, 100);
    // What the version before this change does with a payment.
    await t.run((ctx) =>
      ctx.db.patch("bookings", id, { razorpayPaymentId: "pay_old", status: "confirmed" })
    );
    await seedBooking(t, "b");
    expect(await runBackfill(t, 100, true)).toMatchObject({ left: 0, status: "verified" });
    expect((await allBookings(t)).map(bookingPaymentId)).toEqual(["pay_old", ""]);
  });

  test("a row that appears behind the copy is counted as left, and the next run takes it", async () => {
    const t = harness();
    await seedTrip(t);
    const first = await seedBooking(t, "a");
    expect(await step(t)).toMatchObject({ changed: 1, stage: "count", status: "running" });
    await t.run((ctx) => ctx.db.patch("bookings", first, { razorpayPaymentId: "pay_old" }));
    expect(await step(t)).toMatchObject({ left: 1, status: "failed" });
    expect(await runBackfill(t, 100)).toMatchObject({ left: 0, status: "verified" });
  });

  test("needs the migration secret", async () => {
    const t = harness();
    const secret = "guessed";
    await expect(
      t.mutation(internal.bookingProviderIdBackfill.backfill, { secret })
    ).rejects.toThrow();
    await expect(
      t.query(internal.bookingProviderIdBackfill.preview, { cursor: null, secret })
    ).rejects.toThrow();
  });

  test("random payments, refunds and pages in any order leave every booking findable and right", async () => {
    const pick = dice(7920);
    for (let run = 0; run < 25; run += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: one run after the other.
      await randomBookings(pick);
    }
  }, 60_000);
});
