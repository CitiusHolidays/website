import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type CashfreeWebhookDeps, processCashfreeWebhook } from "../src/lib/cashfree/webhook";
import type { JsonObject } from "../src/lib/jsonValue";
import { api } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";

/**
 * Money rules: a booking confirms only for its exact amount; one refund counts once however many
 * events name it; a booking stands while any full payment has not gone back in full, and is refunded
 * once all have; and money taken always ends as a booking or as a case staff can find. Cashfree delivers events more than once and out of order, so each test
 * is one order of events: their text goes through the webhook's own reading and routing into the
 * real payment mutations. No provider is called; every payment is made up.
 */

const SECRET = "payment-secret-for-tests";
const ORDER = "cit_bk_0123456789abcdef";
const DUE = 12_500_000;
const TRAVELERS = 2;

/** Outcomes that leave money with Citius and no booking for it: staff must settle these. */
const CASES = new Set([
  "amount_mismatch",
  "booking_refunded",
  "partly_refunded",
  "seats_unavailable",
  "second_payment",
  "trip_missing",
]);

/** Hold outcomes leave money with staff; a full refund closes them too. */
const HOLDS = new Set([...CASES].filter((reason) => reason !== "amount_mismatch"));

/** What Cashfree sends: `{ type, data }`, before it becomes text. */
interface ProviderEvent {
  data: JsonObject;
  type: string;
}

function harness() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  rateLimiterTest.register(t, "rateLimiter");
  return t;
}
type Harness = ReturnType<typeof harness>;

async function seed(t: Harness, seats: number) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const tripId = await ctx.db.insert("trips", {
      availableSeats: seats,
      createdAt: now,
      endDate: "2027-01-18",
      isActive: true,
      name: "Fixture Yatra",
      priceInr: DUE / TRAVELERS,
      priceUsd: 75_000,
      slug: "fixture-yatra",
      startDate: "2027-01-10",
      totalSeats: 10,
      updatedAt: now,
    });
    await ctx.db.insert("userProfiles", {
      authUserId: "fixture-owner",
      createdAt: now,
      email: "aria.sen@example.invalid",
      name: "Aria Sen",
      updatedAt: now,
    });
    const bookingId = await ctx.db.insert("bookings", {
      createdAt: now,
      currency: "INR",
      razorpayOrderId: ORDER,
      razorpayPaymentId: "",
      status: "pending",
      totalAmount: DUE,
      travelers: TRAVELERS,
      tripId,
      updatedAt: now,
      userId: "fixture-owner",
    });
    return { bookingId, tripId };
  });
}

async function setSeats(t: Harness, seats: number) {
  await t.run(async (ctx) => {
    const trip = await ctx.db.query("trips").first();
    if (trip) {
      await ctx.db.patch("trips", trip._id, { availableSeats: seats });
    }
  });
}

async function patchBooking(t: Harness, patch: Partial<Doc<"bookings">>) {
  await t.run(async (ctx) => {
    const booking = await ctx.db.query("bookings").first();
    if (booking) {
      await ctx.db.patch("bookings", booking._id, patch);
    }
  });
}

interface BookingAnswer {
  alreadyConfirmed?: boolean;
  duplicateEvent?: boolean;
  ignored?: boolean;
  message?: string;
  paymentHold?: string;
  paymentMismatch?: boolean;
  paymentRefunded?: boolean;
  status?: string;
  success?: boolean;
}

/** One webhook delivery, its action, and what the booking mutation answered. A throw is a 500. */
async function deliverWebhook(t: Harness, event: ProviderEvent) {
  const answers: BookingAnswer[] = [];
  const keep = async (mutation: Promise<BookingAnswer>) => {
    const answer = await mutation;
    answers.push(answer);
    return answer;
  };
  const deps: CashfreeWebhookDeps = {
    confirmBookingByOrderId: (args) => keep(t.mutation(api.bookings.confirmBookingByOrderId, args)),
    getServerSecret: () => SECRET,
    markPaymentFailedByOrderId: (args) =>
      keep(t.mutation(api.bookings.markPaymentFailedByOrderId, args)),
    markRefundedByPaymentId: (args) => keep(t.mutation(api.bookings.markRefundedByPaymentId, args)),
    recordLinkEvent: (args) => t.mutation(api.crm.paymentLinkEvents.recordCashfreeLinkEvent, args),
  };
  const { action } = await processCashfreeWebhook(JSON.stringify(event), deps);
  await runScheduledFollowUps(t);
  return { action, answer: answers[0] };
}

/** One webhook delivery, and what the booking mutation answered. */
async function deliver(t: Harness, event: ProviderEvent) {
  return (await deliverWebhook(t, event)).answer;
}

async function runScheduledFollowUps(t: Harness) {
  vi.advanceTimersByTime(1);
  await t.finishInProgressScheduledFunctions();
}

function paymentEvent(
  paymentId: string | number,
  status: string,
  amount: number,
  currency: string
) {
  return {
    data: {
      order: { order_amount: amount / 100, order_currency: currency, order_id: ORDER },
      // The customer can be charged a fee on top. The booking is owed the order amount.
      payment: {
        cf_payment_id: paymentId,
        payment_amount: amount / 100 + 25,
        payment_currency: currency,
        payment_status: status,
      },
    },
    type: `PAYMENT_${status}_WEBHOOK`,
  };
}

function success(paymentId: string | number, amount = DUE, currency = "INR"): ProviderEvent {
  return paymentEvent(paymentId, "SUCCESS", amount, currency);
}

function failure(paymentId: string | number): ProviderEvent {
  return paymentEvent(paymentId, "FAILED", DUE, "INR");
}

interface RefundOptions {
  /** Which of the two event types reports it. */
  automatic?: boolean;
  /** A refund that reaches us without its order. */
  orderless?: boolean;
  status?: string;
}

function refund(
  paymentId: string | number,
  refundId: string | number,
  amount = DUE,
  { automatic = false, orderless = false, status = "SUCCESS" }: RefundOptions = {}
): ProviderEvent {
  const entity = {
    cf_payment_id: paymentId,
    cf_refund_id: refundId,
    order_id: orderless ? undefined : ORDER,
    refund_amount: amount / 100,
    refund_currency: "INR",
    refund_status: status,
  };
  return automatic
    ? { data: { auto_refund: entity }, type: "AUTO_REFUND_STATUS_WEBHOOK" }
    : { data: { refund: entity }, type: "REFUND_STATUS_WEBHOOK" };
}

/** The customer's browser returning from checkout, for the same payment the webhook reports. */
async function checkout(t: Harness, paymentId: string, paidAmount = DUE, paidCurrency = "INR") {
  const result = await t.mutation(api.bookings.confirmBookingByOrderId, {
    orderId: ORDER,
    paidAmount,
    paidCurrency,
    paymentId,
    providerEventId: `checkout:payment.confirmed:${ORDER}:${paymentId}`,
    reason: "Checkout payment verified with Cashfree",
    serverSecret: SECRET,
  });
  await runScheduledFollowUps(t);
  return result;
}

async function stateOf(t: Harness) {
  return await t.run(async (ctx) => {
    const emails = await ctx.db.query("notificationEmailOutbox").collect();
    const [last] = emails.slice(-1);
    const emailsOf = (kind: string) =>
      emails.filter((job) => job.eventId.startsWith(`${kind}/`)).length;
    return {
      booking: await ctx.db.query("bookings").first(),
      confirmationEmails: emailsOf("booking_confirmation"),
      events: await ctx.db.query("bookingPaymentEvents").collect(),
      invoices: (await ctx.db.query("bookingInvoices").collect()).length,
      lastEmail: last?.eventId.split("/")[0],
      refundEmails: emailsOf("booking_refund"),
      seats: (await ctx.db.query("trips").first())?.availableSeats,
    };
  });
}

function casesFor(state: State, paymentId: string) {
  return state.events.flatMap((event) =>
    event.paymentId === paymentId && CASES.has(event.outcome) ? [event.outcome] : []
  );
}

type State = Awaited<ReturnType<typeof stateOf>>;

/** What the booking itself shows staff, as "payment reason refunded/paid". */
function shownCases(state: State) {
  return (state.booking?.paymentCases ?? []).map(
    (entry) =>
      `${entry.paymentId} ${entry.reason} ${entry.refundedAmount}/${entry.paidAmount ?? "?"}`
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-07T04:00:00Z"));
  vi.stubEnv("PAYMENT_MUTATION_SECRET", SECRET);
  vi.stubEnv("SITE_URL", "https://fixture.example");
  // The webhook logs each case for staff, which here is every other event.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", () => {
    throw new Error("Test forbids external requests");
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("a payment refunded before its capture is accepted", () => {
  test("sold out, refunded by staff, seat freed, capture retried: refunded, never confirmed", async () => {
    const t = harness();
    await seed(t, 1);
    await deliver(t, success("pay_a"));
    await deliver(t, refund("pay_a", "rfnd_1"));
    await setSeats(t, 5);
    await deliver(t, success("pay_a"));

    const state = await stateOf(t);
    expect(state.booking).toMatchObject({ refundAmount: DUE, status: "refunded" });
    expect(state.refundEmails).toBe(1);
    expect(state.seats).toBe(5);
    expect(state.invoices + state.confirmationEmails).toBe(0);
    expect(shownCases(state)).toEqual([`pay_a seats_unavailable ${DUE}/${DUE}`]);
  });

  test("full refund delivered before the capture: refunded, exactly as the other way round", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, refund("pay_a", "rfnd_1"));
    const refunded = { paymentRefunded: true, success: false };
    expect(await deliver(t, success("pay_a"))).toMatchObject(refunded);
    expect(await checkout(t, "pay_a")).toMatchObject(refunded);
    expect(await checkout(t, "pay_a")).toMatchObject({ ...refunded, duplicateEvent: true });

    const state = await stateOf(t);
    expect(state.booking).toMatchObject({ refundAmount: DUE, status: "refunded" });
    expect([state.confirmationEmails, state.refundEmails]).toEqual([0, 1]);
    expect(state.seats).toBe(5);
    // Nothing is owed either way, so this is history, not a case.
    expect(casesFor(state, "pay_a")).toEqual([]);
    expect(state.events.map((event) => event.outcome)).toContain("refunded_before_capture");
  });

  test("a refund that does not name its order still finds the held payment", async () => {
    const t = harness();
    await seed(t, 0);
    await deliver(t, success("pay_a"));
    await deliver(t, refund("pay_a", "rfnd_1", DUE, { orderless: true }));
    expect(shownCases(await stateOf(t))).toEqual([`pay_a seats_unavailable ${DUE}/${DUE}`]);
  });

  test("a refund that finds no booking at all still stops a later capture", async () => {
    const t = harness();
    await seed(t, 5);
    const unplaced = refund("pay_a", "rfnd_1", DUE, { orderless: true });
    const unknown = { message: "Booking not found for this payment event", success: false };
    expect(await deliver(t, unplaced)).toEqual(unknown);
    // The same answer again, so that a retry still passes the refund on to the payment links.
    expect(await deliver(t, unplaced)).toEqual({ ...unknown, duplicateEvent: true });
    expect(await t.run((ctx) => ctx.db.query("paymentLinkFacts").collect())).toEqual([
      expect.objectContaining({ amountMinor: DUE, kind: "refund", paymentId: "pay_a" }),
    ]);
    expect(await deliver(t, success("pay_a"))).toMatchObject({
      paymentRefunded: true,
      success: false,
    });
    expect((await stateOf(t)).booking?.status).toBe("refunded");
  });

  test("an older refund on record without its amount holds the capture: nobody can say how much went back", async () => {
    const t = harness();
    const { bookingId } = await seed(t, 5);
    await t.run((ctx) =>
      ctx.db.insert("bookingPaymentEvents", {
        bookingId,
        createdAt: 1,
        outcome: "recorded",
        paymentId: "pay_a",
        providerEventId: "older-provider:refund:rfnd_1",
        reason: "Older provider refund",
        transition: "refunded",
      })
    );
    await deliver(t, success("pay_a"));
    await checkout(t, "pay_a");

    const state = await stateOf(t);
    expect(state.booking?.status).toBe("pending");
    expect(state.seats).toBe(5);
    expect(shownCases(state)).toEqual([`pay_a partly_refunded 0/${DUE}`]);
  });

  test("two part refunds that add up to the payment count as a full refund", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, refund("pay_a", "rfnd_1", DUE - 1));
    await deliver(t, refund("pay_a", "rfnd_1", DUE - 1));
    await deliver(t, refund("pay_a", "rfnd_2", 1));
    await deliver(t, success("pay_a"));

    const state = await stateOf(t);
    expect(state.booking?.status).toBe("refunded");
    expect(casesFor(state, "pay_a")).toEqual([]);
  });

  test("a part refund before the capture confirms and shows, as it does after the capture", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, refund("pay_a", "rfnd_1", 100));
    await deliver(t, success("pay_a"));

    const state = await stateOf(t);
    expect(state.booking).toMatchObject({
      refundAmount: 100,
      refundReference: "rfnd_1",
      status: "confirmed",
    });
    expect(shownCases(state)).toEqual([]);
    expect(state.seats).toBe(3);
  });
});

describe("money taken with no booking to give for it", () => {
  test("sold out: the capture is recorded once per road, and a repeat says the same", async () => {
    const t = harness();
    await seed(t, 1);
    const held = { paymentHold: "seats_unavailable", success: false };
    expect(await deliver(t, success("pay_a"))).toMatchObject(held);
    expect(await deliver(t, success("pay_a"))).toMatchObject({
      ...held,
      duplicateEvent: true,
    });
    expect(await checkout(t, "pay_a")).toMatchObject(held);

    const state = await stateOf(t);
    expect(state.booking?.status).toBe("pending");
    expect(shownCases(state)).toEqual([`pay_a seats_unavailable 0/${DUE}`]);
    expect(casesFor(state, "pay_a")).toEqual(["seats_unavailable", "seats_unavailable"]);
    expect(state.seats).toBe(1);
    expect(state.invoices + state.confirmationEmails).toBe(0);
  });

  test("a held payment stays with staff when a seat frees up between the two roads", async () => {
    const t = harness();
    await seed(t, 0);
    await checkout(t, "pay_a");
    await setSeats(t, 5);
    await deliver(t, success("pay_a"));

    const state = await stateOf(t);
    expect(state.booking?.status).toBe("pending");
    expect(state.seats).toBe(5);
  });

  test("the trip no longer exists: recorded the same way", async () => {
    const t = harness();
    const { tripId } = await seed(t, 5);
    await t.run((ctx) => ctx.db.delete("trips", tripId));
    await deliver(t, success("pay_a"));
    expect(await checkout(t, "pay_a")).toMatchObject({ paymentHold: "trip_missing" });
    expect(casesFor(await stateOf(t), "pay_a")).toEqual(["trip_missing", "trip_missing"]);
  });

  test("a passing fault still throws, so Cashfree retries it, and records nothing", async () => {
    const t = harness();
    await seed(t, 5);
    vi.stubEnv("PAYMENT_MUTATION_SECRET", "rotated-elsewhere");
    await expect(deliver(t, success("pay_a"))).rejects.toThrow();
    expect((await stateOf(t)).events).toEqual([]);

    vi.stubEnv("PAYMENT_MUTATION_SECRET", SECRET);
    await deliver(t, success("pay_a"));
    expect((await stateOf(t)).booking?.status).toBe("confirmed");
  });
});

describe("two payments on one order", () => {
  test("a refund of the first does not block a true capture of the second", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, refund("pay_a", "rfnd_1"));
    await deliver(t, success("pay_a"));
    await deliver(t, success("pay_b"));

    const state = await stateOf(t);
    expect(state.booking).toMatchObject({ razorpayPaymentId: "pay_b", status: "confirmed" });
    expect(state.seats).toBe(3);
  });

  test("a refund of the payment that did not pay leaves the booking confirmed, and is recorded", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, success("pay_b"));
    await deliver(t, refund("pay_a", "rfnd_1"));

    const state = await stateOf(t);
    expect(state.booking).toMatchObject({ razorpayPaymentId: "pay_b", status: "confirmed" });
    expect(state.booking?.refundedAt).toBeUndefined();
    expect(state.events).toContainEqual(
      expect.objectContaining({
        paymentId: "pay_a",
        providerEventId: "cashfree:refund:rfnd_1",
        refundAmount: DUE,
        refundId: "rfnd_1",
        transition: "refunded",
      })
    );
  });

  test("the second takes over when the first is refunded in full, and its case closes", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, success("pay_a"));
    expect(await deliver(t, success("pay_b"))).toMatchObject({
      alreadyConfirmed: true,
      paymentHold: "second_payment",
    });
    expect(shownCases(await stateOf(t))).toEqual([`pay_b second_payment 0/${DUE}`]);
    await deliver(t, refund("pay_a", "rfnd_1"));

    const state = await stateOf(t);
    expect(state.booking).toMatchObject({ razorpayPaymentId: "pay_b", status: "confirmed" });
    expect(state.booking?.refundAmount).toBeUndefined();
    expect(shownCases(state)).toEqual([]);
    expect(state.seats).toBe(3);
    expect([state.confirmationEmails, state.refundEmails]).toEqual([1, 0]);
  });

  test("replaying the promoted second payment reports the paid booking, not a hold", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, success("pay_a"));
    await deliver(t, success("pay_b"));
    await deliver(t, refund("pay_a", "rfnd_1"));
    const before = await stateOf(t);
    expect(before.booking).toMatchObject({ razorpayPaymentId: "pay_b", status: "confirmed" });
    expect(before.events).toHaveLength(3);
    vi.mocked(console.error).mockClear();

    const { action, answer } = await deliverWebhook(t, success("pay_b"));

    expect(answer).toMatchObject({
      alreadyConfirmed: true,
      duplicateEvent: true,
      status: "confirmed",
      success: true,
    });
    expect(answer.paymentHold).toBeUndefined();
    expect(answer.paymentMismatch).toBe(false);
    expect(action).toBe("booking.payment");
    expect(vi.mocked(console.error)).not.toHaveBeenCalled();
    expect(await stateOf(t)).toEqual(before);
  });

  test("replaying the promoted payment after its own full refund reports refunded, not held", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, success("pay_a"));
    await deliver(t, success("pay_b"));
    await deliver(t, refund("pay_a", "rfnd_1"));
    await deliver(t, refund("pay_b", "rfnd_2"));
    const before = await stateOf(t);
    expect(before.booking).toMatchObject({ razorpayPaymentId: "pay_b", status: "refunded" });
    vi.mocked(console.error).mockClear();

    const { action, answer } = await deliverWebhook(t, success("pay_b"));

    expect(answer).toMatchObject({
      duplicateEvent: true,
      paymentRefunded: true,
      status: "refunded",
      success: false,
    });
    expect(answer.paymentHold).toBeUndefined();
    expect(action).toBe("booking.already_refunded");
    expect(vi.mocked(console.error)).not.toHaveBeenCalled();
    expect(await stateOf(t)).toEqual(before);
  });

  test("a second payment that is still held keeps reporting the hold on replay", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, success("pay_a"));
    await deliver(t, success("pay_b"));
    const before = await stateOf(t);
    vi.mocked(console.error).mockClear();

    const { action, answer } = await deliverWebhook(t, success("pay_b"));

    expect(answer).toMatchObject({
      duplicateEvent: true,
      paymentHold: "second_payment",
      status: "confirmed",
      success: true,
    });
    expect(action).toBe("booking.held");
    expect(vi.mocked(console.error)).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(console.error).mock.calls[0]?.[0])).toContain(
      "payment is held for staff (second_payment)"
    );
    expect(await stateOf(t)).toEqual(before);
  });

  test("refunding a promoted payer and promoting a third never resurrects the old hold", async () => {
    const t = harness();
    await seed(t, 5);
    const paymentA = "review_a";
    const paymentB = "review_b";
    const paymentC = "review_c";
    await deliver(t, success(paymentA));
    await deliver(t, success(paymentB));
    await deliver(t, refund(paymentA, "review_rf_a"));
    const whileBIsPayer = await stateOf(t);
    expect(whileBIsPayer.booking).toMatchObject({
      razorpayPaymentId: paymentB,
      status: "confirmed",
    });
    expect(shownCases(whileBIsPayer)).toEqual([]);
    vi.mocked(console.error).mockClear();
    const promotedReplay = await deliverWebhook(t, success(paymentB));
    expect(promotedReplay.action).toBe("booking.payment");
    expect(promotedReplay.answer).toMatchObject({
      duplicateEvent: true,
      paymentMismatch: false,
      status: "confirmed",
      success: true,
    });
    expect(promotedReplay.answer.paymentHold).toBeUndefined();
    expect(vi.mocked(console.error)).not.toHaveBeenCalled();
    expect(await stateOf(t)).toEqual(whileBIsPayer);

    await deliver(t, success(paymentC));
    expect(shownCases(await stateOf(t))).toEqual([`${paymentC} second_payment 0/${DUE}`]);

    const part = Math.floor(DUE / 3);
    await deliver(t, refund(paymentB, "review_rf_b_part", part, { orderless: true }));
    const partlyRefunded = await stateOf(t);
    expect(partlyRefunded.booking).toMatchObject({
      razorpayPaymentId: paymentB,
      status: "confirmed",
    });
    expect(partlyRefunded.booking?.refundAmount).toBe(part);
    vi.mocked(console.error).mockClear();
    const partialReplay = await deliverWebhook(t, success(paymentB));
    expect(partialReplay.action).toBe("booking.payment");
    expect(partialReplay.answer).toMatchObject({
      duplicateEvent: true,
      paymentMismatch: false,
      status: "confirmed",
      success: true,
    });
    expect(partialReplay.answer.paymentHold).toBeUndefined();
    expect(vi.mocked(console.error)).not.toHaveBeenCalled();
    expect(await stateOf(t)).toEqual(partlyRefunded);

    await deliver(t, refund(paymentB, "review_rf_b_rest", DUE - part, { orderless: true }));
    const afterReplacement = await stateOf(t);
    expect(afterReplacement.booking).toMatchObject({
      razorpayPaymentId: paymentC,
      status: "confirmed",
    });
    expect(afterReplacement.booking?.refundAmount).toBeUndefined();
    expect(afterReplacement.booking?.refundReference).toBeUndefined();
    expect(shownCases(afterReplacement)).toEqual([]);
    expect(
      afterReplacement.events
        .filter((event) => event.paymentId === paymentB)
        .reduce((total, event) => total + (event.refundAmount ?? 0), 0)
    ).toBe(DUE);
    expect(afterReplacement).toMatchObject({ confirmationEmails: 1, refundEmails: 0, seats: 3 });

    vi.mocked(console.error).mockClear();
    const { action, answer } = await deliverWebhook(t, success(paymentB));
    expect(answer).toMatchObject({
      duplicateEvent: true,
      paymentMismatch: false,
      paymentRefunded: true,
      status: "confirmed",
      success: true,
    });
    expect(answer.paymentHold).toBeUndefined();
    expect(action).toBe("booking.already_refunded");
    expect(vi.mocked(console.error)).not.toHaveBeenCalled();
    expect(await stateOf(t)).toEqual(afterReplacement);
  });

  test("a held second payment refunded in part stays held, and reports refunded at the full amount", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, success("pay_a"));
    await deliver(t, success("pay_b"));
    await deliver(t, refund("pay_b", "rfnd_b_1", DUE - 1, { orderless: true }));
    const beforeFull = await stateOf(t);
    expect(beforeFull.booking).toMatchObject({ razorpayPaymentId: "pay_a", status: "confirmed" });
    expect(shownCases(beforeFull)).toEqual([`pay_b second_payment ${DUE - 1}/${DUE}`]);
    vi.mocked(console.error).mockClear();

    const stillHeld = await deliverWebhook(t, success("pay_b"));
    expect(stillHeld.action).toBe("booking.held");
    expect(stillHeld.answer).toMatchObject({
      duplicateEvent: true,
      paymentHold: "second_payment",
      status: "confirmed",
      success: true,
    });
    expect(vi.mocked(console.error)).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(console.error).mock.calls[0]?.[0])).toContain(
      "payment is held for staff (second_payment)"
    );
    expect(await stateOf(t)).toEqual(beforeFull);

    await deliver(t, refund("pay_b", "rfnd_b_2", 1, { orderless: true }));
    const afterFull = await stateOf(t);
    expect(afterFull.booking).toMatchObject({ razorpayPaymentId: "pay_a", status: "confirmed" });
    expect(shownCases(afterFull)).toEqual([`pay_b second_payment ${DUE}/${DUE}`]);
    vi.mocked(console.error).mockClear();

    const refunded = await deliverWebhook(t, success("pay_b"));
    expect(refunded.answer).toMatchObject({
      duplicateEvent: true,
      paymentMismatch: false,
      paymentRefunded: true,
      status: "confirmed",
      success: true,
    });
    expect(refunded.answer.paymentHold).toBeUndefined();
    expect(refunded.action).toBe("booking.already_refunded");
    expect(vi.mocked(console.error)).not.toHaveBeenCalled();
    expect(await stateOf(t)).toEqual(afterFull);
  });

  test("a mismatch replay still reports the mismatch after another payment confirms", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, success("pay_m", 777));
    await deliver(t, success("pay_a"));
    const before = await stateOf(t);
    expect(before.booking).toMatchObject({ razorpayPaymentId: "pay_a", status: "confirmed" });
    vi.mocked(console.error).mockClear();

    const { action, answer } = await deliverWebhook(t, success("pay_m", 777));

    expect(answer).toMatchObject({
      duplicateEvent: true,
      paymentMismatch: true,
      status: "confirmed",
      success: true,
    });
    expect(answer.paymentHold).toBeUndefined();
    expect(action).toBe("booking.amount_mismatch");
    expect(vi.mocked(console.error)).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(console.error).mock.calls[0]?.[0])).toContain(
      "payment does not match the booking amount"
    );
    expect(await stateOf(t)).toEqual(before);
  });

  test("a capture on a booking already refunded confirms it again, with the seats it still has and an email", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, success("pay_a"));
    await deliver(t, refund("pay_a", "rfnd_1"));
    const refunded = await stateOf(t);
    expect(refunded).toMatchObject({ lastEmail: "booking_refund", seats: 3 });
    expect(refunded.booking?.inventoryDebitedAt).toBeGreaterThan(0);
    await deliver(t, success("pay_b"));

    const state = await stateOf(t);
    expect(state.booking?.inventoryDebitedAt).toBe(refunded.booking?.inventoryDebitedAt);
    expect(state.booking?.inventoryDebitedEventId).toBe(refunded.booking?.inventoryDebitedEventId);
    expect(state.booking).toMatchObject({ razorpayPaymentId: "pay_b", status: "confirmed" });
    expect(state.booking?.refundedAt).toBeUndefined();
    expect(state).toMatchObject({ lastEmail: "booking_confirmation", seats: 3 });
  });

  test("a sold out trip does not hold a capture on a refunded booking that still has its seats", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, success("pay_a"));
    await deliver(t, refund("pay_a", "rfnd_1"));
    await setSeats(t, 0);
    await deliver(t, success("pay_b"));

    const state = await stateOf(t);
    expect(state.booking).toMatchObject({ razorpayPaymentId: "pay_b", status: "confirmed" });
    expect(shownCases(state)).toEqual([]);
    expect(state.seats).toBe(0);
  });

  test("a sold out trip holds a capture on a booking refunded before it ever had seats", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, refund("pay_a", "rfnd_1"));
    await deliver(t, success("pay_a"));
    await setSeats(t, 1);
    await deliver(t, success("pay_b"));

    const state = await stateOf(t);
    // Not refunded: Citius has this payment. Not confirmed: there is no seat for it.
    expect(state.booking?.status).toBe("pending");
    expect(shownCases(state)).toEqual([`pay_b seats_unavailable 0/${DUE}`]);
    expect(state.seats).toBe(1);
  });

  test("a payment held for want of a seat takes over once the booking has seats and is left alone", async () => {
    const t = harness();
    await seed(t, 0);
    await deliver(t, success("pay_a"));
    await setSeats(t, 5);
    await deliver(t, success("pay_b"));
    expect(shownCases(await stateOf(t))).toEqual([`pay_a seats_unavailable 0/${DUE}`]);
    await deliver(t, refund("pay_b", "rfnd_1"));

    const state = await stateOf(t);
    expect(state.booking).toMatchObject({ razorpayPaymentId: "pay_a", status: "confirmed" });
    expect(shownCases(state)).toEqual([]);
    expect(state).toMatchObject({ refundEmails: 0, seats: 3 });
  });

  test("a booking stored as refunded with its seats still taken does not take them twice", async () => {
    const t = harness();
    await seed(t, 5);
    await patchBooking(t, {
      inventoryDebitedAt: 1,
      paymentCases: [
        {
          detectedAt: 1,
          expectedAmount: DUE,
          expectedCurrency: "INR",
          paidAmount: DUE,
          paidCurrency: "INR",
          paymentId: "pay_b",
          providerEventId: "older-provider:pay_b",
          reason: "booking_refunded",
          refundedAmount: 0,
        },
      ],
      razorpayPaymentId: "pay_a",
      refundAmount: 100,
      refundReference: "rfnd_old",
      status: "refunded",
    });
    await deliver(t, refund("pay_b", "rfnd_1"));
    const refunded = await stateOf(t);
    expect(refunded.booking?.status).toBe("refunded");
    expect(refunded.refundEmails).toBe(0);
    expect(shownCases(refunded)).toEqual([`pay_b booking_refunded ${DUE}/${DUE}`]);

    await deliver(t, success("pay_c"));
    const state = await stateOf(t);
    expect(state.booking).toMatchObject({
      inventoryDebitedAt: 1,
      razorpayPaymentId: "pay_c",
      status: "confirmed",
    });
    expect(state.seats).toBe(5);
  });
});

describe("a refund of the payment that confirmed the booking", () => {
  test("a part refund keeps the booking, its seats and its email; the last part refunds it once", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, success("pay_a"));
    await deliver(t, refund("pay_a", "rfnd_2", 100));
    await deliver(t, refund("pay_a", "rfnd_1", 250));

    const partly = await stateOf(t);
    expect(partly.booking).toMatchObject({
      refundAmount: 350,
      refundReference: "rfnd_1, rfnd_2",
      status: "confirmed",
    });
    expect(partly.booking?.refundedAt).toBeUndefined();
    expect(partly.seats).toBe(3);
    expect(partly.refundEmails).toBe(0);

    await deliver(t, refund("pay_a", "rfnd_3", DUE - 350));
    const fully = await stateOf(t);
    expect(fully.booking).toMatchObject({ refundAmount: DUE, status: "refunded" });
    expect(fully.booking?.refundedAt).toBeGreaterThan(0);
    expect(fully.refundEmails).toBe(1);
  });

  test("the same refund counts once, whichever of the two event types reports it", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, success("5114910001"));
    const half = DUE / 2;
    await deliver(t, refund(5_114_910_001, 11_325_632, half));
    await deliver(t, refund("5114910001", "11325632", half, { automatic: true }));
    await deliver(t, refund("5114910001", "11325632", half, { orderless: true }));

    const state = await stateOf(t);
    expect(state.booking).toMatchObject({ refundAmount: half, status: "confirmed" });
    expect(state.events.filter((event) => event.transition === "refunded")).toHaveLength(1);
  });

  test("a refund Cashfree gave up on changes nothing", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, success("pay_a"));
    await deliver(t, refund("pay_a", "rfnd_1", DUE, { status: "CANCELLED" }));
    const { booking } = await stateOf(t);
    expect(booking?.status).toBe("confirmed");
    expect(booking?.refundAmount).toBeUndefined();
  });
});

describe("the cases a booking shows", () => {
  test("a held payment refunded in two parts closes on their sum", async () => {
    const t = harness();
    await seed(t, 0);
    await deliver(t, success("pay_a"));
    await deliver(t, refund("pay_a", "rfnd_1", 100));
    expect(shownCases(await stateOf(t))).toEqual([`pay_a seats_unavailable 100/${DUE}`]);
    await deliver(t, refund("pay_a", "rfnd_2", DUE - 100));
    expect(shownCases(await stateOf(t))).toEqual([`pay_a seats_unavailable ${DUE}/${DUE}`]);
  });

  test("a later payment that is held and refunded does not hide an earlier open one", async () => {
    const t = harness();
    await seed(t, 0);
    await deliver(t, success("pay_a"));
    await deliver(t, success("pay_b"));
    await deliver(t, refund("pay_b", "rfnd_1"));
    expect(shownCases(await stateOf(t))).toEqual([
      `pay_a seats_unavailable 0/${DUE}`,
      `pay_b seats_unavailable ${DUE}/${DUE}`,
    ]);
  });

  test("wrong amounts are listed the same way, and one refunded in full reads closed", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, success("pay_a", 777));
    await checkout(t, "pay_a", 777);
    await deliver(t, success("pay_b", 5));
    await deliver(t, refund("pay_b", "rfnd_1", 5));
    expect(shownCases(await stateOf(t))).toEqual([
      "pay_a amount_mismatch 0/777",
      "pay_b amount_mismatch 5/5",
    ]);
  });

  test("a wrong amount written before the list existed is kept, and can be closed", async () => {
    const t = harness();
    await seed(t, 0);
    await patchBooking(t, {
      paymentMismatch: {
        detectedAt: 1,
        expectedAmount: DUE,
        expectedCurrency: "INR",
        paidAmount: 777,
        paidCurrency: "INR",
        paymentId: "pay_old",
        providerEventId: "older-provider:pay_old",
      },
    });
    await deliver(t, success("pay_a"));
    await deliver(t, refund("pay_old", "rfnd_1", 777));

    const state = await stateOf(t);
    expect(shownCases(state)).toEqual([
      "pay_old amount_mismatch 777/777",
      `pay_a seats_unavailable 0/${DUE}`,
    ]);
    expect(state.booking?.paymentMismatch).toBeUndefined();
  });

  test("the list stays bounded: closed cases make room, open ones are never dropped", async () => {
    const t = harness();
    await seed(t, 0);
    const payments = Array.from({ length: 22 }, (_, index) => `pay_${index}`);
    const capture = (previous: Promise<unknown>, paymentId: string) =>
      previous.then(() => deliver(t, success(paymentId)));
    await payments.slice(0, 20).reduce(capture, Promise.resolve());
    await deliver(t, refund("pay_3", "rfnd_1"));
    await payments.slice(20).reduce(capture, Promise.resolve());

    const state = await stateOf(t);
    expect(state.booking?.paymentCases?.map((entry) => entry.paymentId)).toEqual(
      payments.filter((paymentId) => paymentId !== "pay_3" && paymentId !== "pay_21")
    );
    // The one that found no room is still on record.
    expect(casesFor(state, "pay_21")).toEqual(["seats_unavailable"]);
  });
});

describe("a booking from the old site, confirmed without a payment id", () => {
  async function seedOldBooking(t: Harness, status: "confirmed" | "refunded" = "confirmed") {
    await seed(t, 5);
    await patchBooking(t, { legacyBookingId: "old_1", status });
  }

  test("its own capture, repeated on both roads, is no second payment and takes no seats", async () => {
    const t = harness();
    await seedOldBooking(t);
    expect(await deliver(t, success("pay_a"))).toEqual(
      expect.objectContaining({ alreadyConfirmed: true, success: true })
    );
    await checkout(t, "pay_a");

    const state = await stateOf(t);
    expect(state.booking).toMatchObject({ razorpayPaymentId: "pay_a", status: "confirmed" });
    expect(shownCases(state)).toEqual([]);
    expect(casesFor(state, "pay_a")).toEqual([]);
    expect(state.seats).toBe(5);
    expect(state.invoices + state.confirmationEmails).toBe(0);
  });

  test("another payment after that is a second payment", async () => {
    const t = harness();
    await seedOldBooking(t);
    await deliver(t, success("pay_a"));
    await deliver(t, success("pay_b"));
    expect(shownCases(await stateOf(t))).toEqual([`pay_b second_payment 0/${DUE}`]);
  });

  test("a full refund on its order marks it refunded, and a later capture is no new case", async () => {
    const t = harness();
    await seedOldBooking(t);
    await deliver(t, refund("pay_a", "rfnd_1"));
    expect((await stateOf(t)).booking).toMatchObject({
      razorpayPaymentId: "pay_a",
      refundAmount: DUE,
      refundReference: "rfnd_1",
      status: "refunded",
    });
    await deliver(t, success("pay_a"));
    const state = await stateOf(t);
    expect(state.booking?.status).toBe("refunded");
    expect(shownCases(state)).toEqual([]);
  });

  test("a further payment after its refund confirms it without taking seats it already had", async () => {
    const t = harness();
    await seedOldBooking(t);
    await deliver(t, refund("pay_a", "rfnd_1"));
    await deliver(t, success("pay_b"));
    const state = await stateOf(t);
    expect(state.booking).toMatchObject({ razorpayPaymentId: "pay_b", status: "confirmed" });
    expect(state.seats).toBe(5);
  });

  test("already refunded there: a repeated capture is no new case", async () => {
    const t = harness();
    await seedOldBooking(t, "refunded");
    await deliver(t, success("pay_a"));
    const state = await stateOf(t);
    expect(state.booking?.status).toBe("refunded");
    expect(shownCases(state)).toEqual([]);
  });
});

describe("events that are not a booking's", () => {
  test("every kind the webhook passes on is one the payment links accept and keep", async () => {
    const t = harness();
    await seed(t, 5);
    const order = { order_amount: "22.00", order_id: "CFPay_fake", transaction_status: "SUCCESS" };
    const paid = success("5114910001");
    await deliver(t, {
      ...paid,
      data: {
        ...paid.data,
        order: {
          order_amount: 22,
          order_currency: "INR",
          order_id: "CFPay_fake",
          order_tags: { link_id: "cit_pl_fake" },
        },
      },
    });
    await deliver(t, {
      data: { link_id: "cit_pl_fake", link_status: "EXPIRED", order },
      type: "PAYMENT_LINK_EVENT",
    });
    const back = refund("5114910001", "11325632", 500, { orderless: true });
    await deliver(t, back);

    const facts = await t.run((ctx) => ctx.db.query("paymentLinkFacts").collect());
    expect(facts.map(({ amountMinor, kind }) => [kind, amountMinor])).toEqual([
      ["payment", 2200],
      ["link_order", 2200],
      ["link_status", undefined],
      ["refund", 500],
    ]);
    const { booking, seats } = await stateOf(t);
    expect(booking?.status).toBe("pending");
    expect(seats).toBe(5);
  });
});

/** A small repeatable generator (Lehmer), so that a failing run can be replayed by its seed. */
function randomFrom(seedNumber: number) {
  let state = (seedNumber * 7919 + 1) % 2_147_483_647;
  return (limit: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % limit;
  };
}

type Pick = (limit: number) => number;

type Step =
  | { kind: "checkout"; payment: GeneratedPayment }
  | { event: ProviderEvent; kind: "event" }
  | { kind: "seats"; seats: number };

interface GeneratedPayment {
  currency: string;
  paid: number;
  paymentId: string;
  /** What really went back, one amount per refund. Everything else sent about refunds is noise. */
  refunds: number[];
}

function randomPayment(pick: Pick, paymentId: string, oldSite: boolean): GeneratedPayment {
  // The old site confirmed only bookings paid in full.
  const odd = oldSite ? 0 : pick(6);
  const paid = odd === 1 ? 777 : DUE;
  const third = Math.floor(paid / 3);
  const refunds =
    [[], [paid], [100], [100, 250], [paid - 100, 100], [third, third, paid - 2 * third]][pick(6)] ??
    [];
  return { currency: odd === 2 ? "USD" : "INR", paid, paymentId, refunds };
}

/** Cashfree writes the same id as a number in one event and as text in another. */
function writtenId(pick: Pick, id: string) {
  return pick(2) === 0 ? id : Number(id);
}

function refundSteps(pick: Pick, payment: GeneratedPayment, index: number, oldSite: boolean) {
  const refundId = `${payment.paymentId}${index}`;
  const report = (automatic: boolean, status: string): Step => ({
    event: refund(
      writtenId(pick, payment.paymentId),
      writtenId(pick, refundId),
      payment.refunds[index],
      // Without a payment id on the booking, a refund that names no order cannot be placed.
      { automatic, orderless: !oldSite && pick(4) === 0, status }
    ),
    kind: "event",
  });
  const both = pick(3) === 0;
  const first = pick(2) === 0;
  return [
    report(first, "SUCCESS"),
    ...(both ? [report(!first, "SUCCESS")] : []),
    ...(pick(4) === 0 ? [report(first, "PENDING")] : []),
  ];
}

function paymentSteps(pick: Pick, payment: GeneratedPayment, oldSite: boolean) {
  const { currency, paid, paymentId, refunds } = payment;
  const steps: Step[] = [
    { event: success(writtenId(pick, paymentId), paid, currency), kind: "event" },
    ...refunds.flatMap((_, index) => refundSteps(pick, payment, index, oldSite)),
  ];
  if (pick(2) === 0) {
    steps.push({ kind: "checkout", payment });
  }
  if (pick(3) === 0) {
    steps.push({ event: failure(writtenId(pick, paymentId)), kind: "event" });
  }
  if (pick(4) === 0) {
    const gaveUp = refund(paymentId, `${paymentId}9`, paid, { status: "CANCELLED" });
    steps.push({ event: gaveUp, kind: "event" });
  }
  return steps;
}

/** At-least-once delivery: some steps happen again. Then any order at all. */
function repeatAndShuffle(pick: Pick, steps: Step[]) {
  return [...steps, ...steps.filter(() => pick(3) === 0)]
    .map((step) => ({ rank: pick(1_000_000), step }))
    .sort((left, right) => left.rank - right.rank)
    .map(({ step }) => step);
}

const sum = (amounts: number[]) => amounts.reduce((total, amount) => total + amount, 0);
const isFull = ({ currency, paid }: GeneratedPayment) => paid === DUE && currency === "INR";
const isKept = ({ paid, refunds }: GeneratedPayment) => sum(refunds) < paid;

/**
 * Checks the booking against what was really paid and sent back. The expected answer comes from the
 * payments alone, so it is the same for every order of the events that report them.
 */
function checkBooking(state: State, payments: GeneratedPayment[], sawFailure: boolean) {
  const { booking } = state;
  const full = payments.filter(isFull);
  const kept = full.filter(isKept);
  const nothingPaid = sawFailure ? ["failed"] : ["pending"];
  const goneBack = full.length > 0 ? ["refunded"] : nothingPaid;
  // Pending with money kept: there was no seat for it when it came.
  expect(kept.length > 0 ? ["confirmed", "pending"] : goneBack).toContain(booking?.status);

  const payer = booking?.status === "confirmed" ? booking.razorpayPaymentId : undefined;
  if (payer !== undefined) {
    expect(kept.map(({ paymentId }) => paymentId)).toContain(payer);
  }
  for (const payment of payments) {
    const { currency, paid, paymentId, refunds } = payment;
    const shown = (booking?.paymentCases ?? []).filter((entry) => entry.paymentId === paymentId);
    if (paymentId === payer) {
      expect(shown, `${paymentId} paid the booking and is a case too`).toEqual([]);
      expect(booking?.refundAmount ?? 0, `${paymentId}: refunded total`).toBe(sum(refunds));
    } else if (isKept(payment)) {
      expect(shown, `${paymentId} was taken and shows no open case`).toEqual([
        expect.objectContaining({
          paidAmount: paid,
          paidCurrency: currency,
          refundedAmount: sum(refunds),
        }),
      ]);
      expect(casesFor(state, paymentId).length).toBeGreaterThan(0);
    } else {
      expect(shown.length).toBeLessThanOrEqual(1);
      for (const entry of shown) {
        expect(entry.refundedAmount, `${paymentId} went back and reads open`).toBe(paid);
      }
    }
  }
  if (booking?.status === "refunded") {
    const paidBy = payments.find(({ paymentId }) => paymentId === booking.razorpayPaymentId);
    expect(booking.refundAmount).toBe(sum(paidBy?.refunds ?? []));
    expect(state.lastEmail).toBe("booking_refund");
  }
}

interface Scenario {
  oldSite: boolean;
  payments: GeneratedPayment[];
  seats: number;
  steps: Step[];
}

async function runScenario({ oldSite, payments, seats: seatsAtStart, steps }: Scenario) {
  const t = harness();
  let expectedSeats = seatsAtStart;
  await seed(t, expectedSeats);
  if (oldSite) {
    await patchBooking(t, { status: "confirmed" });
  }
  let status: string | undefined = oldSite ? "confirmed" : "pending";
  // The old site's trips came over with their confirmed bookings already taken off.
  let seatsTaken = oldSite;
  let timesRefunded = 0;

  const applyStep = async (step: Step) => {
    if (step.kind === "seats") {
      await setSeats(t, step.seats);
      expectedSeats = step.seats;
      return;
    }
    // Every one of these events has an answer: a throw would fail the run.
    if (step.kind === "checkout") {
      const { currency, paid, paymentId } = step.payment;
      await checkout(t, paymentId, paid, currency);
    } else {
      await deliver(t, step.event);
    }
    const { booking, seats } = await stateOf(t);
    // Seats go with the first confirmation, by exactly the travellers, and nothing else moves them.
    if (booking?.status === "confirmed" && !seatsTaken) {
      expectedSeats -= TRAVELERS;
      seatsTaken = true;
    }
    timesRefunded += Number(status !== "refunded" && booking?.status === "refunded");
    ({ status } = booking ?? { status });
    expect(seats).toBe(expectedSeats);
    expect(seats).toBeGreaterThanOrEqual(0);
  };
  await steps.reduce((previous, step) => previous.then(() => applyStep(step)), Promise.resolve());

  const state = await stateOf(t);
  const sawFailure = steps.some(
    (step) => step.kind === "event" && step.event.type === "PAYMENT_FAILED_WEBHOOK"
  );
  checkBooking(state, payments, sawFailure);
  if (seatsTaken && payments.some((payment) => isFull(payment) && isKept(payment))) {
    expect(state.booking?.status, "held, though it has its seats").toBe("confirmed");
  }
  if (!oldSite) {
    expect(state.booking?.inventoryDebitedAt !== undefined).toBe(seatsTaken);
  }
  expect(state.invoices).toBeLessThanOrEqual(1);
  // Never more refund emails than times the money known of had all gone back.
  expect(state.refundEmails).toBeLessThanOrEqual(timesRefunded);
  expect(state.refundEmails > 0).toBe(timesRefunded > 0);
  if (state.booking?.confirmedAt && state.booking.status === "confirmed") {
    expect(state.lastEmail).toBe("booking_confirmation");
  }
  return state;
}

async function runGeneratedOrder(seedNumber: number) {
  const pick = randomFrom(seedNumber);
  const oldSite = pick(5) === 0;
  const payments = ["5114910001", "5114910002"]
    .slice(0, 1 + pick(2))
    .map((paymentId) => randomPayment(pick, paymentId, oldSite));
  const steps = repeatAndShuffle(pick, [
    { kind: "seats", seats: pick(3) },
    { kind: "seats", seats: TRAVELERS + pick(4) },
    ...payments.flatMap((payment) => paymentSteps(pick, payment, oldSite)),
  ]);
  const state = await runScenario({
    oldSite,
    payments,
    seats: pick(6),
    steps,
  });
  const { booking } = state;
  const cases = booking?.paymentCases ?? [];
  return {
    "a booking confirmed here": Boolean(booking?.confirmedAt),
    "a booking from the old site": oldSite,
    "a closed case": cases.some((entry) => entry.refundedAmount === entry.paidAmount),
    "a confirmed booking partly refunded":
      booking?.status === "confirmed" && booking.refundAmount !== undefined,
    "a refunded booking": booking?.status === "refunded",
    "a refunded booking that never had seats":
      booking?.status === "refunded" && booking.inventoryDebitedAt === undefined,
    "a refunded booking that still has its seats":
      booking?.status === "refunded" && booking.inventoryDebitedAt !== undefined,
    "a wrong amount": payments.some(({ paid }) => paid !== DUE),
    "a wrong currency": payments.some(({ currency }) => currency !== "INR"),
    "two cases on one booking": cases.length === 2,
  };
}

function permutations<Item>(items: Item[]): Item[][] {
  return items.length < 2
    ? [items]
    : items.flatMap((item) =>
        permutations(items.filter((other) => other !== item)).map((rest) => [item, ...rest])
      );
}

/** Runs one after another and returns every failure by name, not only the first. */
async function runEach<Item>(items: Item[], run: (item: Item, index: number) => Promise<void>) {
  const failures: string[] = [];
  await items.reduce(
    (previous, item, index) =>
      previous.then(async () => {
        try {
          await run(item, index);
        } catch (cause) {
          const message = cause instanceof Error ? cause.message.split("\n")[0] : String(cause);
          failures.push(`run ${index + 1}: ${message}`);
        }
      }),
    Promise.resolve()
  );
  return failures;
}

/** What must be the same for every order of the same facts. */
function endState({ booking, lastEmail }: State) {
  const isConfirmed = booking?.status === "confirmed";
  const open = (booking?.paymentCases ?? []).filter(
    (entry) => entry.refundedAmount < (entry.paidAmount ?? 0)
  );
  return {
    // The payment behind a confirmed booking first or as a case: which of two is which can differ.
    keptPayments: [
      ...open.map((entry) => `${entry.paymentId} ${entry.refundedAmount}`),
      ...(isConfirmed ? [`${booking.razorpayPaymentId} ${booking.refundAmount ?? 0}`] : []),
    ].sort((left, right) => left.localeCompare(right)),
    lastEmail,
    openCases: open.length,
    refundReference: isConfirmed ? undefined : booking?.refundReference,
    status: booking?.status,
  };
}

/**
 * Checks one success delivery against the money as it stands afterwards, using the payment's own
 * refund facts rather than trusting a reported hold: the payment behind a paid booking is never
 * reported held or mismatched, a payment refunded in full is reported refunded, a still-open hold
 * keeps reporting its reason, and a duplicate event leaves every stored value untouched. Returns
 * which kinds of duplicate hold replay it saw, counted from those facts.
 */
async function expectReplayAnswerMatchesMoney(t: Harness, event: ProviderEvent, paymentId: string) {
  const before = await stateOf(t);
  vi.mocked(console.error).mockClear();
  const { action, answer } = await deliverWebhook(t, event);
  const after = await stateOf(t);
  const log = vi.mocked(console.error).mock.calls.map(([line]) => String(line));
  const { booking } = after;
  const stored = after.events.find(
    (row) => row.providerEventId === `cashfree:payment_success:${paymentId}`
  );
  const paidAmount = stored?.paidAmount ?? booking?.totalAmount ?? DUE;
  const refunded = after.events
    .filter((row) => row.paymentId === paymentId)
    .reduce((total, row) => total + (row.refundAmount ?? 0), 0);
  const fullyRefunded = refunded > 0 && refunded >= paidAmount;
  const isPaid = booking?.status === "confirmed" || booking?.status === "refunded";
  const payer = Boolean(isPaid && booking?.razorpayPaymentId === paymentId);
  const hold = HOLDS.has(stored?.outcome ?? "");
  if (payer) {
    expect(
      answer.paymentHold,
      `${paymentId} behind the booking still reported held`
    ).toBeUndefined();
    expect(
      answer.paymentMismatch,
      `${paymentId} behind the booking still reported mismatched`
    ).toBe(false);
    if (booking?.status === "confirmed") {
      expect(answer).toMatchObject({ status: "confirmed", success: true });
      expect(action).toBe("booking.payment");
      expect(log).toEqual([]);
    } else {
      expect(answer).toMatchObject({
        paymentRefunded: true,
        status: "refunded",
        success: false,
      });
      expect(action).toBe("booking.already_refunded");
      expect(log).toEqual([]);
    }
  } else if (fullyRefunded) {
    expect(
      answer.paymentHold,
      `${paymentId} refunded in full (${refunded}/${paidAmount}) still reported held`
    ).toBeUndefined();
    expect(answer.paymentMismatch).toBe(false);
    expect(answer.paymentRefunded, `${paymentId} refunded in full`).toBe(true);
    expect(action, `${paymentId} refunded in full`).toBe("booking.already_refunded");
    expect(log, `${paymentId} refunded in full logged for staff`).toEqual([]);
  } else if (hold) {
    expect(answer.paymentHold, `${paymentId} still has an open hold and did not report it`).toBe(
      stored?.outcome
    );
    expect(answer.paymentMismatch).toBe(false);
    expect(action).toBe("booking.held");
    expect(log).toContain(
      `Cashfree payment is held for staff (${stored?.outcome}): ${paymentId} ${ORDER}`
    );
  } else if (stored?.outcome === "amount_mismatch") {
    expect(answer.paymentMismatch).toBe(true);
    expect(answer.paymentHold).toBeUndefined();
    expect(action).toBe("booking.amount_mismatch");
    expect(log).toContain(
      `Cashfree payment does not match the booking amount: ${paymentId} ${ORDER}`
    );
  } else {
    expect(answer.paymentHold, `${paymentId} reported held without a hold outcome`).toBeUndefined();
    expect(answer.paymentMismatch).toBe(false);
  }
  if (answer.duplicateEvent) {
    expect(after).toEqual(before);
  }
  return {
    openHold: Boolean(answer.duplicateEvent && hold && !payer && !fullyRefunded),
    resolvedHoldToPayer: Boolean(answer.duplicateEvent && hold && payer),
    resolvedHoldToRefund: Boolean(answer.duplicateEvent && hold && !payer && fullyRefunded),
  };
}

describe("any order of events", () => {
  const A = "5114910001";
  const B = "5114910002";
  test.each<[string, Record<string, number[]>, object]>([
    ["none refunded", { [A]: [], [B]: [] }, { openCases: 1, status: "confirmed" }],
    ["one refunded", { [A]: [DUE], [B]: [] }, { openCases: 0, status: "confirmed" }],
    [
      "one refunded in part and then the rest",
      { [A]: [100, DUE - 100], [B]: [] },
      { openCases: 0, status: "confirmed" },
    ],
    [
      "one refunded, the other in part",
      { [A]: [DUE], [B]: [100] },
      { openCases: 0, status: "confirmed" },
    ],
    ["one refunded in part", { [A]: [100], [B]: [] }, { openCases: 1, status: "confirmed" }],
    ["both refunded", { [A]: [DUE], [B]: [DUE] }, { openCases: 0, status: "refunded" }],
    [
      "both refunded, one in parts",
      { [A]: [100, DUE - 100], [B]: [DUE] },
      { openCases: 0, status: "refunded" },
    ],
  ])(
    "two payments, %s: every order ends the same",
    async (_name, refundsOf, expected) => {
      const payments = Object.entries(refundsOf).map(([paymentId, refunds]) => ({
        currency: "INR",
        paid: DUE,
        paymentId,
        refunds,
      }));
      const facts = payments.flatMap(({ paymentId, refunds }) => [
        { event: success(paymentId), kind: "paid", paymentId },
        ...refunds.map((amount, index) => ({
          event: refund(paymentId, `${paymentId}${index}`, amount, { automatic: index === 0 }),
          kind: "refund",
          paymentId,
        })),
      ]);
      const orders = permutations(facts);
      const failures = await runEach(orders, async (order) => {
        const steps = order.map(({ event }): Step => ({ event, kind: "event" }));
        const state = await runScenario({ oldSite: false, payments, seats: 5, steps });
        expect(endState(state)).toMatchObject(expected);
        expect(endState(state).keptPayments).toEqual(
          payments.filter(isKept).map(({ paymentId, refunds }) => `${paymentId} ${sum(refunds)}`)
        );
        // Once both payments are known, no refund email goes out while one of them stands.
        const lastPaid = order.map(({ kind }) => kind).lastIndexOf("paid");
        const allBackEarlier = payments.some(({ paymentId, refunds }) => {
          const own = order.slice(0, lastPaid).filter((fact) => fact.paymentId === paymentId);
          return (
            !isKept({ currency: "INR", paid: DUE, paymentId, refunds }) &&
            own.length === refunds.length + 1
          );
        });
        // Taken unless every payment had gone back in full before we heard of it.
        const everStood = payments.some(({ paymentId, refunds }) => {
          const own = order.filter((fact) => fact.paymentId === paymentId);
          return (
            isKept({ currency: "INR", paid: DUE, paymentId, refunds }) ||
            own.findIndex(({ kind }) => kind === "paid") < refunds.length
          );
        });
        expect(state.seats).toBe(everStood ? 5 - TRAVELERS : 5);
        const endsRefunded = payments.every((payment) => !isKept(payment));
        expect(state.refundEmails > 0).toBe(endsRefunded || allBackEarlier);
      });
      expect(failures).toEqual([]);
    },
    60_000
  );

  test("every order with a repeated capture reports the money as it stands", async () => {
    const capturesAndRefunds: [string, ProviderEvent, string][] = [
      ["A", success(A), A],
      ["B", success(B), B],
      ["refund A", refund(A, "refund_a"), A],
      ["refund B", refund(B, "refund_b"), B],
      ["repeat B", success(B), B],
    ];
    let resolvedHoldToPayer = 0;
    let resolvedHoldToRefund = 0;
    let openHolds = 0;
    const failures = await runEach(permutations(capturesAndRefunds), async (order) => {
      const t = harness();
      await seed(t, 5);
      for (const [, event, paymentId] of order) {
        if (event.type === "PAYMENT_SUCCESS_WEBHOOK") {
          const replay = await expectReplayAnswerMatchesMoney(t, event, paymentId);
          resolvedHoldToPayer += Number(replay.resolvedHoldToPayer);
          resolvedHoldToRefund += Number(replay.resolvedHoldToRefund);
          openHolds += Number(replay.openHold);
        } else {
          await deliver(t, event);
        }
      }
    });
    expect(failures).toEqual([]);
    expect(resolvedHoldToPayer).toBeGreaterThan(0);
    expect(resolvedHoldToRefund).toBeGreaterThan(0);
    expect(openHolds).toBeGreaterThan(0);
  }, 60_000);

  test("generated orders of three payments and repeated captures keep replay answers true", async () => {
    const PAYMENTS = ["5114910001", "5114910002", "5114910003"];
    const seeds = Array.from({ length: 48 }, (_, index) => index + 1);
    let resolvedHoldToPayer = 0;
    let resolvedHoldToRefund = 0;
    let openHolds = 0;
    const failures = await runEach(seeds, async (seedNumber) => {
      const pick = randomFrom(seedNumber);
      const facts = PAYMENTS.flatMap((paymentId) => [
        { event: success(paymentId), paymentId },
        { event: refund(paymentId, `${paymentId}_refund`), paymentId },
      ]);
      const order: { event: ProviderEvent; paymentId: string }[] = [];
      const remaining = [...facts];
      while (remaining.length > 0) {
        const [fact] = remaining.splice(pick(remaining.length), 1);
        if (fact) {
          order.push(fact);
        }
      }
      // Put one or more captures again at any point, including after payer changes.
      const repeated = PAYMENTS[pick(PAYMENTS.length)];
      order.splice(pick(order.length + 1), 0, { event: success(repeated), paymentId: repeated });
      for (const paymentId of PAYMENTS.filter(() => pick(2) === 0)) {
        order.splice(pick(order.length + 1), 0, { event: success(paymentId), paymentId });
      }
      const t = harness();
      await seed(t, 5);
      for (const { event, paymentId } of order) {
        if (event.type === "PAYMENT_SUCCESS_WEBHOOK") {
          const replay = await expectReplayAnswerMatchesMoney(t, event, paymentId);
          resolvedHoldToPayer += Number(replay.resolvedHoldToPayer);
          resolvedHoldToRefund += Number(replay.resolvedHoldToRefund);
          openHolds += Number(replay.openHold);
        } else {
          await deliver(t, event);
        }
      }
    });
    expect(failures).toEqual([]);
    expect(resolvedHoldToPayer).toBeGreaterThan(0);
    expect(resolvedHoldToRefund).toBeGreaterThan(0);
    expect(openHolds).toBeGreaterThan(0);
  }, 60_000);

  test("two payments and no seat: every order leaves the one Citius keeps with staff", async () => {
    const payments = [
      { currency: "INR", paid: DUE, paymentId: A, refunds: [DUE] },
      { currency: "INR", paid: DUE, paymentId: B, refunds: [] },
    ];
    const events = [failure(A), success(A), refund(A, "1"), success(B)];
    const failures = await runEach(permutations(events), async (order) => {
      const steps = order.map((event): Step => ({ event, kind: "event" }));
      const state = await runScenario({ oldSite: false, payments, seats: 0, steps });
      expect(endState(state)).toMatchObject({
        keptPayments: [`${B} 0`],
        openCases: 1,
        status: "pending",
      });
      expect(state.seats).toBe(0);
    });
    expect(failures).toEqual([]);
  });

  test("every order of one payment, its failed try, and two refunds reported by both events", async () => {
    const payment = { currency: "INR", paid: DUE, paymentId: "5114910001", refunds: [100, 250] };
    const events = [
      failure(payment.paymentId),
      success(payment.paymentId),
      refund(payment.paymentId, "1", 100),
      refund(payment.paymentId, "1", 100, { automatic: true }),
      refund(payment.paymentId, "2", 250),
    ];
    const orders = permutations(events);
    expect(orders).toHaveLength(120);
    const failures = await runEach(orders, async (order) => {
      const steps = order.map((event): Step => ({ event, kind: "event" }));
      await runScenario({ oldSite: false, payments: [payment], seats: 5, steps });
    });
    expect(failures).toEqual([]);
  }, 60_000);

  test("random payments, refunds, repeats and seats keep every money rule", async () => {
    const seen = new Map<string, number>();
    const seeds = Array.from({ length: 400 }, (_, index) => index + 1);
    const failures = await runEach(seeds, async (seedNumber) => {
      for (const [situation, met] of Object.entries(await runGeneratedOrder(seedNumber))) {
        seen.set(situation, (seen.get(situation) ?? 0) + Number(met));
      }
    });
    expect(failures).toEqual([]);
    // The random orders really reach the situations they are here for.
    expect([...seen].filter(([, times]) => times < 10)).toEqual([]);
  }, 60_000);
});
