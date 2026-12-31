import type { FunctionReturnType } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import {
  type Company,
  company,
  DUE,
  HOUR,
  kinds,
  NOW,
  SECRET,
  setUpPayments,
  tearDownPayments,
} from "./paymentReview.fixture";

beforeEach(setUpPayments);
afterEach(tearDownPayments);

/** Probes of the independent check. Each says what a person in Finance should be able to count on. */
const back = (c: Company, refundAmount: number, paymentId: string, refundId: string) =>
  c.t.mutation(api.bookings.markRefundedByPaymentId, {
    orderId: "cit_bk_1",
    paymentId,
    reason: "Refund",
    refundAmount,
    refundId,
    serverSecret: SECRET,
  });

/** `count` further links, each paid exactly as asked on an invoice of its own that then matches. */
async function goodPayments(c: Company, count: number) {
  await c.t.run(async (ctx) => {
    const [link, invoice] = await Promise.all([
      ctx.db.get("paymentLinks", c.mice.link),
      ctx.db.get("invoices", c.mice.invoiceId),
    ]);
    if (!(link && invoice)) {
      throw new Error("The fixture has no link");
    }
    const { _creationTime: _a, _id: _b, ...linkCopy } = link;
    const { _creationTime: _c, _id: _d, ...invoiceCopy } = invoice;
    for (let index = 0; index < count; index += 1) {
      const linkId = `cit_good_${index}`;
      const later = NOW + 1000 + index;
      const invoiceId = await ctx.db.insert("invoices", {
        ...invoiceCopy,
        balanceAmount: 0,
        hasOutstandingBalance: false,
        invoiceNumber: `INV-good-${index}`,
        receivedAmount: 1000,
        status: "Paid",
      });
      await ctx.db.insert("paymentLinks", {
        ...linkCopy,
        clientRequestId: linkId,
        idempotencyKey: linkId,
        invoiceId,
        linkId,
        receivedMinor: 100_000,
        status: "paid",
        updatedAt: later,
      });
      await ctx.db.insert("paymentLinkFacts", {
        amountMinor: 100_000,
        createdAt: later,
        currency: "INR",
        kind: "payment",
        linkId,
        orderId: `order-good-${index}`,
        paymentId: `good-${index}`,
        providerKey: `payment:good-${index}`,
      });
    }
  });
}

describe("a real problem behind many good payments", () => {
  test("only good payments: the list is complete", async () => {
    const c = await company();
    await goodPayments(c, 101);
    expect(await c.list()).toEqual({ complete: true, on: true, rows: [] });
  });

  test("an unknown payment stays on the list after 101 good ones", async () => {
    const c = await company();
    await c.pay("someone-elses-link", 5000);
    expect(kinds(await c.list())).toEqual(["unknown_payment"]);
    await goodPayments(c, 101);
    expect(kinds(await c.list())).toEqual(["unknown_payment"]);
    expect((await c.waiting()).total).toBe(1);
  });

  test("an overpaid invoice stays on the list after 101 good payments", async () => {
    const c = await company();
    await c.pay(c.mice.linkId, 100_000);
    await c.pay(c.mice.linkId, 50_000, "p2");
    expect(kinds(await c.list())).toEqual(["invoice_overpaid"]);
    await goodPayments(c, 101);
    expect(kinds(await c.list())).toEqual(["invoice_overpaid"]);
  });
});

describe("paid twice", () => {
  test("a link for part of an invoice that is paid twice", async () => {
    const c = await company();
    await c.as("Finance").mutation(api.crm.finance.updateInvoice, {
      expectedAmount: 5000,
      invoiceId: c.mice.invoiceId,
    });
    await c.pay(c.mice.linkId, 100_000);
    await c.pay(c.mice.linkId, 100_000, "p2");
    expect((await c.list()).rows).toHaveLength(1);
  });
});

describe("an order refund that does not name its payment", () => {
  test("two unknown payments on one order, one of them refunded by order", async () => {
    const c = await company();
    for (const paymentId of ["u1", "u2"]) {
      await c.event({
        amountMinor: 5000,
        currency: "INR",
        kind: "payment",
        linkId: "someone-elses-link",
        orderId: "order-shared",
        paymentId,
      });
    }
    expect((await c.list()).rows).toHaveLength(2);
    await c.event({
      amountMinor: 5000,
      automatic: false,
      kind: "refund",
      orderId: "order-shared",
      refundId: "ru",
    });
    expect((await c.list()).rows.length).toBeGreaterThan(0);
  });
});

test("money on a link whose invoice and Job Card were both deleted", async () => {
  const c = await company();
  await c.event({ kind: "link_status", linkId: c.mice.linkId, status: "expired" });
  const jobCardId = await c.t.run(async (ctx) => {
    const row = await ctx.db.get("paymentLinks", c.mice.link);
    if (!row) {
      throw new Error("no link");
    }
    return row.jobCardId;
  });
  await c.as("Finance").mutation(api.crm.finance.removeInvoice, { invoiceId: c.mice.invoiceId });
  await c.as("Admin").mutation(api.crm.jobCards.remove, { jobCardId });
  await c.pay(c.mice.linkId, 100_000);
  expect(kinds(await c.list("Directors"))).toEqual(["invoice_gone"]);
});

describe("a mark and what comes after it", () => {
  test("unknown payment marked, then it turns out to be dollars on our link", async () => {
    const c = await company();
    await c.pay(undefined, 9900, "usd", "USD");
    const [{ id }] = (await c.list()).rows;
    await c.mark(id);
    await c.pay(c.mice.linkId, 9900, "usd", "USD");
    expect((await c.list()).rows).toMatchObject([{ checked: null, kind: "other_currency" }]);
  });

  test("a wrong amount marked, then part of it refunded", async () => {
    const c = await company();
    await c.book(DUE - 100);
    const [{ id }] = (await c.list()).rows;
    await c.mark(id);
    await back(c, 1000, "b1", "r1");
    expect((await c.list()).rows).toMatchObject([{ checked: null, refundedMinor: 1000 }]);
  });

  test("an invoice overpaid again by the same amount after it was put right", async () => {
    const c = await company();
    await c.pay(c.mice.linkId, 100_000);
    await c.pay(c.mice.linkId, 50_000, "p2");
    await c.mark((await c.list()).rows[0].id);
    await c.refund(50_000, "p2");
    expect((await c.list()).rows).toEqual([]);
    await c.pay(c.mice.linkId, 50_000, "p3");
    expect((await c.list()).rows).toMatchObject([{ checked: null }]);
  });

  test("two at once leave one mark", async () => {
    const c = await company();
    await c.book(DUE - 100);
    const [{ id }] = (await c.list()).rows;
    await Promise.all([c.mark(id), c.mark(id, "Accounts", "Second reason")]);
    const kept = await c.t.run((ctx) => ctx.db.query("paymentReviewChecks").collect());
    expect(kept).toHaveLength(1);
  });

  test("an undo from an old tab leaves a later mark alone", async () => {
    const c = await company();
    await c.book(DUE - 100);
    const [{ id }] = (await c.list()).rows;
    await c.mark(id);
    await c.undo(id, "Accounts");
    await c.mark(id, "Accounts", "Looked again");
    await c.undo(id);
    expect((await c.list()).rows).toMatchObject([{ checked: { reason: "Looked again" } }]);
  });
});

test("held payments, late refunds and repeats of a booking", async () => {
  const c = await company();
  await back(c, DUE, "b1", "r1");
  await c.book(DUE, "b1");
  expect((await c.list()).rows).toEqual([]);
  await c.book(DUE, "b2");
  expect((await c.list()).rows).toEqual([]);
  await c.book(DUE, "b3");
  await c.book(DUE, "b3");
  expect(kinds(await c.list())).toEqual(["booking_paid_twice"]);
  await back(c, DUE, "b2", "r2");
  expect((await c.list()).rows).toEqual([]);
});

// Known limit: the booking code only logs such a payment, so there is nothing to read. The page and
// docs/PAYMENT_REVIEW.md say so. This turns red, and should then be a plain test, once it is recorded.
test.fails("a payment for a booking order that has no booking", async () => {
  const c = await company();
  await c.t.mutation(api.bookings.confirmBookingByOrderId, {
    orderId: "cit_bk_nobody",
    paidAmount: DUE,
    paidCurrency: "INR",
    paymentId: "lost",
    providerEventId: "event-lost",
    reason: "Payment",
    serverSecret: SECRET,
  });
  expect((await c.list()).rows).toHaveLength(1);
});

test("dollars on our link are on the page when Cashfree also names the order", async () => {
  const c = await company();
  await c.pay(c.mice.linkId, 9900, "usd", "USD");
  await c.event({
    amountMinor: 9900,
    kind: "link_order",
    linkId: c.mice.linkId,
    orderId: "order-usd",
  });
  expect(kinds(await c.list())).toEqual(["other_currency"]);
});

// Known fault of the ledger, older than Payment review: the link's own notice names no currency, so
// USD 99 is added as INR 99. The page tells Finance to look for it. Red once the ledger is put right.
test.fails("dollars on our link when Cashfree also names the order", async () => {
  const c = await company();
  await c.pay(c.mice.linkId, 9900, "usd", "USD");
  await c.event({
    amountMinor: 9900,
    kind: "link_order",
    linkId: c.mice.linkId,
    orderId: "order-usd",
  });
  const invoice = await c.t.run((ctx) => ctx.db.get("invoices", c.mice.invoiceId));
  expect(kinds(await c.list())).toEqual(["other_currency"]);
  expect(invoice?.receivedAmount).toBe(0);
});

test.each([40, 60, 80, 101])(
  "%i problems of every kind: the page still opens",
  async (many) => {
    const c = await company();
    await c.t.run(async (ctx) => {
      const [link, invoice, booking] = await Promise.all([
        ctx.db.get("paymentLinks", c.mice.link),
        ctx.db.get("invoices", c.mice.invoiceId),
        ctx.db.query("bookings").first(),
      ]);
      if (!(link && invoice && booking)) {
        throw new Error("no fixture");
      }
      const { _creationTime: _a, _id: _b, ...linkCopy } = link;
      const { _creationTime: _c, _id: _d, ...invoiceCopy } = invoice;
      const { _creationTime: _e, _id: _f, ...bookingCopy } = booking;
      for (let index = 0; index < many; index += 1) {
        for (const [status, expiresAt] of [
          ["paid", NOW],
          ["part_refunded", NOW],
          ["active", NOW - 1],
          ["creating", NOW - 1],
        ] as const) {
          const linkId = `cit_${status}_${index}`;
          const invoiceId = await ctx.db.insert("invoices", {
            ...invoiceCopy,
            invoiceNumber: linkId,
            receivedAmount: 2000,
          });
          await ctx.db.insert("paymentLinks", {
            ...linkCopy,
            clientRequestId: linkId,
            expiresAt,
            idempotencyKey: linkId,
            invoiceId,
            linkId,
            receivedMinor: 200_000,
            status,
            unappliedRefundMinor: 1 + index,
          });
        }
        for (const kind of ["payment", "link_order"] as const) {
          await ctx.db.insert("paymentLinkFacts", {
            amountMinor: 5000,
            createdAt: NOW + index,
            currency: "INR",
            kind,
            linkId: `stray-${kind}-${index}`,
            orderId: `order-${kind}-${index}`,
            paymentId: kind === "payment" ? `pay-${index}` : undefined,
            providerKey: `${kind}:${index}`,
          });
        }
        for (const reason of [
          "amount_mismatch",
          "booking_refunded",
          "partly_refunded",
          "seats_unavailable",
          "second_payment",
          "trip_missing",
        ] as const) {
          const id = `${reason}_${index}`;
          const bookingId = await ctx.db.insert("bookings", {
            ...bookingCopy,
            paymentCases: [
              {
                detectedAt: NOW,
                expectedAmount: DUE,
                expectedCurrency: "INR",
                paidAmount: DUE,
                paidCurrency: "INR",
                paymentId: id,
                providerEventId: id,
                reason,
                refundedAmount: 0,
              },
            ],
            razorpayOrderId: id,
          });
          await ctx.db.insert("bookingPaymentEvents", {
            bookingId,
            createdAt: NOW + index,
            outcome: reason,
            paymentId: id,
            providerEventId: id,
            reason: "made up",
            transition: "confirmed",
          });
        }
      }
    });
    for (const role of ["Finance", "Admin", "Directors", "Accounts Head"] as const) {
      const { rows } = await c.list(role);
      expect([role, rows.length > 6 * many]).toEqual([role, true]);
    }
    const { rows } = await c.list();
    await c.mark(rows.find(({ canCheck }) => canCheck)?.id ?? "");
    // Four people read some 1,200 problems: slow in the test database when other suites run beside it.
  },
  60_000
);

type Problems = (c: Company, id: string, index: number) => Promise<void>;

/** One real problem of a kind. Money on links comes with an invoice of its own. */
const PROBLEMS = {
  booking: (c, id, index) =>
    c.t.run(async (ctx) => {
      const booking = await ctx.db.query("bookings").first();
      if (!booking) {
        throw new Error("no fixture");
      }
      const { _creationTime, _id, ...copy } = booking;
      const entry = { expectedAmount: DUE, paidAmount: 100, paymentId: id, providerEventId: id };
      const bookingId = await ctx.db.insert("bookings", {
        ...copy,
        paymentCases: [
          {
            ...entry,
            detectedAt: NOW,
            expectedCurrency: "INR",
            paidCurrency: "INR",
            reason: "amount_mismatch",
            refundedAmount: 0,
          },
        ],
        razorpayOrderId: id,
      });
      await ctx.db.insert("bookingPaymentEvents", {
        bookingId,
        createdAt: NOW + index,
        outcome: "amount_mismatch",
        paymentId: id,
        providerEventId: id,
        reason: "made up",
        transition: "confirmed",
      });
    }),
  link: (c, id) =>
    c.t.run(async (ctx) => {
      const [link, invoice] = await Promise.all([
        ctx.db.get("paymentLinks", c.mice.link),
        ctx.db.get("invoices", c.mice.invoiceId),
      ]);
      if (!(link && invoice)) {
        throw new Error("no fixture");
      }
      const { _creationTime: _a, _id: _b, ...linkCopy } = link;
      const { _creationTime: _c, _id: _d, ...invoiceCopy } = invoice;
      const invoiceId = await ctx.db.insert("invoices", { ...invoiceCopy, invoiceNumber: id });
      await ctx.db.insert("paymentLinks", {
        ...linkCopy,
        clientRequestId: id,
        expiresAt: NOW - 1,
        idempotencyKey: id,
        invoiceId,
        linkId: id,
      });
    }),
  stray: (c, id, index) =>
    c.t.run(async (ctx) => {
      for (const kind of ["payment", "link_order"] as const) {
        await ctx.db.insert("paymentLinkFacts", {
          amountMinor: 5000,
          createdAt: NOW + index,
          currency: "INR",
          kind,
          linkId: `stray-${index}`,
          orderId: `order-${index}`,
          paymentId: kind === "payment" ? id : undefined,
          providerKey: `${kind}:${index}`,
        });
      }
    }),
} satisfies Record<string, Problems>;

async function problems(c: Company, count: number, which: readonly (keyof typeof PROBLEMS)[]) {
  for (let index = 0; index < count; index += 1) {
    for (const kind of which) {
      await PROBLEMS[kind](c, `many_${index}`, index);
    }
  }
}

describe("how many problems it can hold before it stops opening", () => {
  test.each([
    ["100 ended links", 100, ["link"]],
    ["100 unknown payments", 100, ["stray"]],
    ["100 of each of three kinds", 100, ["booking", "link", "stray"]],
  ] as const)("%s", async (_name, count, which) => {
    const c = await company();
    await problems(c, count, which);
    expect((await c.list()).on).toBe(true);
    expect(await c.waiting()).toEqual({ complete: true, total: count * which.length });
  });
});

test("records with parts missing still open", async () => {
  const c = await company();
  await c.t.run(async (ctx) => {
    const booking = await ctx.db.query("bookings").first();
    if (!booking) {
      throw new Error("no fixture");
    }
    await ctx.db.patch("bookings", booking._id, {
      paymentMismatch: {
        detectedAt: NOW,
        expectedAmount: DUE,
        expectedCurrency: "INR",
        providerEventId: "old",
      },
    });
    for (const [index, bookingId] of [booking._id, undefined].entries()) {
      await ctx.db.insert("bookingPaymentEvents", {
        bookingId,
        createdAt: NOW,
        outcome: "amount_mismatch",
        providerEventId: `old-${index}`,
        reason: "made up",
        transition: "confirmed",
      });
    }
    await ctx.db.delete("trips", booking.tripId);
    await ctx.db.insert("paymentLinkFacts", { createdAt: NOW, kind: "payment", providerKey: "x" });
    await ctx.db.insert("paymentLinkFacts", {
      amountMinor: 700,
      createdAt: NOW,
      kind: "payment",
      providerKey: "y",
    });
  });
  const { rows } = await c.list();
  expect(rows).toHaveLength(2);
  expect(rows).toContainEqual(expect.objectContaining({ amountMinor: null, subject: null }));
});

test("the retention run takes a mark only after eight years, and leaves newer ones", async () => {
  const c = await company();
  await c.book(DUE - 100);
  await c.mark((await c.list()).rows[0].id);
  await c.t.run(async (ctx) => {
    const mark = await ctx.db.query("paymentReviewChecks").first();
    if (!mark) {
      throw new Error("no mark");
    }
    const { _creationTime, _id, ...copy } = mark;
    await ctx.db.insert("paymentReviewChecks", {
      ...copy,
      checkedAt: Date.parse("2018-12-01T06:00:00Z"),
      rowId: "old",
    });
    await ctx.db.insert("operationalControlStates", {
      key: "jobs.retire_financial_records",
      reason: "Synthetic",
      revision: 1,
      state: "enabled",
      updatedAt: NOW,
      updatedBy: "synthetic",
      updatedByName: "Synthetic",
    });
  });
  const count = () =>
    c.t.run(async (ctx) => [
      (await ctx.db.query("invoices").collect()).length,
      (await ctx.db.query("paymentLinks").collect()).length,
      (await ctx.db.query("bookings").collect()).length,
    ]);
  const before = await count();
  await c.t.mutation(internal.crm.retention.financialRecords.purgeExpired, {});
  await c.t.finishAllScheduledFunctions(vi.runAllTimers);
  const kept = await c.t.run((ctx) => ctx.db.query("paymentReviewChecks").collect());
  expect(kept.map(({ rowId }) => rowId.startsWith("booking:"))).toEqual([true]);
  expect(await count()).toEqual(before);
});

describe("what the job has already passed", () => {
  /** Far enough on that the job has looked at everything so far. */
  async function passed(c: Company, hours = 1) {
    vi.setSystemTime(Date.now() + hours * HOUR);
    await c.runJob();
  }

  test("an invoice that is lowered later comes on the list", async () => {
    const c = await company();
    await c.pay(c.mice.linkId, 100_000);
    await passed(c);
    expect((await c.list()).rows).toEqual([]);
    await c.as("Finance").mutation(api.crm.finance.updateInvoice, {
      expectedAmount: 600,
      invoiceId: c.mice.invoiceId,
    });
    expect(kinds(await c.list())).toEqual(["invoice_overpaid"]);
    await passed(c);
    expect(kinds(await c.list())).toEqual(["invoice_overpaid"]);
  });

  test.each([
    ["before", 1],
    ["and dropped a day later", 26],
  ])(
    "a refund that turns out to be of another payment opens the first again: %s",
    async (_name, hours) => {
      const c = await company();
      // After a day the two links of the company have ended too.
      const strays = async () =>
        (await c.list()).rows.filter(({ kind }) => kind === "unknown_payment");
      const refund = {
        amountMinor: 5000,
        automatic: false,
        kind: "refund",
        refundId: "r",
      } as const;
      await c.pay("someone-elses-link", 5000);
      if (hours > 1) {
        await passed(c);
      }
      await c.event({ ...refund, orderId: "order-p1" });
      await passed(c, hours);
      expect(await strays()).toEqual([]);
      await c.event({ ...refund, orderId: "order-p1", paymentId: "p2" });
      expect(await strays()).toMatchObject([{ paymentId: "p1" }]);
    }
  );

  test("good payments are not read again, and settled ones are dropped after a day", async () => {
    const c = await company();
    await goodPayments(c, 101);
    await c.pay("someone-elses-link", 5000);
    await passed(c);
    const finds = () => c.t.run((ctx) => ctx.db.query("paymentReviewFinds").collect());
    expect(await finds()).toHaveLength(1);
    const page = await c.as("Finance").query(api.crm.paymentReview.list, { cursor: null });
    expect([page.next, kinds(page)]).toEqual([null, ["unknown_payment"]]);
    await c.refund(5000, "p1");
    await passed(c, 23);
    expect(await finds()).toHaveLength(1);
    await passed(c, 2);
    expect(await finds()).toHaveLength(0);
  });

  test("a run that starts while another goes on leaves it alone, unless that one has stopped", async () => {
    const c = await company();
    await goodPayments(c, 101);
    vi.setSystemTime(Date.now() + HOUR);
    const start = () => c.t.mutation(internal.crm.paymentReviewJob.run, {});
    const place = () =>
      c.t.run(async (ctx) => {
        const rows = await ctx.db.query("paymentReviewProgress").collect();
        return JSON.stringify(rows.find(({ key }) => key === "job")?.lists);
      });
    await start();
    const first = await place();
    await start();
    expect(await place()).toBe(first);
    vi.setSystemTime(Date.now() + 3 * 60 * 1000);
    await start();
    expect(await place()).not.toBe(first);
  });

  test("the last step a run may take starts no other, and the next run goes on from there", async () => {
    const c = await company();
    await goodPayments(c, 101);
    vi.setSystemTime(Date.now() + HOUR);
    const jobs = () =>
      c.t.run(async (ctx) => {
        const all = await ctx.db.system.query("_scheduled_functions").collect();
        return all.filter(({ name }) => name.includes("paymentReviewJob")).length;
      });
    await c.t.mutation(internal.crm.paymentReviewJob.run, { goesOn: true, step: 999 });
    expect(await jobs()).toBe(0);
    await c.t.mutation(internal.crm.paymentReviewJob.run, {});
    expect(await jobs()).toBe(1);
  });

  test("while it is switched off the job notes nothing", async () => {
    const c = await company({ on: false });
    await c.pay("someone-elses-link", 5000);
    await passed(c);
    const kept = await c.t.run(async (ctx) => [
      await ctx.db.query("paymentReviewFinds").first(),
      await ctx.db.query("paymentReviewProgress").first(),
    ]);
    expect(kept).toEqual([null, null]);
  });

  test("the dry run counts what the page would show, and writes nothing", async () => {
    const c = await company({ on: false });
    await goodPayments(c, 101);
    await c.pay("someone-elses-link", 5000);
    await c.book(DUE - 100);
    const counted: Record<string, number> = {};
    let cursor: FunctionReturnType<typeof internal.crm.paymentReviewJob.dryRun>["next"] = null;
    do {
      const page: FunctionReturnType<typeof internal.crm.paymentReviewJob.dryRun> = await c.t.query(
        internal.crm.paymentReviewJob.dryRun,
        { cursor }
      );
      for (const [kind, count] of Object.entries(page.kinds)) {
        counted[kind] = (counted[kind] ?? 0) + count;
      }
      cursor = page.next;
    } while (cursor);
    expect(counted).toEqual({ booking_amount: 1, unknown_payment: 1 });
    expect(await c.t.run((ctx) => ctx.db.query("paymentReviewFinds").first())).toBeNull();
  });
});

test("an invoice above its total and a link paid twice are two rows, and a mark covers one", async () => {
  const c = await company();
  await c.as("Finance").mutation(api.crm.finance.updateInvoice, {
    expectedAmount: 5000,
    invoiceId: c.mice.invoiceId,
  });
  await c.pay(c.mice.linkId, 100_000);
  await c.pay(c.mice.linkId, 100_000, "p2");
  const [twice] = (await c.list()).rows;
  expect(twice).toMatchObject({
    amountMinor: 200_000,
    expectedMinor: 100_000,
    kind: "link_overpaid",
  });
  await c.mark(twice.id);
  await c.as("Finance").mutation(api.crm.finance.updateInvoice, {
    expectedAmount: 1999,
    invoiceId: c.mice.invoiceId,
  });
  const rows = (await c.list()).rows.map(({ checked, kind }) => [kind, checked !== null]);
  expect(Object.fromEntries(rows)).toEqual({ invoice_overpaid: false, link_overpaid: true });
});

test("the second of two people who mark hears who was first", async () => {
  const c = await company();
  await c.book(DUE - 100);
  const [{ id }] = (await c.list()).rows;
  expect(await c.mark(id)).toEqual({ alreadyBy: null });
  expect(await c.mark(id, "Accounts", "Second reason")).toEqual({ alreadyBy: "Made-up Finance" });
});

describe("one record that is far too big", () => {
  const notices = (c: Company, count: number, linkId: string, orderId: string) =>
    c.t.run(async (ctx) => {
      const rows = Array.from({ length: count }, (_, index) => ({
        amountMinor: 100,
        createdAt: NOW,
        currency: "INR",
        kind: "payment" as const,
        linkId,
        orderId,
        paymentId: `${orderId}-${index}`,
        providerKey: `payment:${orderId}-${index}`,
      }));
      await Promise.all(rows.map((row) => ctx.db.insert("paymentLinkFacts", row)));
    });

  test("an order nobody can work out is named, hides nothing, and lets the job go on", async () => {
    const c = await company();
    await notices(c, 150, "not-ours", "huge");
    await c.pay("someone-elses-link", 5000);
    const both = async () => new Set(kinds(await c.list()));
    expect(await both()).toEqual(new Set(["not_readable", "unknown_payment"]));
    vi.setSystemTime(Date.now() + HOUR);
    await c.runJob();
    await c.pay("another-link", 7000, "later");
    vi.setSystemTime(Date.now() + HOUR);
    await c.runJob();
    const { complete, rows } = await c.list();
    expect([complete, rows.filter(({ kind }) => kind === "unknown_payment").length]).toEqual([
      true,
      2,
    ]);
    const bad = rows.find(({ kind }) => kind === "not_readable");
    expect(bad?.canCheck).toBe(false);
    await expect(c.mark(bad?.id ?? "")).rejects.toThrow("FORBIDDEN");
  });

  test("a link with too many notices to count still shows, and a mark ends with its next change", async () => {
    const c = await company();
    await notices(c, 60, c.mice.linkId, "many");
    await c.pay(c.mice.linkId, 100_000);
    const over = async () =>
      (await c.list()).rows.filter(({ kind }) => kind === "invoice_overpaid");
    const [{ id }] = await over();
    await c.mark(id);
    expect(await over()).toMatchObject([{ checked: { by: "Made-up Finance" } }]);
    vi.setSystemTime(Date.now() + 1);
    await c.pay(c.mice.linkId, 100, "one-more");
    expect(await over()).toMatchObject([{ checked: null }]);
  });
});
