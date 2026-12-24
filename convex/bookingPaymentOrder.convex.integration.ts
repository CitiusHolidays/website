import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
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
  amount: number;
  /** The payment id, or the refund id for a refund. */
  entityId: string;
  kind: "payment.authorized" | "payment.captured" | "payment.failed" | "refund.created";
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

async function applyEvent(t: Harness, { amount, entityId, kind, paymentId }: ProviderEvent) {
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
        refundAmount: amount,
        refundId: entityId,
      });
    default:
      return await t.mutation(api.bookings.confirmBookingByOrderId, {
        ...shared,
        paidAmount: amount,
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
  paymentId: string
): ProviderEvent {
  return { amount: DUE, entityId: paymentId, kind, paymentId };
}

function refundEvent(paymentId: string, refundId: string, amount = DUE): ProviderEvent {
  return { amount, entityId: refundId, kind: "refund.created", paymentId };
}

/** The customer's browser returning from checkout, for the same payment the webhook reports. */
async function checkout(t: Harness, paymentId: string) {
  const result = await t.mutation(api.bookings.confirmBookingByOrderId, {
    orderId: ORDER,
    paidAmount: DUE,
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

function casesFor(state: Awaited<ReturnType<typeof stateOf>>, paymentId: string) {
  return state.events.flatMap((event) =>
    event.paymentId === paymentId && CASES.has(event.outcome) ? [event.outcome] : []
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
    expect(state.booking?.paymentHold).toMatchObject({
      paidAmount: DUE,
      paymentId: "pay_a",
      reason: "seats_unavailable",
      refundedAmount: DUE,
    });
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
    await t.mutation(api.bookings.markRefundedByPaymentId, {
      paymentId: "pay_a",
      providerEventId: "razorpay:refund.created:rfnd_1",
      reason: "Razorpay refund.created webhook",
      refundAmount: DUE,
      refundId: "rfnd_1",
      serverSecret: SECRET,
    });
    expect((await stateOf(t)).booking?.paymentHold?.refundedAmount).toBe(DUE);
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
    expect(state.booking).toMatchObject({
      paymentHold: { paymentId: "pay_a", reason: "partly_refunded", refundedAmount: 100 },
      status: "pending",
    });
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
    expect(state.booking).toMatchObject({
      paymentHold: { paidAmount: DUE, paymentId: "pay_a", reason: "seats_unavailable" },
      status: "pending",
    });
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
    expect(state.booking).toMatchObject({
      paymentHold: { paymentId: "pay_b", reason: "second_payment" },
      status: "refunded",
    });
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

/** A small repeatable generator (Lehmer), so that a failing run can be replayed by its seed. */
function randomFrom(seedNumber: number) {
  let state = (seedNumber * 7919 + 1) % 2_147_483_647;
  return (limit: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % limit;
  };
}

type Step =
  | { kind: "checkout"; paymentId: string }
  | { event: ProviderEvent; kind: "event" }
  | { kind: "seats"; seats: number };

function randomSteps(pick: (limit: number) => number) {
  const paymentIds = pick(2) === 0 ? ["pay_a"] : ["pay_a", "pay_b"];
  const refunded = new Map<string, number>();
  const steps: Step[] = [
    { kind: "seats", seats: pick(3) },
    { kind: "seats", seats: TRAVELERS + pick(4) },
  ];
  for (const paymentId of paymentIds) {
    steps.push({ event: paymentEvent("payment.captured", paymentId), kind: "event" });
    if (pick(2) === 0) {
      steps.push({ kind: "checkout", paymentId });
    }
    for (const kind of ["payment.authorized", "payment.failed"] as const) {
      if (pick(3) === 0) {
        steps.push({ event: paymentEvent(kind, paymentId), kind: "event" });
      }
    }
    const refund = pick(4);
    const amounts = [[], [DUE], [100], [DUE - 100, 100]][refund] ?? [];
    refunded.set(
      paymentId,
      amounts.reduce((sum, amount) => sum + amount, 0)
    );
    for (const [index, amount] of amounts.entries()) {
      steps.push({
        event: refundEvent(paymentId, `rfnd_${paymentId}_${index}`, amount),
        kind: "event",
      });
    }
  }
  // At-least-once delivery: some steps happen again. Then any order at all.
  const repeated = steps.filter(() => pick(3) === 0);
  const shuffled = [...steps, ...repeated]
    .map((step) => ({ rank: pick(1_000_000), step }))
    .sort((left, right) => left.rank - right.rank)
    .map(({ step }) => step);
  return { paymentIds, refunded, steps: shuffled };
}

async function runGeneratedOrder(seedNumber: number) {
  const pick = randomFrom(seedNumber);
  const { paymentIds, refunded, steps } = randomSteps(pick);
  const t = harness();
  await seed(t, pick(6));
  let expectedSeats = (await stateOf(t)).seats ?? 0;
  let takenOnce = false;
  const retry: ProviderEvent[] = [];

  const applyStep = async (step: Step) => {
    if (step.kind === "seats") {
      await setSeats(t, step.seats);
      expectedSeats = step.seats;
      return;
    }
    if (step.kind === "checkout") {
      await checkout(t, step.paymentId);
    } else {
      await deliver(t, step.event).catch(() => retry.push(step.event));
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
  await setSeats(t, 9);
  expectedSeats = 9;
  await [...retry].reduce(
    (previous, event) => previous.then(() => applyStep({ event, kind: "event" })),
    Promise.resolve()
  );

  const state = await stateOf(t);
  const paidBy = state.booking?.confirmedAt ? state.booking.razorpayPaymentId : undefined;
  if (state.booking?.status === "confirmed") {
    expect(refunded.get(paidBy ?? "")).toBe(0);
  }
  for (const paymentId of paymentIds) {
    const settled =
      paidBy === paymentId ||
      refunded.get(paymentId) === DUE ||
      casesFor(state, paymentId).length > 0;
    expect(settled, `${paymentId} was taken and left no trace`).toBe(true);
  }
  expect(state.invoices).toBeLessThanOrEqual(1);
  expect(state.confirmationEmails).toBeLessThanOrEqual(1);
}

describe("any order of events", () => {
  test("keeps the money rule, the seats, one invoice and one confirmation email", async () => {
    const failures: string[] = [];
    await Array.from({ length: 250 }, (_, index) => index + 1).reduce(
      (previous, seedNumber) =>
        previous.then(async () => {
          try {
            await runGeneratedOrder(seedNumber);
          } catch (cause) {
            const message = cause instanceof Error ? cause.message.split("\n")[0] : String(cause);
            failures.push(`seed ${seedNumber}: ${message}`);
          }
        }),
      Promise.resolve()
    );
    expect(failures).toEqual([]);
  }, 120_000);
});
