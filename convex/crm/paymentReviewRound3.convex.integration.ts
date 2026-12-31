import type { FunctionReturnType } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import {
  type Company,
  company,
  HOUR,
  setUpPayments,
  tearDownPayments,
} from "./paymentReview.fixture";

/** Third round of the independent check: heavy invoices beside other problems, and where pages end. */
beforeEach(setUpPayments);
afterEach(tearDownPayments);

type Page = FunctionReturnType<typeof api.crm.paymentReview.list>;

/** An invoice paid by `count` links, INR 1 more than it asks for. */
async function heavy(c: Company, name: string, count: number, at: number) {
  await c.t.run(async (ctx) => {
    const [link, invoice] = await Promise.all([
      ctx.db.get("paymentLinks", c.mice.link),
      ctx.db.get("invoices", c.mice.invoiceId),
    ]);
    if (!(link && invoice)) {
      throw new Error("no fixture");
    }
    const { _creationTime: _a, _id: _b, ...linkCopy } = link;
    const { _creationTime: _c, _id: _d, ...invoiceCopy } = invoice;
    const invoiceId = await ctx.db.insert("invoices", {
      ...invoiceCopy,
      expectedAmount: count * 1000 - 1,
      invoiceNumber: name,
      receivedAmount: count * 1000,
      updatedAt: at,
    });
    for (let index = 0; index < count; index += 1) {
      const linkId = `cit_${name}_${index}`;
      await ctx.db.insert("paymentLinks", {
        ...linkCopy,
        clientRequestId: linkId,
        idempotencyKey: linkId,
        invoiceId,
        linkId,
        receivedMinor: 100_000,
        status: "paid",
        updatedAt: at + index,
      });
      await ctx.db.insert("paymentLinkFacts", {
        amountMinor: 100_000,
        createdAt: at,
        currency: "INR",
        kind: "payment",
        linkId,
        orderId: `order-${linkId}`,
        paymentId: linkId,
        providerKey: `payment:${linkId}`,
      });
    }
  });
}

/** Reads to the end, and fails when a page leads back to where it started. */
async function readAll(c: Company) {
  const names: string[] = [];
  const cursors = new Set<string>();
  let cursor: Page["next"] = null;
  do {
    const page: Page = await c.as("Finance").query(api.crm.paymentReview.list, { cursor });
    names.push(...page.rows.map(({ kind, subject }) => `${kind} ${subject}`));
    cursor = page.next;
    const key = JSON.stringify(cursor);
    if (cursor && cursors.has(key)) {
      throw new Error("A page leads back to itself");
    }
    cursors.add(key);
  } while (cursor);
  return [...new Set(names)].sort((one, other) => one.localeCompare(other));
}

async function jobEnds(c: Company) {
  vi.setSystemTime(Date.now() + HOUR);
  const now = async () =>
    JSON.stringify(
      await c.t.run(async (ctx) =>
        (await ctx.db.query("paymentReviewProgress").collect()).map(({ goesOn, lists }) => [
          goesOn,
          lists,
        ])
      )
    );
  for (let step = 0; step < 150; step += 1) {
    const before = await now();
    await c.t.mutation(internal.crm.paymentReviewJob.run, { goesOn: true });
    const after = await now();
    if (!after.includes("true")) {
      return step;
    }
    if (before === after) {
      throw new Error("The job starts itself again without getting further");
    }
  }
  throw new Error("The job does not end");
}

describe("heavy invoices beside other problems", () => {
  test.each([
    [2, 40],
    [3, 100],
  ])(
    "%i invoices of %i links, a stranger and a booking",
    async (invoices, links) => {
      const c = await company();
      await c.pay("stranger", 700, "s");
      await c.book(1);
      for (let index = 0; index < invoices; index += 1) {
        await heavy(c, `H${index}`, links, Date.now() + 1 + index);
      }
      const whole = await readAll(c);
      expect(whole).toHaveLength(invoices + 2);
      await jobEnds(c);
      expect(await readAll(c)).toEqual(whole);
      vi.setSystemTime(Date.now() + 25 * HOUR);
      await jobEnds(c);
      expect((await readAll(c)).filter((name) => !name.startsWith("link_not_checked"))).toEqual(
        whole
      );
    },
    60_000
  );

  /**
   * Heavy work used to wait in line as it came. The first invoice has the most links to read, so it
   * came last, found no room, and the next page or step started at it again.
   */
  const bigOneFirst = async (c: Company) => {
    await heavy(c, "BIG", 100, Date.now() + 1);
    for (let index = 0; index < 6; index += 1) {
      await heavy(c, `H${index}`, 90, Date.now() + 1000 + index);
    }
  };
  test("one invoice of 100 links, then six of 90: a page gets past it", async () => {
    const c = await company();
    await bigOneFirst(c);
    const cursor = { at: Date.now(), created: Number.MAX_SAFE_INTEGER, list: "invoice" };
    const page: Page = await c.as("Finance").query(api.crm.paymentReview.list, { cursor });
    expect(page.next).not.toEqual(cursor);
    expect(page.rows.length).toBeGreaterThan(0);
  }, 60_000);
});

test("a payment that arrives where a page ended is on the next one", async () => {
  const c = await company();
  for (let index = 0; index < 100; index += 1) {
    await c.pay(`stranger-${index}`, 100 + index, `s${index}`);
  }
  const first: Page = await c.as("Finance").query(api.crm.paymentReview.list, { cursor: null });
  expect(first.next).not.toBeNull();
  await c.pay("last-stranger", 9999, "last");
  const seen = new Set(first.rows.map(({ paymentId }) => paymentId));
  let cursor = first.next;
  while (cursor) {
    const page: Page = await c.as("Finance").query(api.crm.paymentReview.list, { cursor });
    for (const { paymentId } of page.rows) {
      seen.add(paymentId);
    }
    cursor = page.next;
  }
  expect(seen.size).toBe(101);
});
