import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";

/**
 * Money rule: a fully refunded payment never ends confirmed, and money taken always ends as a
 * booking or as a case staff can find. Razorpay delivers events more than once and out of order,
 * so each test is one order of events, sent into the real payment mutations with the arguments the
 * webhook and checkout routes send (src/lib/razorpayWebhook.test.ts and paymentVerification.test.js
 * hold that mapping and what each road answers). No provider is called; every payment is made up.
 */

const SECRET = "payment-secret-for-tests";
const ORDER = "order_1";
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

interface ProviderEvent {
  /** Absent only for a refund whose amount the provider did not send. */
  amount?: number;
  /** The payment id, or the refund id for a refund. */
  entityId: string;
  kind: "payment.authorized" | "payment.captured" | "payment.failed" | "refund.created";
  /** A refund that reaches us without its order. */
  orderless?: boolean;
  paymentId: string;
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

async function applyEvent(
  t: Harness,
  { amount, entityId, kind, orderless, paymentId }: ProviderEvent
) {
  const shared = {
    orderId: ORDER,
    paymentId,
    providerEventId: `razorpay:${kind}:${entityId}`,
    reason: `Razorpay ${kind} webhook`,
    serverSecret: SECRET,
  };
  switch (kind) {
    case "payment.authorized":
      return await t.mutation(api.bookings.recordPaymentAuthorized, shared);
    case "payment.failed":
      return await t.mutation(api.bookings.markPaymentFailedByOrderId, shared);
    case "refund.created":
      return await t.mutation(api.bookings.markRefundedByPaymentId, {
        ...shared,
        orderId: orderless ? undefined : ORDER,
        refundAmount: amount,
        refundId: entityId,
      });
    default:
      return await t.mutation(api.bookings.confirmBookingByOrderId, {
        ...shared,
        paidAmount: amount ?? DUE,
        paidCurrency: "INR",
      });
  }
}

/** One webhook delivery. A throw here is a 500 there, which Razorpay delivers again. */
async function deliver(t: Harness, event: ProviderEvent) {
  const result = await applyEvent(t, event);
  await runScheduledFollowUps(t);
  return result;
}

async function runScheduledFollowUps(t: Harness) {
  vi.advanceTimersByTime(1);
  await t.finishInProgressScheduledFunctions();
}

function paymentEvent(
  kind: Exclude<ProviderEvent["kind"], "refund.created">,
  paymentId: string,
  amount = DUE
): ProviderEvent {
  return { amount, entityId: paymentId, kind, paymentId };
}

function refundEvent(paymentId: string, refundId: string, amount = DUE): ProviderEvent {
  return { amount, entityId: refundId, kind: "refund.created", paymentId };
}

/** The customer's browser returning from checkout, for the same payment the webhook reports. */
async function checkout(t: Harness, paymentId: string, paidAmount = DUE) {
  const result = await t.mutation(api.bookings.confirmBookingByOrderId, {
    orderId: ORDER,
    paidAmount,
    paidCurrency: "INR",
    paymentId,
    providerEventId: `checkout:payment.confirmed:${ORDER}:${paymentId}`,
    reason: "Checkout signature verified",
    serverSecret: SECRET,
    signature: "fixture-signature",
  });
  await runScheduledFollowUps(t);
  return result;
}

async function stateOf(t: Harness) {
  return await t.run(async (ctx) => ({
    booking: await ctx.db.query("bookings").first(),
    confirmationEmails: (await ctx.db.query("notificationEmailOutbox").collect()).filter((job) =>
      job.eventId.startsWith("booking_confirmation/")
    ).length,
    events: await ctx.db.query("bookingPaymentEvents").collect(),
    invoices: (await ctx.db.query("bookingInvoices").collect()).length,
    seats: (await ctx.db.query("trips").first())?.availableSeats,
  }));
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
  vi.stubGlobal("fetch", () => {
    throw new Error("Test forbids external requests");
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("a payment refunded before its capture is accepted", () => {
  test("sold out, refunded by staff, seat freed, capture retried: stays unconfirmed", async () => {
    const t = harness();
    await seed(t, 1);
    await deliver(t, paymentEvent("payment.captured", "pay_a"));
    await deliver(t, refundEvent("pay_a", "rfnd_1"));
    await setSeats(t, 5);
    await deliver(t, paymentEvent("payment.captured", "pay_a"));

    const state = await stateOf(t);
    expect(state.booking?.status).toBe("pending");
    expect(state.seats).toBe(5);
    expect(state.invoices + state.confirmationEmails).toBe(0);
    expect(shownCases(state)).toEqual([`pay_a seats_unavailable ${DUE}/${DUE}`]);
  });

  for (const authorizedFirst of [true, false]) {
    test(`full refund delivered before the capture${authorizedFirst ? ", after the authorization" : ""}: stays unconfirmed`, async () => {
      const t = harness();
      await seed(t, 5);
      if (authorizedFirst) {
        await deliver(t, paymentEvent("payment.authorized", "pay_a"));
      }
      await deliver(t, refundEvent("pay_a", "rfnd_1"));
      const refunded = { paymentRefunded: true, success: false };
      expect(await deliver(t, paymentEvent("payment.captured", "pay_a"))).toMatchObject(refunded);
      expect(await checkout(t, "pay_a")).toMatchObject(refunded);
      expect(await checkout(t, "pay_a")).toMatchObject({ ...refunded, duplicateEvent: true });

      const state = await stateOf(t);
      expect(state.booking?.status).toBe("pending");
      expect(state.seats).toBe(5);
      // Nothing is owed either way, so this is history, not a case.
      expect(casesFor(state, "pay_a")).toEqual([]);
      expect(state.events.map((event) => event.outcome)).toContain("refunded_before_capture");
    });
  }

  test("a refund that does not name its order still finds the held payment", async () => {
    const t = harness();
    await seed(t, 0);
    await deliver(t, paymentEvent("payment.captured", "pay_a"));
    await deliver(t, { ...refundEvent("pay_a", "rfnd_1"), orderless: true });
    expect(shownCases(await stateOf(t))).toEqual([`pay_a seats_unavailable ${DUE}/${DUE}`]);
  });

  test("a refund that finds no booking at all still stops a later capture", async () => {
    const t = harness();
    await seed(t, 5);
    const refund = { ...refundEvent("pay_a", "rfnd_1"), orderless: true };
    expect(await deliver(t, refund)).toEqual({
      message: "Booking not found for this payment event",
      success: false,
    });
    expect(await deliver(t, refund)).toEqual({ duplicateEvent: true });
    expect(await deliver(t, paymentEvent("payment.captured", "pay_a"))).toMatchObject({
      paymentRefunded: true,
      success: false,
    });
    expect((await stateOf(t)).booking?.status).toBe("pending");
  });

  test("a refund without an amount before the capture is held: nobody can say how much went back", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, { ...refundEvent("pay_a", "rfnd_1"), amount: undefined });
    await deliver(t, paymentEvent("payment.captured", "pay_a"));
    await checkout(t, "pay_a");

    const state = await stateOf(t);
    expect(state.booking?.status).toBe("pending");
    expect(state.seats).toBe(5);
    expect(shownCases(state)).toEqual([`pay_a partly_refunded 0/${DUE}`]);
  });

  test("two part refunds that add up to the payment count as a full refund", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, refundEvent("pay_a", "rfnd_1", DUE - 1));
    await deliver(t, refundEvent("pay_a", "rfnd_1", DUE - 1));
    await deliver(t, refundEvent("pay_a", "rfnd_2", 1));
    await deliver(t, paymentEvent("payment.captured", "pay_a"));

    const state = await stateOf(t);
    expect(state.booking?.status).toBe("pending");
    expect(casesFor(state, "pay_a")).toEqual([]);
  });

  test("a part refund before the capture is held for staff, not confirmed and not lost", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, refundEvent("pay_a", "rfnd_1", 100));
    await deliver(t, paymentEvent("payment.captured", "pay_a"));

    const state = await stateOf(t);
    expect(state.booking?.status).toBe("pending");
    expect(shownCases(state)).toEqual([`pay_a partly_refunded 100/${DUE}`]);
    expect(casesFor(state, "pay_a")).toEqual(["partly_refunded"]);
    expect(state.seats).toBe(5);
  });
});

describe("money taken with no booking to give for it", () => {
  test("sold out: the capture is recorded once per road, and a repeat says the same", async () => {
    const t = harness();
    await seed(t, 1);
    const held = { paymentHold: "seats_unavailable", success: false };
    expect(await deliver(t, paymentEvent("payment.captured", "pay_a"))).toMatchObject(held);
    expect(await deliver(t, paymentEvent("payment.captured", "pay_a"))).toMatchObject({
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
    await deliver(t, paymentEvent("payment.captured", "pay_a"));

    const state = await stateOf(t);
    expect(state.booking?.status).toBe("pending");
    expect(state.seats).toBe(5);
  });

  test("the trip no longer exists: recorded the same way", async () => {
    const t = harness();
    const { tripId } = await seed(t, 5);
    await t.run((ctx) => ctx.db.delete("trips", tripId));
    await deliver(t, paymentEvent("payment.captured", "pay_a"));
    expect(await checkout(t, "pay_a")).toMatchObject({ paymentHold: "trip_missing" });
    expect(casesFor(await stateOf(t), "pay_a")).toEqual(["trip_missing", "trip_missing"]);
  });

  test("a passing fault still throws, so Razorpay retries it, and records nothing", async () => {
    const t = harness();
    await seed(t, 5);
    vi.stubEnv("PAYMENT_MUTATION_SECRET", "rotated-elsewhere");
    await expect(deliver(t, paymentEvent("payment.captured", "pay_a"))).rejects.toThrow();
    expect((await stateOf(t)).events).toEqual([]);

    vi.stubEnv("PAYMENT_MUTATION_SECRET", SECRET);
    await deliver(t, paymentEvent("payment.captured", "pay_a"));
    expect((await stateOf(t)).booking?.status).toBe("confirmed");
  });
});

describe("two payments on one order", () => {
  test("a refund of the first does not block a true capture of the second", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, refundEvent("pay_a", "rfnd_1"));
    await deliver(t, paymentEvent("payment.captured", "pay_a"));
    await deliver(t, paymentEvent("payment.captured", "pay_b"));

    const state = await stateOf(t);
    expect(state.booking).toMatchObject({ razorpayPaymentId: "pay_b", status: "confirmed" });
    expect(state.seats).toBe(3);
  });

  test("a refund of the payment that did not pay leaves the booking confirmed, and is recorded", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, paymentEvent("payment.authorized", "pay_a"));
    await deliver(t, paymentEvent("payment.captured", "pay_b"));
    await deliver(t, refundEvent("pay_a", "rfnd_1"));

    const state = await stateOf(t);
    expect(state.booking).toMatchObject({ razorpayPaymentId: "pay_b", status: "confirmed" });
    expect(state.booking?.refundedAt).toBeUndefined();
    expect(state.events).toContainEqual(
      expect.objectContaining({ paymentId: "pay_a", refundAmount: DUE, transition: "refunded" })
    );
  });

  test("a second capture is a case, and still is after the first payment is refunded", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, paymentEvent("payment.captured", "pay_a"));
    expect(await deliver(t, paymentEvent("payment.captured", "pay_b"))).toMatchObject({
      alreadyConfirmed: true,
      paymentHold: "second_payment",
    });
    expect((await stateOf(t)).booking?.status).toBe("confirmed");
    await deliver(t, refundEvent("pay_a", "rfnd_1"));

    const state = await stateOf(t);
    expect(state.booking?.status).toBe("refunded");
    expect(shownCases(state)).toEqual([`pay_b second_payment 0/${DUE}`]);
    expect(casesFor(state, "pay_b")).toEqual(["second_payment"]);
  });

  test("a capture on a booking already refunded is a case, not a silent loss", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, paymentEvent("payment.captured", "pay_a"));
    await deliver(t, refundEvent("pay_a", "rfnd_1"));
    await deliver(t, paymentEvent("payment.captured", "pay_b"));

    const state = await stateOf(t);
    expect(state.booking?.status).toBe("refunded");
    expect(casesFor(state, "pay_b")).toEqual(["booking_refunded"]);
  });
});

describe("the cases a booking shows", () => {
  test("a held payment refunded in two parts closes on their sum", async () => {
    const t = harness();
    await seed(t, 0);
    await deliver(t, paymentEvent("payment.captured", "pay_a"));
    await deliver(t, refundEvent("pay_a", "rfnd_1", 100));
    expect(shownCases(await stateOf(t))).toEqual([`pay_a seats_unavailable 100/${DUE}`]);
    await deliver(t, refundEvent("pay_a", "rfnd_2", DUE - 100));
    expect(shownCases(await stateOf(t))).toEqual([`pay_a seats_unavailable ${DUE}/${DUE}`]);
  });

  test("a later payment that is held and refunded does not hide an earlier open one", async () => {
    const t = harness();
    await seed(t, 0);
    await deliver(t, paymentEvent("payment.captured", "pay_a"));
    await deliver(t, paymentEvent("payment.captured", "pay_b"));
    await deliver(t, refundEvent("pay_b", "rfnd_1"));
    expect(shownCases(await stateOf(t))).toEqual([
      `pay_a seats_unavailable 0/${DUE}`,
      `pay_b seats_unavailable ${DUE}/${DUE}`,
    ]);
  });

  test("wrong amounts are listed the same way, and one refunded in full reads closed", async () => {
    const t = harness();
    await seed(t, 5);
    await deliver(t, paymentEvent("payment.captured", "pay_a", 777));
    await checkout(t, "pay_a", 777);
    await deliver(t, paymentEvent("payment.captured", "pay_b", 5));
    await deliver(t, refundEvent("pay_b", "rfnd_1", 5));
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
        providerEventId: "razorpay:payment.captured:pay_old",
      },
    });
    await deliver(t, paymentEvent("payment.captured", "pay_a"));
    await deliver(t, refundEvent("pay_old", "rfnd_1", 777));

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
      previous.then(() => deliver(t, paymentEvent("payment.captured", paymentId)));
    await payments.slice(0, 20).reduce(capture, Promise.resolve());
    await deliver(t, refundEvent("pay_3", "rfnd_1"));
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
    expect(await deliver(t, paymentEvent("payment.captured", "pay_a"))).toEqual(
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
    await deliver(t, paymentEvent("payment.captured", "pay_a"));
    await deliver(t, paymentEvent("payment.captured", "pay_b"));
    expect(shownCases(await stateOf(t))).toEqual([`pay_b second_payment 0/${DUE}`]);
  });

  test("a full refund on its order marks it refunded, and a later capture is no new case", async () => {
    const t = harness();
    await seedOldBooking(t);
    await deliver(t, refundEvent("pay_a", "rfnd_1"));
    expect((await stateOf(t)).booking).toMatchObject({
      razorpayPaymentId: "pay_a",
      refundAmount: DUE,
      refundReference: "rfnd_1",
      status: "refunded",
    });
    await deliver(t, paymentEvent("payment.captured", "pay_a"));
    const state = await stateOf(t);
    expect(state.booking?.status).toBe("refunded");
    expect(shownCases(state)).toEqual([]);
  });

  test("already refunded there: a repeated capture is no new case", async () => {
    const t = harness();
    await seedOldBooking(t, "refunded");
    await deliver(t, paymentEvent("payment.captured", "pay_a"));
    const state = await stateOf(t);
    expect(state.booking?.status).toBe("refunded");
    expect(shownCases(state)).toEqual([]);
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

type Step =
  | { amount: number; kind: "checkout"; paymentId: string }
  | { event: ProviderEvent; kind: "event" }
  | { kind: "seats"; seats: number };

interface GeneratedPayment {
  paid: number;
  paymentId: string;
  /** Refund amounts as sent; undefined when the provider names none. */
  refunds: Array<number | undefined>;
}

function randomPayment(pick: (limit: number) => number, paymentId: string): GeneratedPayment {
  const paid = pick(4) === 0 ? 777 : DUE;
  const refunds = [[], [], [paid], [100], [paid - 100, 100], [undefined]][pick(6)] ?? [];
  return { paid, paymentId, refunds };
}

function paymentSteps(
  pick: (limit: number) => number,
  { paid, paymentId, refunds }: GeneratedPayment,
  oldSite: boolean
) {
  const steps: Step[] = [
    { event: paymentEvent("payment.captured", paymentId, paid), kind: "event" },
  ];
  if (pick(2) === 0) {
    steps.push({ amount: paid, kind: "checkout", paymentId });
  }
  for (const kind of ["payment.authorized", "payment.failed"] as const) {
    if (pick(3) === 0) {
      steps.push({ event: paymentEvent(kind, paymentId), kind: "event" });
    }
  }
  for (const [index, amount] of refunds.entries()) {
    const refund = { ...refundEvent(paymentId, `rfnd_${paymentId}_${index}`), amount };
    // Without a payment id on the booking, a refund that names no order cannot be placed.
    steps.push({ event: { ...refund, orderless: !oldSite && pick(4) === 0 }, kind: "event" });
  }
  return steps;
}

/** At-least-once delivery: some steps happen again. Then any order at all. */
function repeatAndShuffle(pick: (limit: number) => number, steps: Step[]) {
  return [...steps, ...steps.filter(() => pick(3) === 0)]
    .map((step) => ({ rank: pick(1_000_000), step }))
    .sort((left, right) => left.rank - right.rank)
    .map(({ step }) => step);
}

/** Checks one payment against what was sent for it, and names what it became. */
function checkPayment(state: State, payerId: string | undefined, payment: GeneratedPayment) {
  const { paid, paymentId, refunds } = payment;
  const refunded = refunds.reduce<number>((sum, amount) => sum + (amount ?? 0), 0);
  const shown = (state.booking?.paymentCases ?? []).filter(
    (entry) => entry.paymentId === paymentId
  );
  if (paymentId === payerId) {
    expect(shown, `${paymentId} paid the booking and is a case too`).toEqual([]);
    if (state.booking?.status === "confirmed") {
      expect(refunds, `${paymentId} was refunded and its booking is confirmed`).toEqual([]);
    }
    return "payer";
  }
  if (refunded < paid) {
    expect(shown, `${paymentId} was taken and shows no open case`).toEqual([
      expect.objectContaining({ paidAmount: paid, refundedAmount: refunded }),
    ]);
    expect(casesFor(state, paymentId).length).toBeGreaterThan(0);
    return "open";
  }
  expect(shown.length).toBeLessThanOrEqual(1);
  for (const entry of shown) {
    expect(entry.refundedAmount, `${paymentId} went back and reads open`).toBe(refunded);
  }
  return "closed";
}

async function runGeneratedOrder(seedNumber: number) {
  const pick = randomFrom(seedNumber);
  const oldSite = pick(4) === 0;
  const payments = ["pay_a", "pay_b"]
    .slice(0, 1 + pick(2))
    .map((paymentId) => randomPayment(pick, paymentId));
  const steps = repeatAndShuffle(pick, [
    { kind: "seats", seats: pick(3) },
    { kind: "seats", seats: TRAVELERS + pick(4) },
    ...payments.flatMap((payment) => paymentSteps(pick, payment, oldSite)),
  ]);
  const t = harness();
  let expectedSeats = pick(6);
  await seed(t, expectedSeats);
  if (oldSite) {
    await patchBooking(t, { status: "confirmed" });
  }
  let takenOnce = false;

  const applyStep = async (step: Step) => {
    if (step.kind === "seats") {
      await setSeats(t, step.seats);
      expectedSeats = step.seats;
      return;
    }
    // Every one of these events has an answer: a throw would fail the run.
    if (step.kind === "checkout") {
      await checkout(t, step.paymentId, step.amount);
    } else {
      await deliver(t, step.event);
    }
    const { booking, seats } = await stateOf(t);
    if (!takenOnce && booking?.confirmedAt) {
      takenOnce = true;
      expectedSeats -= TRAVELERS;
    }
    // Seats move exactly once, by exactly the travellers, and only for a confirmation.
    expect(seats).toBe(expectedSeats);
    expect(seats).toBeGreaterThanOrEqual(0);
  };
  await steps.reduce((previous, step) => previous.then(() => applyStep(step)), Promise.resolve());

  const state = await stateOf(t);
  const payerId =
    oldSite || state.booking?.confirmedAt ? state.booking?.razorpayPaymentId : undefined;
  const outcomes = payments.map((payment) => checkPayment(state, payerId, payment));
  if (state.booking?.confirmedAt) {
    expect(payments.find((payment) => payment.paymentId === payerId)?.paid).toBe(DUE);
  }
  expect(state.invoices).toBeLessThanOrEqual(1);
  expect(state.confirmationEmails).toBeLessThanOrEqual(1);
  return {
    "a booking from the old site": oldSite,
    "a closed case": outcomes.includes("closed") && shownCases(state).length > 0,
    "a refund without an amount": payments.some(({ refunds }) => refunds.includes(undefined)),
    "a wrong amount": payments.some(({ paid }) => paid !== DUE),
    "two cases on one booking": shownCases(state).length === 2,
  };
}

describe("any order of events", () => {
  test("keeps the money rule, the cases, the seats, one invoice and one confirmation email", async () => {
    const failures: string[] = [];
    const seen = new Map<string, number>();
    await Array.from({ length: 400 }, (_, index) => index + 1).reduce(
      (previous, seedNumber) =>
        previous.then(async () => {
          try {
            for (const [situation, met] of Object.entries(await runGeneratedOrder(seedNumber))) {
              seen.set(situation, (seen.get(situation) ?? 0) + Number(met));
            }
          } catch (cause) {
            const message = cause instanceof Error ? cause.message.split("\n")[0] : String(cause);
            failures.push(`seed ${seedNumber}: ${message}`);
          }
        }),
      Promise.resolve()
    );
    expect(failures).toEqual([]);
    // The random orders really reach the situations they are here for.
    expect([...seen].filter(([, times]) => times < 10)).toEqual([]);
  }, 120_000);
});
