import type { FunctionReturnType } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import {
  type Company,
  company,
  DUE,
  HOUR,
  kinds,
  setSwitch,
  setUpPayments,
  tearDownPayments,
} from "./paymentReview.fixture";

/** Probes of the second round of the independent check: more payment stories, and heavy invoices. */
beforeEach(setUpPayments);
afterEach(tearDownPayments);

async function jobPasses(c: Company) {
  vi.setSystemTime(Date.now() + HOUR);
  await c.runJob();
}
const raise = (c: Company, change: { expectedAmount?: number; receivedAmount?: number }) =>
  c.as("Finance").mutation(api.crm.finance.updateInvoice, {
    invoiceId: c.mice.invoiceId,
    ...change,
  });

/** `count` people each paid INR 1,000 on a link of their own for one group invoice. */
async function groupInvoice(c: Company, count: number, expectedAmount: number) {
  await c.t.run(async (ctx) => {
    const link = await ctx.db.get("paymentLinks", c.mice.link);
    if (!link) {
      throw new Error("no fixture");
    }
    const { _creationTime, _id, ...copy } = link;
    const now = Date.now();
    await ctx.db.patch("invoices", c.mice.invoiceId, {
      expectedAmount,
      receivedAmount: count * 1000,
      updatedAt: now,
    });
    for (let index = 0; index < count; index += 1) {
      const linkId = `cit_group_${index}`;
      await ctx.db.insert("paymentLinks", {
        ...copy,
        clientRequestId: linkId,
        idempotencyKey: linkId,
        linkId,
        receivedMinor: 100_000,
        status: "paid",
        updatedAt: now + index,
      });
      await ctx.db.insert("paymentLinkFacts", {
        amountMinor: 100_000,
        createdAt: now,
        currency: "INR",
        kind: "payment",
        linkId,
        orderId: `order-group-${index}`,
        paymentId: `group-${index}`,
        providerKey: `payment:group-${index}`,
      });
    }
  });
}

/** 100 links is what one invoice may have. Each used to work out the whole invoice again. */
describe("one group invoice paid by many links, a little too much", () => {
  test.each([10, 20, 30, 100])("%i links: the page opens", async (count) => {
    const c = await company();
    await groupInvoice(c, count, count * 1000 - 1);
    expect(kinds(await c.list())).toEqual(["invoice_overpaid"]);
  });
  test.each([10, 20, 30, 100])("%i links: the job gets past it", async (count) => {
    const c = await company();
    await groupInvoice(c, count, count * 1000 - 1);
    await jobPasses(c);
    await jobPasses(c);
    const shown = (await c.list()).rows.filter(({ kind }) => kind !== "link_not_checked");
    expect(kinds({ rows: shown })).toEqual(["invoice_overpaid"]);
  });
  test.each([
    [10, 10],
    [4, 15],
  ])("%i such invoices of %i links each: the job gets past them", async (invoices, links) => {
    const c = await company();
    await groupInvoice(c, links, links * 1000 - 1);
    await c.t.run(async (ctx) => {
      const [invoice, own] = await Promise.all([
        ctx.db.get("invoices", c.mice.invoiceId),
        ctx.db
          .query("paymentLinks")
          .withIndex("by_status_and_updatedAt", (q) => q.eq("status", "paid"))
          .collect(),
      ]);
      if (!invoice) {
        throw new Error("no fixture");
      }
      const { _creationTime: _a, _id: _b, ...invoiceCopy } = invoice;
      for (let other = 1; other < invoices; other += 1) {
        const invoiceId = await ctx.db.insert("invoices", invoiceCopy);
        for (const { _creationTime: _c, _id: _d, ...link } of own) {
          const linkId = `${link.linkId}_${other}`;
          await ctx.db.insert("paymentLinks", {
            ...link,
            clientRequestId: linkId,
            invoiceId,
            linkId,
          });
          await ctx.db.insert("paymentLinkFacts", {
            amountMinor: 100_000,
            createdAt: Date.now(),
            currency: "INR",
            kind: "payment",
            linkId,
            orderId: `order-${linkId}`,
            paymentId: linkId,
            providerKey: `payment:${linkId}`,
          });
        }
      }
    });
    await jobPasses(c);
    const rows = (await c.list()).rows.filter(({ kind }) => kind === "invoice_overpaid");
    expect(rows).toHaveLength(invoices);
  });
  test("100 links that match exactly", async () => {
    const c = await company();
    await groupInvoice(c, 100, 100_000);
    await jobPasses(c);
    expect((await c.list()).rows).toEqual([]);
  });
});

describe("new stories", () => {
  test.each([false, true])(
    "two links, one cancelled and paid late, job between: %s",
    async (job) => {
      const c = await company();
      await c.event({ kind: "link_status", linkId: c.mice.linkId, status: "cancelled" });
      if (job) {
        await jobPasses(c);
      }
      await raise(c, { receivedAmount: 1000 });
      if (job) {
        await jobPasses(c);
      }
      await c.pay(c.mice.linkId, 100_000);
      const over = (await c.list()).rows.filter(({ kind }) => kind === "invoice_overpaid");
      expect(over).toMatchObject([{ amountMinor: 200_000, expectedMinor: 100_000 }]);
    }
  );

  test("three payments, one goes back, a mark, then one more of the same size", async () => {
    const c = await company();
    await raise(c, { expectedAmount: 9000 });
    for (const id of ["a", "b", "c"]) {
      await c.pay(c.mice.linkId, 100_000, id);
    }
    await c.refund(100_000, "b");
    await c.mark((await c.list()).rows[0].id);
    await jobPasses(c);
    await c.refund(100_000, "c");
    expect((await c.list()).rows).toEqual([]);
    await c.pay(c.mice.linkId, 100_000, "d");
    expect((await c.list()).rows).toMatchObject([{ checked: null, kind: "link_overpaid" }]);
  });

  test("a marked dollar payment stays marked: the link's own notice adds nothing to the invoice", async () => {
    const c = await company();
    await c.pay(c.mice.linkId, 9900, "usd", "USD");
    await c.mark((await c.list()).rows[0].id);
    await c.event({
      amountMinor: 9900,
      kind: "link_order",
      linkId: c.mice.linkId,
      orderId: "order-usd",
    });
    const { rows } = await c.list();
    expect(rows).toMatchObject([{ checked: {}, kind: "other_currency" }]);
  });

  test("switched off for long, on again: nothing that came in between is lost", async () => {
    const c = await company();
    await c.pay("first-stranger", 100, "s1");
    await jobPasses(c);
    await setSwitch(c.t, "disabled");
    await c.pay("second-stranger", 200, "s2");
    await c.book(DUE - 1);
    await c.refund(100, "s1");
    vi.setSystemTime(Date.now() + 50 * HOUR);
    await c.t.mutation(internal.crm.paymentReviewJob.run, {});
    await setSwitch(c.t, "enabled");
    const real = async () => {
      const { complete, rows } = await c.list();
      return [complete, kinds({ rows: rows.filter(({ kind }) => kind !== "link_not_checked") })];
    };
    expect(await real()).toEqual([true, ["booking_amount", "unknown_payment"]]);
    await jobPasses(c);
    expect(await real()).toEqual([true, ["booking_amount", "unknown_payment"]]);
  });

  test("the job stopped after every single step: each read is still whole", async () => {
    const c = await company();
    for (let index = 0; index < 12; index += 1) {
      await c.pay(`stranger-${index}`, 100 + index, `s${index}`);
    }
    await c.pay(c.mice.linkId, 150_000);
    await c.book(DUE - 1);
    vi.setSystemTime(Date.now() + HOUR);
    const whole = kinds(await c.list());
    expect(whole).toHaveLength(14);
    for (let step = 0; step < 12; step += 1) {
      await c.t.mutation(internal.crm.paymentReviewJob.run, { goesOn: true });
      expect(kinds(await c.list())).toEqual(whole);
    }
  });

  test("Operations Head looks at an invoice's payment but marks nothing, and hears nothing false", async () => {
    const c = await company();
    await c.pay(c.mice.linkId, 150_000);
    await c.pay("someone-elses-link", 5000, "p2");
    const page = await c.as("Operations Head").query(api.crm.paymentReview.list, { cursor: null });
    expect(page.wholeCompany).toBe(false);
    expect(page.rows.map(({ canCheck, kind }) => [canCheck, kind])).toEqual([
      [false, "invoice_overpaid"],
    ]);
    await expect(c.mark(page.rows[0].id, "Operations Head")).rejects.toThrow("FORBIDDEN");
    await expect(c.waiting("Operations Head")).rejects.toThrow("FORBIDDEN");
  });

  test("first switch-on over 2,300 good payments ends by itself; dry run writes nothing", async () => {
    const c = await company({ on: false });
    await c.pay("someone-elses-link", 5000, "old");
    await c.t.run(async (ctx) => {
      for (let index = 0; index < 2300; index += 1) {
        await ctx.db.insert("paymentLinkFacts", {
          amountMinor: 0,
          createdAt: Date.now() + 1,
          currency: "INR",
          kind: "payment",
          orderId: `z${index}`,
          paymentId: `z${index}`,
          providerKey: `payment:z${index}`,
        });
      }
    });
    const tables = () =>
      c.t.run(async (ctx) => [
        (await ctx.db.query("paymentReviewFinds").collect()).length,
        (await ctx.db.query("paymentReviewProgress").collect()).length,
      ]);
    type Dry = FunctionReturnType<typeof internal.crm.paymentReviewJob.dryRun>;
    let cursor: Dry["next"] = null;
    let pages = 0;
    do {
      const page: Dry = await c.t.query(internal.crm.paymentReviewJob.dryRun, { cursor });
      cursor = page.next;
      pages += 1;
    } while (cursor && pages < 100);
    expect([cursor, await tables()]).toEqual([null, [0, 0]]);
    await setSwitch(c.t, "enabled");
    expect(pages).toBeGreaterThan(20);
    vi.setSystemTime(Date.now() + HOUR);
    await c.t.mutation(internal.crm.paymentReviewJob.run, {});
    await c.t.finishAllScheduledFunctions(vi.runAllTimers);
    const first = await c.as("Finance").query(api.crm.paymentReview.list, { cursor: null });
    expect([first.next, kinds(first)]).toEqual([null, ["unknown_payment"]]);
    // It reads some 2,300 records twice, page by page, in the slow test database.
  }, 60_000);
});
