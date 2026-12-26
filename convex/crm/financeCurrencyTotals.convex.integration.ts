import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only.
const NOW = Date.parse("2026-12-01T06:00:00Z");
const ISSUER = "https://finance-currency.test";
const PAGE = { cursor: null, numItems: 10 };
const JOB = {
  clientName: "Synthetic Group",
  confirmedPax: 2,
  createdAt: NOW,
  createdBy: "finance",
  destination: "Goa",
  jobCode: "JC-9001-FC",
  status: "Open" as const,
  updatedAt: NOW,
};
type Expense = Pick<Doc<"expenseEntries">, "amount" | "currency">;

function harness() {
  return convexTest({ modules, schema, transactionLimits: true });
}
type Harness = ReturnType<typeof harness>;

async function seed(t: Harness, expenses: Expense[]) {
  const ids = await t.run(async (ctx) => {
    const email = "finance@finance-currency.test";
    await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: "finance",
      createdAt: NOW,
      email,
      emailNormalized: email,
      name: "Synthetic Finance",
      roles: ["Finance"],
      updatedAt: NOW,
    });
    await ctx.db.insert("authIdentityLinks", {
      canonicalAuthUserId: `${ISSUER}|finance`,
      createdAt: NOW,
      legacyAuthUserId: "finance",
      status: "linked",
      updatedAt: NOW,
    });
    return await Promise.all(
      expenses.map((expense) =>
        ctx.db.insert("expenseEntries", {
          ...expense,
          approvalStatus: "Approved",
          category: "Hotel",
          createdAt: NOW,
          createdBy: "finance",
          paidBy: "Employee",
          reimbursementStatus: "Pending",
          updatedAt: NOW,
        })
      )
    );
  });
  const finance = t.withIdentity({
    email: "finance@finance-currency.test",
    issuer: ISSUER,
    subject: "finance",
    tokenIdentifier: `${ISSUER}|finance`,
  });
  return { finance, ids };
}

async function rebuild(t: Harness, force = false) {
  await t.mutation(internal.crm.metricAggregates.reconcileAll, { force });
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
}

async function sync(t: Harness, sourceId: Id<"expenseEntries">) {
  await t.mutation(internal.crm.metricAggregates.syncEntity, {
    sourceId,
    sourceType: "expenseEntries",
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("Finance keeps one total per currency", () => {
  test("a rebuild counts every record of one month, each in its own currency", async () => {
    const t = harness();
    const { finance } = await seed(t, [
      ...Array.from({ length: 30 }, () => ({ amount: 1000, currency: "INR" as const })),
      ...Array.from({ length: 5 }, () => ({ amount: 100, currency: "USD" as const })),
      { amount: 7 },
    ]);
    await rebuild(t);
    const { fundProjections, summary } = await finance.query(
      api.crm.finance.getFinanceOverview,
      {}
    );
    expect(summary).toMatchObject({
      approvedExpenses: 30_007,
      approvedExpensesOtherCurrencies: [{ amount: 500, currency: "USD" }],
    });
    expect(fundProjections.pendingReimbursementsOtherCurrencies).toEqual([
      { amount: 500, currency: "USD" },
    ]);
    const buckets = await t.run((ctx) => ctx.db.query("crmMetricBuckets").collect());
    const keys = buckets.map((bucket) => `${bucket.scope} ${bucket.periodKey}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  test("an expense whose currency is corrected moves to the other total", async () => {
    const t = harness();
    const { finance, ids } = await seed(t, [{ amount: 500, currency: "USD" }]);
    await rebuild(t);
    await t.run((ctx) => ctx.db.patch("expenseEntries", ids[0], { currency: "INR" }));
    await sync(t, ids[0]);
    const { summary } = await finance.query(api.crm.finance.getFinanceOverview, {});
    expect(summary.approvedExpenses).toBe(500);
    expect(summary).not.toHaveProperty("approvedExpensesOtherCurrencies");
  });

  test("a forced rebuild takes other currencies out of totals stored as INR", async () => {
    const t = harness();
    const { finance, ids } = await seed(t, [
      { amount: 1000, currency: "INR" },
      { amount: 500, currency: "USD" },
      { amount: 200, currency: "USD" },
      { amount: 90, currency: "AED" },
    ]);
    // Stored before this change, every amount went into the one total.
    await t.run(async (ctx) => {
      await Promise.all(ids.map((id) => ctx.db.patch("expenseEntries", id, { currency: "INR" })));
    });
    await rebuild(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("expenseEntries", ids[1], { currency: "USD" });
      await ctx.db.patch("expenseEntries", ids[2], { currency: "USD" });
      await ctx.db.patch("expenseEntries", ids[3], { currency: "AED" });
    });
    const before = await finance.query(api.crm.finance.getFinanceOverview, {});
    expect(before.summary.approvedExpenses).toBe(1790);

    await rebuild(t, true);
    const after = await finance.query(api.crm.finance.getFinanceOverview, {});
    expect(after.summary).toMatchObject({
      approvedExpenses: 1000,
      approvedExpensesOtherCurrencies: [
        { amount: 700, currency: "USD" },
        { amount: 90, currency: "AED" },
      ],
    });
  });

  test("records removed in one month all leave the totals", async () => {
    const t = harness();
    const { finance, ids } = await seed(
      t,
      Array.from({ length: 6 }, () => ({ amount: 100, currency: "INR" as const }))
    );
    await rebuild(t);
    await t.run(async (ctx) => {
      await Promise.all(ids.slice(1).map((id) => ctx.db.delete("expenseEntries", id)));
    });
    await rebuild(t, true);
    const { summary } = await finance.query(api.crm.finance.getFinanceOverview, {});
    expect(summary.approvedExpenses).toBe(100);
  });

  test("a Job Card's profit leaves other currencies out and names them", async () => {
    const t = harness();
    const { finance, ids } = await seed(t, [
      { amount: 40_000, currency: "INR" },
      { amount: 500, currency: "USD" },
    ]);
    const jobCardId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("jobCards", JOB);
      await Promise.all(
        ids.map((expense) => ctx.db.patch("expenseEntries", expense, { jobCardId: id }))
      );
      return id;
    });
    await rebuild(t);
    const { page } = await finance.query(api.crm.finance.listFinancePnl, { paginationOpts: PAGE });
    expect(page).toMatchObject([
      {
        expense: 40_000,
        expenseOtherCurrencies: [{ amount: 500, currency: "USD" }],
        id: jobCardId,
        profit: -40_000,
      },
    ]);
  });
});
