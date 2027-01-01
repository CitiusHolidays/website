// biome-ignore-all lint/performance/noAwaitInLoops: each page starts where the last one ended.
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import type { FunctionReturnType } from "convex/server";
import { convexTest } from "convex-test";
import { vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { ALL_ROLES, type StaffRole } from "./lib/rolePolicy";

/**
 * A made-up company for the tests of Payment review. Payments are recorded through the mutations
 * that Cashfree's signed notices reach, and no provider is called.
 */

const MAX_PAGES = 1000;
export const NOW = Date.parse("2026-12-31T06:00:00Z");
export const HOUR = 60 * 60 * 1000;
export const SECRET = "synthetic-payment-secret";
const ISSUER = "https://payment-review.test";
export const DUE = 12_500_000;
const CONTROL = "payments.payment_review" as const;

function harness(functions: typeof modules) {
  const t = convexTest({ modules: functions, schema, transactionLimits: true });
  rateLimiterTest.register(t, "rateLimiter");
  return t;
}
type Harness = ReturnType<typeof harness>;

/** For each test: a fixed time, the made-up secret, and no error lines in the output. */
export function setUpPayments() {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("PAYMENT_MUTATION_SECRET", SECRET);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
}
export function tearDownPayments() {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
}

const at = { createdAt: NOW, updatedAt: NOW };

export async function setSwitch(t: Harness, state: "disabled" | "enabled") {
  await t.run(async (ctx) => {
    const row = await ctx.db
      .query("operationalControlStates")
      .withIndex("by_key", (q) => q.eq("key", CONTROL))
      .first();
    if (row) {
      await ctx.db.patch("operationalControlStates", row._id, { state });
      return;
    }
    await ctx.db.insert("operationalControlPlaneState", {
      activatedAt: NOW,
      activatedBy: "synthetic",
      activatedByName: "Synthetic",
      key: "global",
      reason: "Synthetic",
      revision: 1,
    });
    await ctx.db.insert("operationalControlStates", {
      key: CONTROL,
      reason: "Synthetic",
      revision: 1,
      state,
      updatedAt: NOW,
      updatedBy: "synthetic",
      updatedByName: "Synthetic",
    });
  });
}

/** One person in each role, an MICE and a Cement Job Card with an invoice each, and a booked trip. */
export async function company({ functions = modules, on = true } = {}) {
  const t = harness(functions);
  const ids = await t.run(async (ctx) => {
    await Promise.all(
      ALL_ROLES.map(async (role) => {
        const authUserId = `${ISSUER}|${role}`;
        const email = `${role.replaceAll(" ", "-").toLowerCase()}@example.invalid`;
        await ctx.db.insert("authIdentityLinks", {
          ...at,
          canonicalAuthUserId: authUserId,
          legacyAuthUserId: role,
          status: "linked",
        });
        await ctx.db.insert("staffUsers", {
          ...at,
          active: true,
          authUserId,
          email,
          emailNormalized: email,
          name: `Made-up ${role}`,
          roles: [role],
        });
      })
    );
    const job = async (code: string, queryType: "Cement" | "MICE") => {
      const queryId = await ctx.db.insert("queries", {
        ...at,
        clientName: `Client ${code}`,
        contractingStatus: "Order Confirmed",
        createdBy: "someone",
        paxCount: 2,
        queryCode: `Q-${code}`,
        queryType,
        salesStatus: "Order Confirmed",
        travelType: "Domestic Travel",
      });
      const jobCardId = await ctx.db.insert("jobCards", {
        ...at,
        clientName: `Client ${code}`,
        confirmedPax: 2,
        createdBy: "someone",
        jobCode: `JC-${code}`,
        queryId,
        status: "Open",
      });
      const invoiceId = await ctx.db.insert("invoices", {
        ...at,
        balanceAmount: 1000,
        createdBy: "someone",
        expectedAmount: 1000,
        hasOutstandingBalance: true,
        invoiceNumber: `INV-${code}`,
        jobCardId,
        receivedAmount: 0,
        status: "Generated",
      });
      const linkId = `cit_${code}`;
      const link = await ctx.db.insert("paymentLinks", {
        ...at,
        amountMinor: 100_000,
        clientRequestId: `request-${code}`,
        createAttempts: 1,
        createdByName: "Made-up Finance",
        customerName: "Asha Example",
        expiresAt: NOW + 24 * HOUR,
        idempotencyKey: `key-${code}`,
        invoiceId,
        jobCardId,
        lastAttemptAt: NOW,
        linkId,
        notifyEmail: false,
        notifySms: false,
        phoneEnding: "0001",
        purpose: "Balance",
        receivedMinor: 0,
        refundedMinor: 0,
        status: "active",
        url: "https://payments.example/link",
      });
      return { invoiceId, link, linkId };
    };
    const tripId = await ctx.db.insert("trips", {
      ...at,
      availableSeats: 2,
      endDate: "2027-01-18",
      isActive: true,
      name: "Fixture Yatra",
      priceInr: DUE,
      priceUsd: 1,
      slug: "fixture-yatra",
      startDate: "2027-01-10",
      totalSeats: 10,
    });
    await ctx.db.insert("bookings", {
      ...at,
      currency: "INR",
      razorpayOrderId: "cit_bk_1",
      razorpayPaymentId: "",
      status: "pending",
      totalAmount: DUE,
      travelers: 2,
      tripId,
      userId: "made-up-customer",
    });
    return { cement: await job("cement", "Cement"), mice: await job("mice", "MICE") };
  });
  if (on) {
    await setSwitch(t, "enabled");
  }
  const as = (role: StaffRole) =>
    t.withIdentity({
      email: `${role.replaceAll(" ", "-").toLowerCase()}@example.invalid`,
      issuer: ISSUER,
      subject: role,
      tokenIdentifier: `${ISSUER}|${role}`,
    });
  type Page = FunctionReturnType<typeof api.crm.paymentReview.list>;
  /** The mark each person last saw on a row, as in the tab they have open. */
  const seen = new Map<string, Id<"paymentReviewChecks">>();
  /** Page after page to the end, as the page itself reads it. */
  const list = async (role: StaffRole = "Finance") => {
    const rows = new Map<string, Page["rows"][number]>();
    let cursor: Page["next"] = null;
    let isOn = true;
    let pages = 0;
    do {
      const page: Page = await as(role).query(api.crm.paymentReview.list, { cursor });
      for (const row of page.rows) {
        rows.set(row.id, row);
      }
      cursor = page.next;
      isOn = page.on;
      pages += 1;
    } while (cursor && pages < MAX_PAGES);
    for (const { checked, id } of rows.values()) {
      if (checked) {
        seen.set(`${role} ${id}`, checked.checkId);
      }
    }
    return { complete: cursor === null, on: isOn, rows: [...rows.values()] };
  };
  /** What the ten-minute job does until it has caught up. */
  const runJob = async () => {
    const places = () =>
      t.run(async (ctx) =>
        JSON.stringify(
          (await ctx.db.query("paymentReviewProgress").collect()).map(({ lists }) => lists)
        )
      );
    let before: string | undefined;
    let after = await places();
    do {
      before = after;
      await t.mutation(internal.crm.paymentReviewJob.run, { goesOn: true });
      after = await places();
    } while (after !== before);
  };
  /** Lets this much time pass, with everything that was to run in it. */
  const later = async (time: number) => {
    vi.advanceTimersByTime(time);
    await t.finishInProgressScheduledFunctions();
  };
  const event = (body: typeof api.crm.paymentLinkEvents.recordCashfreeLinkEvent._args.event) =>
    t.mutation(api.crm.paymentLinkEvents.recordCashfreeLinkEvent, {
      event: body,
      serverSecret: SECRET,
    });
  const pay = (linkId: string | undefined, amountMinor: number, id = "p1", currency = "INR") =>
    event({
      amountMinor,
      currency,
      kind: "payment",
      linkId,
      orderId: `order-${id}`,
      paymentId: id,
    });
  const refund = (amountMinor: number, paymentId: string, refundId = `refund-${paymentId}`) =>
    event({ amountMinor, automatic: false, kind: "refund", paymentId, refundId });
  const book = (paidAmount: number, paymentId = "b1") =>
    t.mutation(api.bookings.confirmBookingByOrderId, {
      orderId: "cit_bk_1",
      paidAmount,
      paidCurrency: "INR",
      paymentId,
      providerEventId: `event-${paymentId}`,
      reason: "Payment",
      serverSecret: SECRET,
    });
  const mark = async (id: string, role: StaffRole = "Finance", reason = "Settled by phone") => {
    const answer = await as(role).mutation(api.crm.paymentReview.markChecked, { id, reason });
    await list(role);
    return answer;
  };
  /** From this person's own tab: it names the mark they last saw. */
  const undo = async (id: string, role: StaffRole = "Finance") => {
    if (!seen.has(`${role} ${id}`)) {
      await list(role);
    }
    const checkId = seen.get(`${role} ${id}`);
    return checkId
      ? await as(role).mutation(api.crm.paymentReview.undoCheck, { checkId, id })
      : { undone: false };
  };
  const waiting = async (role: StaffRole = "Finance") => {
    const open = new Set<string>();
    let cursor: Page["next"] = null;
    let pages = 0;
    do {
      const page: FunctionReturnType<typeof api.crm.paymentReview.waiting> = await as(role).query(
        api.crm.paymentReview.waiting,
        { cursor }
      );
      for (const id of page.ids) {
        open.add(id);
      }
      cursor = page.next;
      pages += 1;
    } while (cursor && pages < MAX_PAGES);
    return { complete: cursor === null, total: open.size };
  };
  return { ...ids, as, book, event, later, list, mark, pay, refund, runJob, t, undo, waiting };
}
export type Company = Awaited<ReturnType<typeof company>>;

export const kinds = ({ rows }: { rows: { kind: string }[] }) =>
  rows.map(({ kind }) => kind).sort((one, other) => one.localeCompare(other));
