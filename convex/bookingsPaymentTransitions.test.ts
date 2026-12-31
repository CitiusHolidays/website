import { describe, expect, test } from "bun:test";
import { fromAny } from "@total-typescript/shoehorn";
import {
  confirmBookingByOrderIdHandler,
  createPendingBooking,
  markPaymentFailedByOrderId,
  markPaymentFailedByOrderIdHandler,
} from "./bookings";
import type { RuntimeObject, RuntimeValue } from "./lib/runtimeValues";
import type { TestIndexQuery } from "./testSupport/runtimeContracts";

interface Row {
  _id: string;
  [key: string]: RuntimeValue;
}
type Tables = Record<string, Row[]>;

function makeBookingsCtx(initialTables: Tables) {
  const tables = Object.fromEntries(
    Object.entries(initialTables).map(([table, rows]) => [table, [...rows]])
  );

  const ctx = {
    db: {
      get: (tableOrId: string, maybeId?: string) => {
        const id = maybeId ?? tableOrId;
        for (const rows of Object.values(tables)) {
          const row = rows.find((entry) => entry._id === id);
          if (row) {
            return Promise.resolve(row);
          }
        }
        return Promise.resolve(null);
      },
      insert: (tableName: string, value: RuntimeObject) => {
        const rows = tables[tableName] ?? [];
        tables[tableName] = rows;
        const id = `${tableName}_${rows.length + 1}`;
        rows.push({ _id: id, ...value });
        return Promise.resolve(id);
      },
      patch: (_table: string, id: string, patch: RuntimeObject) => {
        for (const [table, rows] of Object.entries(tables)) {
          const index = rows.findIndex((row) => row._id === id);
          if (index >= 0) {
            tables[table][index] = { ...rows[index], ...patch };
            return Promise.resolve();
          }
        }
        return Promise.resolve();
      },
      query(tableName: string) {
        let rows = tables[tableName] ?? [];
        return {
          collect: () => Promise.resolve(rows),
          first: () => Promise.resolve(rows[0] ?? null),
          take: (limit: number) => Promise.resolve(rows.slice(0, limit)),
          unique: () => Promise.resolve(rows[0] ?? null),
          withIndex(_indexName: string, callback: (q: TestIndexQuery) => TestIndexQuery) {
            const filters: Array<{ field: string; value: RuntimeValue }> = [];
            const q: TestIndexQuery = {
              eq(field: string, value: RuntimeValue) {
                filters.push({ field, value });
                return q;
              },
            };
            callback(q);
            rows = rows.filter((row) =>
              filters.every((filter) => row[filter.field] === filter.value)
            );
            return this;
          },
        };
      },
    },
    scheduler: { runAfter: () => Promise.resolve() },
  };

  return { ctx, tables };
}

const tripId = "trips_1";
const bookingId = "bookings_1";
const orderId = "order_test_1";

function paymentEventArgs(paymentId: string, event: string) {
  return {
    orderId,
    paymentId,
    providerEventId: `cashfree:${event}:${paymentId}`,
    reason: `${event} test event`,
  };
}

/** A capture of exactly what `baseBooking` owes, unless the test says otherwise. */
function captureArgs(
  paymentId: string,
  event: string,
  paid: { paidAmount: number; paidCurrency: string } = { paidAmount: 1000, paidCurrency: "INR" }
) {
  return { ...paymentEventArgs(paymentId, event), ...paid };
}

function baseBooking(overrides: RuntimeObject = {}) {
  return {
    _id: bookingId,
    createdAt: 1,
    currency: "INR",
    razorpayOrderId: orderId,
    razorpayPaymentId: "",
    status: "pending",
    totalAmount: 1000,
    travelers: 2,
    tripId,
    updatedAt: 1,
    userId: "user_1",
    ...overrides,
  };
}

/** A stored capture row, as an earlier delivery of the same webhook event left it. */
function storedCapture(paymentId: string, outcome: string) {
  return {
    _id: `bookingPaymentEvents_${paymentId}`,
    bookingId,
    createdAt: 1,
    outcome,
    paidAmount: 1000,
    paidCurrency: "INR",
    paymentId,
    providerEventId: `cashfree:payment_success:${paymentId}`,
    reason: "Cashfree PAYMENT_SUCCESS_WEBHOOK",
    transition: "confirmed",
  };
}

/** A stored refund row; its amount is what the provider said went back. */
function storedRefund(paymentId: string, refundId: string, refundAmount: number) {
  return {
    _id: `bookingPaymentEvents_${refundId}`,
    bookingId,
    createdAt: 2,
    outcome: "recorded",
    paymentId,
    providerEventId: `cashfree:refund:${refundId}`,
    reason: "Cashfree REFUND_STATUS_WEBHOOK",
    refundAmount,
    refundId,
    transition: "refunded",
  };
}

function baseTrip(overrides: RuntimeObject = {}) {
  return {
    _id: tripId,
    availableSeats: 8,
    createdAt: 1,
    endDate: "2026-07-10",
    isActive: true,
    name: "Test Trip",
    priceInr: 500,
    priceUsd: 10,
    slug: "test-trip",
    startDate: "2026-07-01",
    totalSeats: 10,
    updatedAt: 1,
    ...overrides,
  };
}

describe("MarkPaymentFailedByOrderId transitions", () => {
  test("Ignores failure for confirmed bookings", async () => {
    const { ctx, tables } = makeBookingsCtx({
      bookings: [baseBooking({ razorpayPaymentId: "pay_ok", status: "confirmed" })],
      trips: [baseTrip()],
    });

    const result = await markPaymentFailedByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      paymentEventArgs("pay_fail", "payment_failed")
    );

    expect(result).toEqual({
      id: bookingId,
      ignored: true,
      status: "confirmed",
    });
    expect(tables.bookings[0]?.status).toBe("confirmed");
  });

  test("Ignores failure for refunded bookings", async () => {
    const { ctx, tables } = makeBookingsCtx({
      bookings: [baseBooking({ razorpayPaymentId: "pay_refunded", status: "refunded" })],
      trips: [baseTrip()],
    });

    const result = await markPaymentFailedByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      paymentEventArgs("pay_fail", "payment_failed")
    );

    expect(result).toEqual({
      id: bookingId,
      ignored: true,
      status: "refunded",
    });
    expect(tables.bookings[0]?.status).toBe("refunded");
  });

  test("Marks pending bookings as failed", async () => {
    const { ctx, tables } = makeBookingsCtx({
      bookings: [baseBooking()],
      trips: [baseTrip()],
    });

    const result = await markPaymentFailedByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      paymentEventArgs("pay_fail", "payment_failed")
    );

    expect(result).toEqual({ id: bookingId, status: "failed" });
    expect(tables.bookings[0]?.status).toBe("failed");
    expect(tables.bookings[0]?.razorpayPaymentId).toBe("pay_fail");
  });

  test("Records one auditable provider event and replays it without changing booking state", async () => {
    const { ctx, tables } = makeBookingsCtx({
      bookingPaymentEvents: [],
      bookings: [baseBooking()],
      trips: [baseTrip()],
    });
    const args = {
      orderId,
      paymentId: "pay_fail",
      providerEventId: "cashfree:payment_failed:pay_fail",
      reason: "Cashfree PAYMENT_FAILED_WEBHOOK",
    };

    // SAFETY: This test controls the asserted value at the framework boundary below.
    const first = await markPaymentFailedByOrderIdHandler(fromAny<never, unknown>(ctx), args);
    const updatedAt = tables.bookings[0]?.updatedAt;
    // SAFETY: This test controls the asserted value at the framework boundary below.
    const replay = await markPaymentFailedByOrderIdHandler(fromAny<never, unknown>(ctx), args);

    expect(first).toMatchObject({ status: "failed" });
    expect(replay).toMatchObject({ duplicateEvent: true, status: "failed" });
    expect(tables.bookings[0]?.updatedAt).toBe(updatedAt);
    expect(tables.bookingPaymentEvents).toHaveLength(1);
    expect(tables.bookingPaymentEvents[0]).toMatchObject({
      providerEventId: args.providerEventId,
      reason: args.reason,
      transition: "failed",
    });
  });

  test("A new failure retry cannot rewrite an already failed booking", async () => {
    const { ctx, tables } = makeBookingsCtx({
      bookingPaymentEvents: [],
      bookings: [baseBooking({ status: "failed", updatedAt: 42 })],
      trips: [baseTrip()],
    });

    const result = await markPaymentFailedByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      paymentEventArgs("pay_retry", "payment_failed_retry")
    );

    expect(result).toMatchObject({ ignored: true, status: "failed" });
    expect(tables.bookings[0]?.updatedAt).toBe(42);
    expect(tables.bookingPaymentEvents).toHaveLength(1);
  });
});

describe("ConfirmBookingByOrderId transitions", () => {
  test("Returns alreadyConfirmed for duplicate capture", async () => {
    const { ctx } = makeBookingsCtx({
      bookings: [
        baseBooking({
          confirmedAt: 123,
          razorpayPaymentId: "pay_ok",
          status: "confirmed",
        }),
      ],
      trips: [baseTrip({ availableSeats: 6 })],
    });

    const result = await confirmBookingByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      captureArgs("pay_ok", "payment_success")
    );

    expect(result.success).toBe(true);
    expect(result.alreadyConfirmed).toBe(true);
  });

  test("Confirms a booking after a prior failure event", async () => {
    const { ctx, tables } = makeBookingsCtx({
      bookings: [baseBooking({ razorpayPaymentId: "pay_fail", status: "failed" })],
      trips: [baseTrip({ availableSeats: 8 })],
    });

    const result = await confirmBookingByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      captureArgs("pay_ok", "payment_success")
    );

    expect(result.success).toBe(true);
    expect(result.alreadyConfirmed).toBe(false);
    expect(tables.bookings[0]?.status).toBe("confirmed");
    expect(tables.trips[0]?.availableSeats).toBe(6);
  });

  test("Confirms a refunded booking that never had seats when a further payment arrives, and takes them", async () => {
    const { ctx, tables } = makeBookingsCtx({
      bookingPaymentEvents: [],
      bookings: [baseBooking({ razorpayPaymentId: "pay_refunded", status: "refunded" })],
      trips: [baseTrip({ availableSeats: 6 })],
    });

    // SAFETY: This test controls the asserted value at the framework boundary below.
    const result = await confirmBookingByOrderIdHandler(fromAny<never, unknown>(ctx), {
      orderId,
      paidAmount: 1000,
      paidCurrency: "INR",
      paymentId: "pay_retry",
      providerEventId: "cashfree:payment_success:pay_retry",
      reason: "late capture retry",
    });

    expect(result).toMatchObject({ alreadyConfirmed: false, status: "confirmed", success: true });
    expect(tables.bookings[0]).toMatchObject({
      razorpayPaymentId: "pay_retry",
      status: "confirmed",
    });
    expect(tables.trips[0]?.availableSeats).toBe(4);
  });

  test("Does not confirm a recoverable failed booking when inventory has expired", async () => {
    const { ctx, tables } = makeBookingsCtx({
      bookingPaymentEvents: [],
      bookings: [baseBooking({ razorpayPaymentId: "pay_fail", status: "failed" })],
      trips: [baseTrip({ availableSeats: 1 })],
    });

    const result = await confirmBookingByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      captureArgs("pay_late", "payment_success")
    );

    expect(result).toMatchObject({ paymentHold: "seats_unavailable", success: false });
    // Citius has the money and staff have the case, so the booking no longer reads failed.
    expect(tables.bookings[0]?.status).toBe("pending");
    expect(tables.trips[0]?.availableSeats).toBe(1);
    expect(tables.bookingPaymentEvents).toHaveLength(1);
  });

  test("Serialized concurrent capture retries debit inventory once", async () => {
    const { ctx, tables } = makeBookingsCtx({
      bookingPaymentEvents: [],
      bookings: [baseBooking()],
      trips: [baseTrip({ availableSeats: 8 })],
    });
    const args = captureArgs("pay_race", "payment_success");
    let transactionLane = Promise.resolve<unknown>(undefined);
    const runAsConvexTransaction = () => {
      // SAFETY: This test controls the asserted value at the framework boundary below.
      const result = transactionLane.then(() =>
        confirmBookingByOrderIdHandler(fromAny<never, unknown>(ctx), args)
      );
      transactionLane = result;
      return result;
    };

    const results = await Promise.all([runAsConvexTransaction(), runAsConvexTransaction()]);

    expect(results.filter((result) => result.alreadyConfirmed === false)).toHaveLength(1);
    expect(results.filter((result) => result.duplicateEvent === true)).toHaveLength(1);
    expect(tables.trips[0]?.availableSeats).toBe(6);
    expect(tables.bookingPaymentEvents).toHaveLength(1);
  });

  test("Replaying a promoted second payment reports the confirmed booking, not a hold", async () => {
    const { ctx, tables } = makeBookingsCtx({
      bookingPaymentEvents: [storedCapture("pay_b", "second_payment")],
      bookings: [
        baseBooking({
          confirmedAt: 123,
          razorpayPaymentId: "pay_b",
          status: "confirmed",
          updatedAt: 9,
        }),
      ],
      trips: [baseTrip()],
    });

    const result = await confirmBookingByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      captureArgs("pay_b", "payment_success")
    );

    expect(result).toMatchObject({
      alreadyConfirmed: true,
      duplicateEvent: true,
      paymentMismatch: false,
      status: "confirmed",
      success: true,
    });
    expect(result).not.toHaveProperty("paymentHold", expect.anything());
    expect(tables.bookings[0]?.updatedAt).toBe(9);
    expect(tables.bookingPaymentEvents).toHaveLength(1);
  });

  test("Replaying a promoted payment after its own refund reports refunded, not held", async () => {
    const { ctx, tables } = makeBookingsCtx({
      bookingPaymentEvents: [storedCapture("pay_b", "second_payment")],
      bookings: [
        baseBooking({
          confirmedAt: 123,
          razorpayPaymentId: "pay_b",
          refundAmount: 1000,
          refundReference: "rfnd_1",
          status: "refunded",
          updatedAt: 9,
        }),
      ],
      trips: [baseTrip()],
    });

    const result = await confirmBookingByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      captureArgs("pay_b", "payment_success")
    );

    expect(result).toMatchObject({
      duplicateEvent: true,
      paymentMismatch: false,
      paymentRefunded: true,
      status: "refunded",
      success: false,
    });
    expect(result).not.toHaveProperty("paymentHold", expect.anything());
    expect(tables.bookings[0]?.updatedAt).toBe(9);
    expect(tables.bookingPaymentEvents).toHaveLength(1);
  });

  test("Replaying a held payment that has taken over the booking reports confirmed", async () => {
    const { ctx, tables } = makeBookingsCtx({
      bookingPaymentEvents: [storedCapture("pay_a", "seats_unavailable")],
      bookings: [
        baseBooking({
          confirmedAt: 123,
          razorpayPaymentId: "pay_a",
          status: "confirmed",
          updatedAt: 9,
        }),
      ],
      trips: [baseTrip()],
    });

    const result = await confirmBookingByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      captureArgs("pay_a", "payment_success")
    );

    expect(result).toMatchObject({
      alreadyConfirmed: true,
      duplicateEvent: true,
      paymentMismatch: false,
      status: "confirmed",
      success: true,
    });
    expect(result).not.toHaveProperty("paymentHold", expect.anything());
    expect(tables.bookings[0]?.updatedAt).toBe(9);
    expect(tables.bookingPaymentEvents).toHaveLength(1);
  });

  test("Replaying a second payment that is still held keeps reporting the hold", async () => {
    const { ctx } = makeBookingsCtx({
      bookingPaymentEvents: [storedCapture("pay_b", "second_payment")],
      bookings: [
        baseBooking({ confirmedAt: 123, razorpayPaymentId: "pay_a", status: "confirmed" }),
      ],
      trips: [baseTrip()],
    });

    const result = await confirmBookingByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      captureArgs("pay_b", "payment_success")
    );

    expect(result).toMatchObject({
      alreadyConfirmed: true,
      duplicateEvent: true,
      paymentHold: "second_payment",
      status: "confirmed",
      success: true,
    });
  });

  test("Replaying a fully refunded held payment now behind another payment reports refunded, not held", async () => {
    const { ctx, tables } = makeBookingsCtx({
      bookingPaymentEvents: [
        storedCapture("pay_b", "second_payment"),
        storedRefund("pay_b", "rfnd_1", 400),
        storedRefund("pay_b", "rfnd_2", 600),
      ],
      bookings: [
        baseBooking({
          confirmedAt: 123,
          paymentCases: [],
          razorpayPaymentId: "pay_c",
          status: "confirmed",
          updatedAt: 9,
        }),
      ],
      trips: [baseTrip()],
    });

    const result = await confirmBookingByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      captureArgs("pay_b", "payment_success")
    );

    expect(result).toMatchObject({
      alreadyConfirmed: true,
      duplicateEvent: true,
      paymentMismatch: false,
      paymentRefunded: true,
      status: "confirmed",
      success: true,
    });
    expect(result).not.toHaveProperty("paymentHold", expect.anything());
    expect(tables.bookings[0]).toMatchObject({ razorpayPaymentId: "pay_c", updatedAt: 9 });
    expect(tables.bookingPaymentEvents).toHaveLength(3);
  });

  test("Replaying a fully refunded second payment that never took over reports refunded, not held", async () => {
    const { ctx } = makeBookingsCtx({
      bookingPaymentEvents: [
        storedCapture("pay_b", "second_payment"),
        storedRefund("pay_b", "rfnd_1", 1000),
      ],
      bookings: [
        baseBooking({ confirmedAt: 123, razorpayPaymentId: "pay_a", status: "confirmed" }),
      ],
      trips: [baseTrip()],
    });

    const result = await confirmBookingByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      captureArgs("pay_b", "payment_success")
    );

    expect(result).toMatchObject({
      duplicateEvent: true,
      paymentMismatch: false,
      paymentRefunded: true,
      status: "confirmed",
      success: true,
    });
    expect(result).not.toHaveProperty("paymentHold", expect.anything());
  });

  test("Replaying a held payment refunded one minor unit short of its paid amount keeps the hold", async () => {
    const { ctx } = makeBookingsCtx({
      bookingPaymentEvents: [
        storedCapture("pay_b", "second_payment"),
        storedRefund("pay_b", "rfnd_1", 999),
      ],
      bookings: [
        baseBooking({ confirmedAt: 123, razorpayPaymentId: "pay_a", status: "confirmed" }),
      ],
      trips: [baseTrip()],
    });

    const result = await confirmBookingByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      captureArgs("pay_b", "payment_success")
    );

    expect(result).toMatchObject({
      duplicateEvent: true,
      paymentHold: "second_payment",
      paymentMismatch: false,
      paymentRefunded: false,
      status: "confirmed",
      success: true,
    });
  });

  test("Replaying a fully refunded hold of another reason reports refunded too", async () => {
    const { ctx } = makeBookingsCtx({
      bookingPaymentEvents: [
        storedCapture("pay_b", "seats_unavailable"),
        storedRefund("pay_b", "rfnd_1", 1000),
      ],
      bookings: [
        baseBooking({ confirmedAt: 123, razorpayPaymentId: "pay_a", status: "confirmed" }),
      ],
      trips: [baseTrip()],
    });

    const result = await confirmBookingByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      captureArgs("pay_b", "payment_success")
    );

    expect(result).toMatchObject({
      duplicateEvent: true,
      paymentMismatch: false,
      paymentRefunded: true,
      status: "confirmed",
      success: true,
    });
    expect(result).not.toHaveProperty("paymentHold", expect.anything());
  });

  test("Replaying a held payment refunded in full on a pending booking reports refunded, not held", async () => {
    const { ctx } = makeBookingsCtx({
      bookingPaymentEvents: [
        storedCapture("pay_b", "seats_unavailable"),
        storedRefund("pay_b", "rfnd_1", 1000),
      ],
      bookings: [baseBooking({ razorpayPaymentId: "pay_c", status: "pending", updatedAt: 9 })],
      trips: [baseTrip()],
    });

    const result = await confirmBookingByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      captureArgs("pay_b", "payment_success")
    );

    expect(result).toMatchObject({
      duplicateEvent: true,
      paymentMismatch: false,
      paymentRefunded: true,
      status: "pending",
      success: false,
    });
    expect(result).not.toHaveProperty("paymentHold", expect.anything());
  });

  test("Replaying a mismatched payment still reports the mismatch after another payment confirms", async () => {
    const { ctx } = makeBookingsCtx({
      bookingPaymentEvents: [storedCapture("pay_m", "amount_mismatch")],
      bookings: [
        baseBooking({ confirmedAt: 123, razorpayPaymentId: "pay_a", status: "confirmed" }),
      ],
      trips: [baseTrip()],
    });

    const result = await confirmBookingByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      captureArgs("pay_m", "payment_success")
    );

    expect(result).toMatchObject({
      duplicateEvent: true,
      paymentMismatch: true,
      status: "confirmed",
      success: true,
    });
    expect(result).not.toHaveProperty("paymentHold", expect.anything());
  });
});

type ConfirmArgs = Parameters<typeof confirmBookingByOrderIdHandler>[1];
type ConfirmResult = Awaited<ReturnType<typeof confirmBookingByOrderIdHandler>>;

/** Deliver provider callbacks one after another, as Convex serializes the mutations. */
function confirmInOrder(ctx: ReturnType<typeof makeBookingsCtx>["ctx"], callbacks: ConfirmArgs[]) {
  return callbacks.reduce<Promise<ConfirmResult[]>>(
    (previous, args) =>
      previous.then(async (results) => [
        ...results,
        // SAFETY: This test controls the asserted value at the framework boundary below.
        await confirmBookingByOrderIdHandler(fromAny<never, unknown>(ctx), args),
      ]),
    Promise.resolve([])
  );
}

describe("Paid amount and currency check", () => {
  const checkoutEvent = (paymentId: string) => ({
    orderId,
    paymentId,
    providerEventId: `checkout:payment.confirmed:${orderId}:${paymentId}`,
    reason: "Checkout signature verified",
  });

  test("An underpayment does not confirm, debit seats or schedule the invoice and email", async () => {
    const { ctx, tables } = makeBookingsCtx({
      bookingPaymentEvents: [],
      bookings: [baseBooking()],
      trips: [baseTrip({ availableSeats: 8 })],
    });
    let scheduled = 0;
    ctx.scheduler.runAfter = () => {
      scheduled += 1;
      return Promise.resolve();
    };

    const result = await confirmBookingByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      captureArgs("pay_short", "payment_success", { paidAmount: 999, paidCurrency: "INR" })
    );

    expect(result).toMatchObject({ paymentMismatch: true, status: "pending", success: false });
    expect(tables.bookings[0]).toMatchObject({
      paymentCases: [
        {
          expectedAmount: 1000,
          expectedCurrency: "INR",
          paidAmount: 999,
          paidCurrency: "INR",
          paymentId: "pay_short",
          providerEventId: "cashfree:payment_success:pay_short",
          reason: "amount_mismatch",
          refundedAmount: 0,
        },
      ],
      status: "pending",
    });
    expect(tables.bookings[0]?.confirmedAt).toBeUndefined();
    expect(tables.trips[0]?.availableSeats).toBe(8);
    expect(scheduled).toBe(0);
    expect(tables.bookingPaymentEvents).toEqual([
      expect.objectContaining({
        outcome: "amount_mismatch",
        paidAmount: 999,
        paidCurrency: "INR",
        statusAfter: "pending",
        transition: "confirmed",
      }),
    ]);
  });

  test("The right amount in the wrong currency does not confirm", async () => {
    const { ctx, tables } = makeBookingsCtx({
      bookingPaymentEvents: [],
      bookings: [baseBooking()],
      trips: [baseTrip({ availableSeats: 8 })],
    });

    const result = await confirmBookingByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      captureArgs("pay_usd", "payment_success", { paidAmount: 1000, paidCurrency: "USD" })
    );

    expect(result).toMatchObject({ paymentMismatch: true, success: false });
    expect(tables.bookings[0]?.status).toBe("pending");
    expect(tables.bookings[0]?.paymentCases).toMatchObject([{ paidCurrency: "USD" }]);
    expect(tables.trips[0]?.availableSeats).toBe(8);
  });

  test("An overpayment is held for staff too rather than silently accepted", async () => {
    const { ctx, tables } = makeBookingsCtx({
      bookingPaymentEvents: [],
      bookings: [baseBooking({ razorpayPaymentId: "pay_fail", status: "failed" })],
      trips: [baseTrip({ availableSeats: 8 })],
    });

    const result = await confirmBookingByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      captureArgs("pay_over", "payment_success", { paidAmount: 1001, paidCurrency: "INR" })
    );

    expect(result).toMatchObject({ paymentMismatch: true, status: "failed", success: false });
    expect(tables.bookings[0]?.status).toBe("failed");
    expect(tables.trips[0]?.availableSeats).toBe(8);
  });

  for (const order of ["checkout then webhook", "webhook then checkout"] as const) {
    test(`A matching payment confirmed by ${order} debits seats once`, async () => {
      const { ctx, tables } = makeBookingsCtx({
        bookingPaymentEvents: [],
        bookings: [baseBooking()],
        trips: [baseTrip({ availableSeats: 8 })],
      });
      let scheduled = 0;
      ctx.scheduler.runAfter = () => {
        scheduled += 1;
        return Promise.resolve();
      };
      const paid = { paidAmount: 1000, paidCurrency: "INR" };
      const checkout = { ...checkoutEvent("pay_ok"), ...paid, signature: "sig" };
      const webhook = captureArgs("pay_ok", "payment_success");
      const sequence =
        order === "checkout then webhook" ? [checkout, webhook] : [webhook, checkout];

      const results = await confirmInOrder(ctx, [...sequence, ...sequence]);

      expect(results.map((result) => result.success)).toEqual([true, true, true, true]);
      expect(results.filter((result) => result.alreadyConfirmed === false)).toHaveLength(1);
      expect(tables.bookings[0]?.status).toBe("confirmed");
      expect(tables.bookings[0]?.paymentCases).toBeUndefined();
      expect(tables.trips[0]?.availableSeats).toBe(6);
      // The customer's invoice and email, and the places of the trip in their passport.
      expect(scheduled).toBe(2);
      expect(tables.bookingPaymentEvents).toHaveLength(2);
    });

    test(`A short payment reported by ${order} never confirms`, async () => {
      const { ctx, tables } = makeBookingsCtx({
        bookingPaymentEvents: [],
        bookings: [baseBooking()],
        trips: [baseTrip({ availableSeats: 8 })],
      });
      const paid = { paidAmount: 500, paidCurrency: "INR" };
      const checkout = { ...checkoutEvent("pay_short"), ...paid };
      const webhook = captureArgs("pay_short", "payment_success", paid);
      const sequence =
        order === "checkout then webhook" ? [checkout, webhook] : [webhook, checkout];

      const results = await confirmInOrder(ctx, [...sequence, ...sequence]);

      expect(results.map((result) => result.success)).toEqual([false, false, false, false]);
      expect(tables.bookings[0]?.status).toBe("pending");
      expect(tables.trips[0]?.availableSeats).toBe(8);
      // One mismatch row per distinct provider event; the replays add nothing.
      expect(tables.bookingPaymentEvents.map((event) => event.outcome)).toEqual([
        "amount_mismatch",
        "amount_mismatch",
      ]);
    });
  }
});

describe("Captured-then-failed ordering", () => {
  test("Does not downgrade a confirmed booking on a late failure webhook", async () => {
    const { ctx, tables } = makeBookingsCtx({
      bookings: [baseBooking()],
      trips: [baseTrip({ availableSeats: 8 })],
    });

    await confirmBookingByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      captureArgs("pay_ok", "payment_success")
    );
    expect(tables.bookings[0]?.status).toBe("confirmed");
    expect(tables.trips[0]?.availableSeats).toBe(6);

    const failureResult = await markPaymentFailedByOrderIdHandler(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<never, unknown>(ctx),
      paymentEventArgs("pay_fail_alt", "payment_failed")
    );

    expect(failureResult).toEqual({
      id: bookingId,
      ignored: true,
      status: "confirmed",
    });
    expect(tables.bookings[0]?.status).toBe("confirmed");
    expect(tables.trips[0]?.availableSeats).toBe(6);
  });
});

describe("Booking transition capability", () => {
  test("createPendingBooking refuses a caller without the payment mutation secret", async () => {
    const previous = process.env.PAYMENT_MUTATION_SECRET;
    process.env.PAYMENT_MUTATION_SECRET = "expected-secret";
    let identityReads = 0;
    try {
      await expect(
        // SAFETY: This test controls the asserted value at the framework boundary below.
        fromAny<any, unknown>(createPendingBooking)._handler(
          {
            auth: {
              getUserIdentity: () => {
                identityReads += 1;
                return Promise.resolve({ subject: "user_1" });
              },
            },
          },
          {
            amount: 1000,
            currency: "INR",
            orderId: "order_chosen_by_browser",
            serverSecret: "",
            travelers: 2,
            tripIdentifier: tripId,
          }
        )
      ).rejects.toThrow("Invalid payment mutation secret");
      expect(identityReads).toBe(0);
    } finally {
      if (previous === undefined) {
        delete process.env.PAYMENT_MUTATION_SECRET;
      } else {
        process.env.PAYMENT_MUTATION_SECRET = previous;
      }
    }
  });

  test("The remaining payment failure mutation rejects an unauthenticated secret", async () => {
    const previous = process.env.PAYMENT_MUTATION_SECRET;
    process.env.PAYMENT_MUTATION_SECRET = "expected-secret";
    try {
      await expect(
        // SAFETY: This test controls the asserted value at the framework boundary below.
        fromAny<any, unknown>(markPaymentFailedByOrderId)._handler(
          {},
          {
            orderId,
            paymentId: "pay_opaque",
            providerEventId: "opaque-reuse",
            reason: "anonymous opaque id attempt",
            serverSecret: "wrong-secret",
          }
        )
      ).rejects.toThrow("Invalid payment mutation secret");
    } finally {
      if (previous === undefined) {
        delete process.env.PAYMENT_MUTATION_SECRET;
      } else {
        process.env.PAYMENT_MUTATION_SECRET = previous;
      }
    }
  });
});
