import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { ALL_ROLES, PERMISSIONS, ROLE_PERMISSIONS, type StaffRole } from "./lib/rolePolicy";

/**
 * Payments that do not match (F107), recorded through the mutations that Cashfree's signed notices
 * reach. Everything here is made up, and no provider is called.
 */

const NOW = Date.parse("2026-12-31T06:00:00Z");
const HOUR = 60 * 60 * 1000;
const SECRET = "synthetic-payment-secret";
const ISSUER = "https://payment-review.test";
const DUE = 12_500_000;
const CONTROL = "payments.payment_review" as const;

function harness() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  rateLimiterTest.register(t, "rateLimiter");
  return t;
}
type Harness = ReturnType<typeof harness>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("PAYMENT_MUTATION_SECRET", SECRET);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const at = { createdAt: NOW, updatedAt: NOW };

async function setSwitch(t: Harness, state: "disabled" | "enabled") {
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
async function company({ on = true } = {}) {
  const t = harness();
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
  const list = (role: StaffRole = "Finance") => as(role).query(api.crm.paymentReview.list, {});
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
  const mark = (id: string, role: StaffRole = "Finance", reason = "Settled by phone") =>
    as(role).mutation(api.crm.paymentReview.markChecked, { id, reason });
  const undo = (id: string, role: StaffRole = "Finance") =>
    as(role).mutation(api.crm.paymentReview.undoCheck, { id });
  const waiting = (role: StaffRole = "Finance") =>
    as(role).query(api.crm.paymentReview.waiting, {});
  return { ...ids, as, book, event, list, mark, pay, refund, t, undo, waiting };
}

const kinds = ({ rows }: { rows: { kind: string }[] }) =>
  rows.map(({ kind }) => kind).sort((one, other) => one.localeCompare(other));

test("payments that match are not in it", async () => {
  const c = await company();
  await c.pay(c.mice.linkId, 100_000);
  await c.book(DUE);
  expect(await c.list()).toEqual({ complete: true, on: true, rows: [] });
  expect(await c.waiting()).toEqual({ complete: true, total: 0 });
});

describe("website bookings", () => {
  test("a wrong amount is there with what was asked and paid, and goes when it is refunded", async () => {
    const c = await company();
    await c.book(DUE - 100);
    const { rows } = await c.list();
    expect(rows).toMatchObject([
      {
        amountMinor: DUE - 100,
        canCheck: true,
        checked: null,
        currency: "INR",
        expectedMinor: DUE,
        invoiceId: null,
        kind: "booking_amount",
        paymentId: "b1",
        refundedMinor: 0,
        subject: "Fixture Yatra",
      },
    ]);
    const back = (refundAmount: number, refundId: string) =>
      c.t.mutation(api.bookings.markRefundedByPaymentId, {
        orderId: "cit_bk_1",
        paymentId: "b1",
        reason: "Refund",
        refundAmount,
        refundId,
        serverSecret: SECRET,
      });
    await back(100, "r1");
    expect((await c.list()).rows).toMatchObject([{ refundedMinor: 100 }]);
    await back(DUE - 200, "r2");
    expect((await c.list()).rows).toEqual([]);
  });

  test("a second payment and one without a seat each have their own words", async () => {
    const c = await company();
    await c.book(DUE, "b1");
    await c.book(DUE, "b2");
    expect(kinds(await c.list())).toEqual(["booking_paid_twice"]);
    const full = await company();
    await full.t.run(async (ctx) => {
      const trip = await ctx.db.query("trips").first();
      if (trip) {
        await ctx.db.patch("trips", trip._id, { availableSeats: 0 });
      }
    });
    await full.book(DUE);
    expect(kinds(await full.list())).toEqual(["booking_no_seat"]);
  });
});

describe("payment links and invoices", () => {
  test("money for a link nobody here knows, until it is refunded in full", async () => {
    const c = await company();
    await c.pay("someone-elses-link", 5000);
    await c.event({
      amountMinor: 5000,
      kind: "link_order",
      linkId: "someone-elses-link",
      orderId: "order-p1",
    });
    expect((await c.list()).rows).toMatchObject([
      { amountMinor: 5000, invoiceId: null, kind: "unknown_payment", paymentId: "p1" },
    ]);
    await c.refund(2000, "p1", "r1");
    expect((await c.list()).rows).toMatchObject([{ refundedMinor: 2000 }]);
    await c.refund(3000, "p1", "r2");
    expect((await c.list()).rows).toEqual([]);
  });

  test("money that turns out to be for a link of ours leaves the list", async () => {
    const c = await company();
    await c.pay(undefined, 100_000);
    expect(kinds(await c.list())).toEqual(["unknown_payment"]);
    await c.pay(c.mice.linkId, 100_000);
    expect((await c.list()).rows).toEqual([]);
  });

  test("a payment that is not in rupees is on no invoice", async () => {
    const c = await company();
    await c.pay(c.mice.linkId, 9900, "usd", "USD");
    expect((await c.list()).rows).toMatchObject([
      { currency: "USD", invoiceId: c.mice.invoiceId, kind: "other_currency", subject: "INV-mice" },
    ]);
  });

  test("more received than the invoice asks for, once however many links brought it", async () => {
    const c = await company();
    await c.pay(c.mice.linkId, 100_000);
    await c.pay(c.mice.linkId, 50_000, "p2");
    expect((await c.list()).rows).toMatchObject([
      {
        amountMinor: 150_000,
        expectedMinor: 100_000,
        invoiceId: c.mice.invoiceId,
        kind: "invoice_overpaid",
      },
    ]);
  });

  test("a refund that did not fit, a deleted invoice, and a link past its end", async () => {
    const c = await company();
    await c.pay(c.mice.linkId, 100_000);
    await c.as("Finance").mutation(api.crm.finance.updateInvoice, {
      invoiceId: c.mice.invoiceId,
      receivedAmount: 400,
    });
    await c.refund(100_000, "p1");
    expect((await c.list()).rows).toMatchObject([
      { amountMinor: 60_000, kind: "refund_not_applied" },
    ]);
    await c.pay(c.cement.linkId, 70_000, "p9");
    await c.t.run((ctx) => ctx.db.delete("invoices", c.cement.invoiceId));
    expect(kinds(await c.list())).toEqual(["invoice_gone", "refund_not_applied"]);
    const late = await company();
    vi.setSystemTime(NOW + 25 * HOUR);
    const { rows } = await late.list();
    expect(rows.map(({ canCheck, kind }) => [canCheck, kind])).toEqual([
      [false, "link_not_checked"],
      [false, "link_not_checked"],
    ]);
    await expect(late.mark(rows[0].id)).rejects.toThrow("FORBIDDEN");
  });
});

describe("marking one as checked", () => {
  test("takes a reason and a name, moves no money, can be undone, and the first one stands", async () => {
    const c = await company();
    await c.pay(c.mice.linkId, 100_000);
    await c.pay(c.mice.linkId, 50_000, "p2");
    const [{ id }] = (await c.list()).rows;
    const money = () =>
      c.t.run(async (ctx) => [
        await ctx.db.query("invoices").collect(),
        await ctx.db.query("paymentLinks").collect(),
        await ctx.db.query("bookings").collect(),
      ]);
    const before = await money();
    await expect(c.mark(id, "Finance", " a ")).rejects.toThrow("reason");
    expect(await c.waiting()).toEqual({ complete: true, total: 1 });
    await c.mark(id);
    await c.mark(id, "Accounts", "Another reason");
    expect((await c.list("Accounts")).rows).toMatchObject([
      { checked: { by: "Made-up Finance", reason: "Settled by phone" } },
    ]);
    expect(await c.waiting()).toEqual({ complete: true, total: 0 });
    await c.undo(id, "Accounts");
    await c.undo(id);
    expect((await c.list()).rows).toMatchObject([{ checked: null }]);
    expect(await money()).toEqual(before);
    const kept = await c.t.run((ctx) => ctx.db.query("paymentReviewChecks").collect());
    expect(kept).toMatchObject([
      { checkedByName: "Made-up Finance", undoneByName: "Made-up Accounts" },
    ]);
  });

  test("another amount is a new row", async () => {
    const c = await company();
    await c.pay(c.mice.linkId, 100_000);
    await c.pay(c.mice.linkId, 50_000, "p2");
    const [{ id }] = (await c.list()).rows;
    await c.mark(id);
    await c.pay(c.mice.linkId, 1000, "p3");
    expect((await c.list()).rows).toMatchObject([{ amountMinor: 151_000, checked: null }]);
    await expect(c.mark(id)).rejects.toThrow("changed or is settled");
  });

  test("sends nothing: no notification and no email", async () => {
    const c = await company();
    await c.book(DUE - 100);
    const [{ id }] = (await c.list()).rows;
    const told = () =>
      c.t.run(async (ctx) => [
        (await ctx.db.query("notifications").collect()).length,
        (await ctx.db.query("notificationEmailOutbox").collect()).length,
      ]);
    const before = await told();
    await c.mark(id);
    await c.undo(id);
    expect(await told()).toEqual(before);
  });
});

describe("who may", () => {
  const holds = (role: StaffRole, permission: string) =>
    ROLE_PERMISSIONS[role].some((one) => one === permission);

  test.each(ALL_ROLES)("%s sees and marks what they may on the invoice", async (role) => {
    const c = await company();
    await c.book(DUE - 100);
    await c.pay(c.mice.linkId, 150_000);
    await c.pay(c.cement.linkId, 150_000, "p2");
    await c.pay("someone-elses-link", 5000, "p3");
    const all = (await c.list("Directors")).rows;
    expect(all).toHaveLength(4);
    if (!holds(role, PERMISSIONS.VIEW_FINANCE)) {
      await expect(c.list(role)).rejects.toThrow("FORBIDDEN");
      expect(await c.as(role).query(api.crm.paymentReview.isOpen, {})).toBe(false);
      await expect(c.mark(all[0].id, role)).rejects.toThrow("FORBIDDEN");
      return;
    }
    const { rows } = await c.list(role);
    const seen = new Set(rows.map(({ id }) => id));
    const invoices = await c.as(role).query(api.crm.finance.listInvoices, {
      paginationOpts: { cursor: null, numItems: 20 },
    });
    const readable = new Set(invoices.page.map((row) => String(row.id)));
    const wholeCompany = holds(role, PERMISSIONS.MANAGE_FINANCE);
    for (const row of all) {
      expect(seen.has(row.id), row.kind).toBe(
        row.invoiceId ? readable.has(String(row.invoiceId)) : wholeCompany
      );
      const mine = rows.find(({ id }) => id === row.id);
      if (mine?.canCheck) {
        await c.mark(row.id, role);
      } else {
        await expect(c.mark(row.id, role)).rejects.toThrow();
      }
    }
    if (!holds(role, PERMISSIONS.MANAGE_FINANCE)) {
      expect(rows.some(({ canCheck }) => canCheck)).toBe(false);
      await expect(c.waiting(role)).rejects.toThrow("FORBIDDEN");
    }
  });
});

test("off until an Admin switches it on: no page, no line, and no mark", async () => {
  const c = await company({ on: false });
  await c.book(DUE - 100);
  expect(await c.as("Finance").query(api.crm.paymentReview.isOpen, {})).toBe(false);
  expect(await c.list()).toEqual({ complete: true, on: false, rows: [] });
  expect(await c.waiting()).toEqual({ complete: true, total: 0 });
  await expect(c.mark("booking:any")).rejects.toThrow("switched off");
  await setSwitch(c.t, "enabled");
  expect(await c.as("Finance").query(api.crm.paymentReview.isOpen, {})).toBe(true);
  expect((await c.list()).rows).toHaveLength(1);
});

test("a busy company stays inside what one read may do, and says that there is more", async () => {
  const c = await company();
  await c.t.run(async (ctx) => {
    const link = await ctx.db.get("paymentLinks", c.mice.link);
    if (!link) {
      throw new Error("The fixture has no link");
    }
    const { _creationTime, _id, ...copy }: Doc<"paymentLinks"> = link;
    for (let index = 0; index < 120; index += 1) {
      const linkId = `cit_busy_${index}`;
      await ctx.db.insert("paymentLinks", {
        ...copy,
        clientRequestId: linkId,
        linkId,
        receivedMinor: 100,
        status: index % 2 ? "paid" : "part_refunded",
        unappliedRefundMinor: 1 + index,
      });
      for (const kind of ["payment", "link_order"] as const) {
        await ctx.db.insert("paymentLinkFacts", {
          amountMinor: 100,
          createdAt: NOW + index,
          currency: "INR",
          kind,
          linkId: index % 3 ? linkId : `stray-${index}`,
          orderId: `order-${index}`,
          paymentId: kind === "payment" ? `payment-${index}` : undefined,
          providerKey: `${kind}:${index}`,
        });
      }
    }
  });
  const { complete, rows } = await c.list();
  expect(complete).toBe(false);
  expect(rows.length).toBeGreaterThan(100);
});

test("the ids given out are only Cashfree's own and ours", async () => {
  const c = await company();
  await c.book(DUE - 100);
  await c.pay(c.mice.linkId, 150_000);
  const text = JSON.stringify(await c.list());
  expect(text).not.toMatch(/Asha|phoneEnding|made-up-customer|payments\.example|key-/u);
});
