import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only.
const NOW = Date.parse("2026-12-01T06:00:00Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

async function storedTotals() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  await t.run((ctx) =>
    Promise.all(
      [1000, 250.1, 0.2].map((amount) =>
        ctx.db.insert("expenseEntries", {
          amount,
          approvalStatus: "Approved",
          category: "Hotel",
          createdAt: NOW,
          createdBy: "finance",
          paidBy: "Employee",
          reimbursementStatus: "Pending",
          updatedAt: NOW,
        })
      )
    )
  );
  await t.mutation(internal.crm.metricAggregates.reconcileAll, {});
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  return t;
}

test("totals that match their records have no differences", async () => {
  const t = await storedTotals();
  expect(await t.action(internal.crm.metricAudit.compareStoredTotals, {})).toEqual({
    duplicatePeriods: 0,
    examples: [],
    pendingChanges: false,
    records: 3,
    storedPeriods: 2,
    wrongAmounts: 0,
  });
});

test("a lost change and a doubled period are reported, and nothing is repaired", async () => {
  const t = await storedTotals();
  const readBuckets = () => t.run((ctx) => ctx.db.query("crmMetricBuckets").collect());
  const month = (await readBuckets()).find((bucket) => bucket.periodType === "month");
  const metric = Object.keys(month?.values ?? {}).find((key) => month?.values[key] > 1000);
  if (!(month && metric)) {
    throw new Error("Fixture has no monthly amount");
  }
  await t.run(async (ctx) => {
    await ctx.db.patch("crmMetricBuckets", month._id, {
      values: { ...month.values, [metric]: 1000 },
    });
    await ctx.db.insert("crmMetricBuckets", {
      periodKey: "2026-11",
      periodType: "month",
      scope: "all",
      updatedAt: NOW,
      values: {},
    });
    await ctx.db.insert("crmMetricBuckets", {
      periodKey: "2026-11",
      periodType: "month",
      scope: "all",
      updatedAt: NOW,
      values: { [metric]: 5 },
    });
  });
  const result = await t.action(internal.crm.metricAudit.compareStoredTotals, {});
  expect(result).toMatchObject({ duplicatePeriods: 1, wrongAmounts: 2 });
  expect(result.examples).toEqual([
    { correct: 0, metric, period: "all month 2026-11", shown: 5 },
    { correct: expect.closeTo(1250.3, 5), metric, period: "all month 2026-12", shown: 1000 },
  ]);
  const after = await readBuckets();
  expect(after.filter((bucket) => bucket.periodKey === "2026-11")).toHaveLength(2);
  expect(after.find((bucket) => bucket._id === month._id)?.values[metric]).toBe(1000);
});
