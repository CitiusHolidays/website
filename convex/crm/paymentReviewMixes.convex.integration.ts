// biome-ignore-all lint/performance/noAwaitInLoops: every step happens after the one before it.
import type { FunctionReturnType } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import {
  type Company,
  company,
  HOUR,
  setUpPayments,
  tearDownPayments,
} from "./paymentReview.fixture";

/**
 * Random mixes of heavy and light invoices, marked and not, between records that fail, in any order.
 * Every page has to start after the one before it, every problem has to be on one of them, and the
 * job has to end within a number of steps.
 */

type Page = FunctionReturnType<typeof api.crm.paymentReview.list>;

function dice(seed: number) {
  let state = seed * 7919;
  const roll = (sides: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % sides;
  };
  roll(2);
  return roll;
}

/** An invoice paid by `count` links, with INR 1 too much on it, or exactly right. */
async function group(c: Company, name: string, count: number, at: number, extra = 1) {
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
    const invoiceId = await ctx.db.insert("invoices", {
      ...invoiceCopy,
      expectedAmount: count * 1000 - extra,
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
        updatedAt: at,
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

/** An order with more notices than anybody can work out. */
async function hugeOrder(c: Company, orderId: string, at: number) {
  await c.t.run(async (ctx) => {
    for (let index = 0; index < 102; index += 1) {
      await ctx.db.insert("paymentLinkFacts", {
        amountMinor: 100,
        createdAt: at,
        currency: "INR",
        kind: "payment",
        orderId,
        paymentId: `${orderId}-${index}`,
        providerKey: `payment:${orderId}-${index}`,
      });
    }
  });
}

/** A payment with more refunds than anybody can work out. */
async function stuffedPayment(c: Company, orderId: string, at: number) {
  await c.t.run(async (ctx) => {
    const same = { amountMinor: 1, createdAt: at, orderId, paymentId: `${orderId}-payment` };
    await ctx.db.insert("paymentLinkFacts", {
      ...same,
      amountMinor: 5000,
      currency: "INR",
      kind: "payment",
      providerKey: `payment:${orderId}`,
    });
    for (let index = 0; index < 21; index += 1) {
      const providerKey = `refund:${orderId}-${index}`;
      await ctx.db.insert("paymentLinkFacts", { ...same, kind: "refund", providerKey });
    }
  });
}

const nameOf = ({ kind, paymentId, subject }: Page["rows"][number]) =>
  `${kind} ${kind === "invoice_overpaid" ? subject : (paymentId ?? "")}`;

/** The first page of a list that the page comes to later, as when the one before it was just full. */
const startOf = (list: string) => ({ at: -1, created: -1, list });

/** Reads to the end, and fails as soon as a page does not start after the one before it. */
async function readAll(c: Company, from: Page["next"] = null) {
  const found: Page["rows"] = [];
  const listsLeft = new Set<string>();
  let cursor = from;
  let pages = 0;
  do {
    const page: Page = await c.as("Finance").query(api.crm.paymentReview.list, { cursor });
    const { next } = page;
    found.push(...page.rows);
    if (next && next.list === cursor?.list) {
      const later = next.at > cursor.at || (next.at === cursor.at && next.created > cursor.created);
      expect(later, "a page starts after the one before it").toBe(true);
    } else if (next) {
      expect(listsLeft.has(next.list), "a list is not begun again").toBe(false);
      if (cursor) {
        listsLeft.add(cursor.list);
      }
    }
    cursor = next;
    pages += 1;
  } while (cursor);
  return { pages, rows: found };
}

/** Starts the job as its timer does and lets it run. Returns how many steps it took to stop. */
async function runToItsEnd(c: Company, most: number) {
  const steps = () =>
    c.t.run(async (ctx) => {
      const all = await ctx.db.system.query("_scheduled_functions").collect();
      return all.filter(({ name }) => name.includes("paymentReviewJob")).length;
    });
  const before = await steps();
  await c.t.mutation(internal.crm.paymentReviewJob.run, {});
  await c.t.finishAllScheduledFunctions(vi.runAllTimers, most);
  return (await steps()) - before;
}

const many = (count: number, links: number) => Array.from({ length: count }, () => links);
/** Mixes that an independent check saw go round in circles: all of them overpaid, nothing between. */
const STUCK = [
  [100, ...many(6, 90)],
  [100, ...many(8, 60)],
  [60, ...many(12, 45)],
  [40, ...many(19, 28)],
];
const MIXES: readonly (readonly number[])[] = [
  ...STUCK,
  ...Array.from({ length: 10 }, (_, seed) => {
    const roll = dice(seed + 1);
    const heaviest = [100, 60, 25][seed % 3];
    return Array.from({ length: 3 + roll(6) }, () => 1 + roll(heaviest));
  }),
];

interface Mix {
  /** Every record there is, which is more than the pages and steps it may take. */
  records: number;
  wanted: Set<string>;
}

/** What comes after an invoice: a stranger's payment, or a record that nobody can work out. */
async function between(c: Company, mix: Mix, index: number, roll: (sides: number) => number) {
  const at = Date.now();
  if (roll(3) === 0) {
    await c.pay("not-ours", 500 + index, `stranger${index}`);
    mix.wanted.add(`unknown_payment stranger${index}`);
    mix.records += 1;
  }
  if (roll(5) === 0) {
    await hugeOrder(c, `huge${index}`, at);
    mix.wanted.add(`not_readable huge${index}`);
    mix.records += 102;
  }
  if (roll(5) === 0) {
    await stuffedPayment(c, `stuffed${index}`, at);
    mix.wanted.add(`not_readable stuffed${index}`);
    mix.records += 1;
  }
}

async function fill(c: Company, sizes: readonly number[], roll: (sides: number) => number) {
  const mix: Mix = { records: 0, wanted: new Set() };
  const isRandom = !STUCK.some((stuck) => stuck === sizes);
  for (const [index, links] of sizes.entries()) {
    const right = isRandom && roll(6) === 0;
    // Some come at the same moment, so that a page can end between them.
    await group(c, `G${index}`, links, Date.now() + index * roll(2), right ? 0 : 1);
    mix.records += links * 2 + 1;
    if (!right) {
      mix.wanted.add(`invoice_overpaid G${index}`);
    }
    if (isRandom) {
      await between(c, mix, index, roll);
    }
  }
  return mix;
}

beforeEach(setUpPayments);
afterEach(tearDownPayments);

test.each(MIXES.map((sizes, index) => [index + 1, sizes] as const))(
  "mix %i, invoices of %j links: pages move on, nothing is missing, the job ends",
  async (seed, sizes) => {
    const c = await company();
    const roll = dice(seed);
    const { records, wanted } = await fill(c, sizes, roll);
    const names = (rows: Page["rows"]) =>
      new Set(rows.filter(({ kind }) => kind !== "link_not_checked").map(nameOf));
    // Wherever a page begins, the first record it meets is finished.
    for (const list of ["invoice", "link_paid"]) {
      const seen = names((await readAll(c, startOf(list))).rows);
      for (const name of wanted) {
        expect(!name.startsWith("invoice") || seen.has(name), `${name} from ${list}`).toBe(true);
      }
    }
    const first = await readAll(c);
    expect(names(first.rows)).toEqual(wanted);
    expect(first.pages).toBeLessThanOrEqual(records);
    // One row for an order, however many notices it has.
    const rowsOf = (name: string) =>
      new Set(first.rows.filter((row) => nameOf(row) === name).map(({ id }) => id)).size;
    for (const name of wanted) {
      expect(name.startsWith("not_readable") ? rowsOf(name) : 1).toBe(1);
    }
    for (const { canCheck, checked, id } of new Map(
      first.rows.map((row) => [row.id, row])
    ).values()) {
      if (canCheck && !checked && roll(3) === 0) {
        await c.as("Finance").mutation(api.crm.paymentReview.markChecked, { id, reason: "Seen" });
      }
    }
    vi.setSystemTime(Date.now() + HOUR);
    expect(await runToItsEnd(c, records + 20)).toBeLessThanOrEqual(records + 1);
    const second = await readAll(c);
    expect(names(second.rows)).toEqual(wanted);
    expect(second.pages).toBeLessThanOrEqual(first.pages);
    // A day later every find is looked at again.
    vi.setSystemTime(Date.now() + 25 * HOUR);
    expect(await runToItsEnd(c, records + 20)).toBeLessThanOrEqual(records + 1);
    expect(names((await readAll(c)).rows)).toEqual(wanted);
  },
  60_000
);
