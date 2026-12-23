import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { type MetricHarness, metricHarness, NOW } from "./metric.fixture";
import { METRIC_VERSION } from "./metricAggregates";
import type { MetricSourceType, MetricValues } from "./metricTypes";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

/** Stores a record's totals the way an earlier release did, as already counted at this version. */
async function storedBefore(
  { t }: MetricHarness,
  sourceType: MetricSourceType,
  records: { id: string; values: MetricValues }[]
) {
  const day = "2026-12-15";
  const scopes = ["all"];
  await t.run(async (ctx) => {
    const total: MetricValues = {};
    for (const { id, values } of records) {
      for (const [key, value] of Object.entries(values)) {
        total[key] = (total[key] ?? 0) + value;
      }
      await ctx.db.insert("crmMetricProjections", {
        day,
        fingerprint: JSON.stringify({
          day,
          scopes,
          values: Object.fromEntries(
            Object.entries(values).sort(([left], [right]) => left.localeCompare(right))
          ),
        }),
        scopes,
        sourceId: id,
        sourceType,
        updatedAt: NOW,
        values,
      });
    }
    await ctx.db.insert("crmMetricBuckets", {
      periodKey: day,
      periodType: "day",
      scope: "all",
      updatedAt: NOW,
      values: total,
    });
    await ctx.db.insert("crmMetricBuckets", {
      periodKey: day.slice(0, 7),
      periodType: "month",
      scope: "all",
      updatedAt: NOW,
      values: total,
    });
    await ctx.db.insert("crmMetricReadiness", {
      completedSourceTypes: [],
      generation: 1,
      key: "global",
      lastCompletedAt: NOW,
      lastCompletedGeneration: 1,
      lastCompletedMetricVersion: METRIC_VERSION,
      metricVersion: METRIC_VERSION,
      startedAt: NOW,
      updatedAt: NOW,
    });
    await ctx.db.insert("crmMetricPublications", {
      generation: 1,
      key: "global",
      metricVersion: METRIC_VERSION,
      publishedAt: NOW,
    });
  });
}

async function stages(admin: Awaited<ReturnType<MetricHarness["admin"]>>) {
  const [summary, pipeline] = await Promise.all([
    admin.query(api.crm.dashboard.getPortalSummary, { referenceNow: NOW }),
    admin.query(api.crm.queries.stageTotals, { pipeline: "sales" }),
  ]);
  return {
    home: Object.fromEntries(summary.pipelineSnapshot.map((row) => [row.stage, row.count])),
    pipeline: Object.fromEntries(
      pipeline.stages.map(({ stage, total }) => [
        stage,
        total.status === "available" ? total.count : total.reason,
      ])
    ),
  };
}

const CONFIRMED_WITHOUT_STAGE = {
  contractingStatus: "Order Confirmed",
  salesStatus: "Order Confirmed",
} as const satisfies Partial<Doc<"queries">>;
const CLOSED = {
  contractingStatus: "Order Lost",
  leadStage: "Closed",
  salesStatus: "Order Lost",
} as const satisfies Partial<Doc<"queries">>;
const RIGHT_STAGES = { Confirmation: 1, Inquiry: 0, Lost: 1, Negotiation: 0, Proposal: 0 };

test("the home and the Pipeline page count old Queries in the same stages", async () => {
  const h = metricHarness();
  const admin = await h.admin();
  await h.enquiry(CONFIRMED_WITHOUT_STAGE);
  await h.enquiry(CLOSED);
  await h.recount();
  expect(await stages(admin)).toEqual({ home: RIGHT_STAGES, pipeline: RIGHT_STAGES });
});

test("the forced recount moves unchanged old Queries to their stage, at the same version", async () => {
  const h = metricHarness();
  const admin = await h.admin();
  const [confirmed, closed] = [await h.enquiry(CONFIRMED_WITHOUT_STAGE), await h.enquiry(CLOSED)];
  await storedBefore(h, "queries", [
    {
      id: confirmed,
      values: {
        "queries.confirmed": 1,
        "queries.stage.Inquiry.count": 1,
        "queries.total": 1,
        "queries.type.MICE.confirmed": 1,
        "queries.type.MICE.count": 1,
      },
    },
    {
      id: closed,
      values: {
        "queries.lost": 1,
        "queries.stage.Closed.count": 1,
        "queries.total": 1,
        "queries.type.MICE.count": 1,
        "queries.type.MICE.lost": 1,
      },
    },
  ]);
  await h.recount();
  const before = await stages(admin);
  expect(before.home).toMatchObject({ Confirmation: 0, Inquiry: 1, Lost: 0 });
  // The Pipeline page shows no closed count rather than one from the old rule.
  expect(before.pipeline).toMatchObject({ Confirmation: "countsCatchingUp", Inquiry: 0 });

  await h.recount({ force: true });
  expect(await stages(admin)).toEqual({ home: RIGHT_STAGES, pipeline: RIGHT_STAGES });
  expect(await h.audit()).toMatchObject({ duplicatePeriods: 0, wrongAmounts: 0 });
});

test("expense approvals due leave out drafts, after the forced recount too", async () => {
  const h = metricHarness();
  const admin = await h.admin();
  const pending = { approvalStatus: "Pending", reimbursementStatus: "Not Submitted" } as const;
  const waiting = { ...pending, reimbursementStatus: "Pending" } as const;
  const ids = [
    await h.expense({ ...pending, amount: 1000 }),
    await h.expense({ ...waiting, amount: 200, submittedForApprovalAt: NOW }),
    // Approved by its manager before the submission time was kept: it waits for Finance.
    await h.expense({ ...waiting, amount: 30, managerReviewStatus: "Approved" }),
  ];
  await storedBefore(
    h,
    "expenseEntries",
    [1000, 200, 30].map((amount, index) => ({
      id: ids[index],
      values: { "expenseEntries.pendingApproval": amount },
    }))
  );
  const due = async () =>
    (await admin.query(api.crm.finance.getFinanceOverview, {})).fundProjections
      .pendingExpenseApprovals;
  await h.recount();
  expect(await due()).toBe(1230);
  await h.recount({ force: true });
  expect(await due()).toBe(230);
});

test("a draft joins the approvals due when it is submitted", async () => {
  const h = metricHarness();
  const admin = await h.admin();
  const { id } = await admin.mutation(api.crm.finance.createExpense, {
    amount: 700,
    category: "Hotel",
    paidBy: "Employee",
  });
  await h.recount();
  const due = async () => {
    await h.settle();
    const { fundProjections } = await admin.query(api.crm.finance.getFinanceOverview, {});
    return fundProjections.pendingExpenseApprovals;
  };
  expect(await due()).toBe(0);
  await admin.mutation(api.crm.finance.submitExpenseForApproval, { expenseId: id });
  expect(await due()).toBe(700);
});

test("the forced recount takes old USD out of the INR totals; the ordinary one does not", async () => {
  const h = metricHarness();
  const admin = await h.admin();
  await h.expense({ amount: 40_000 });
  const dollars = await h.expense({ amount: 500 });
  await h.recount();
  // The release before stored every currency under the rupee key, exactly like this one.
  await h.t.run((ctx) => ctx.db.patch("expenseEntries", dollars, { currency: "USD" }));
  const summary = async () => (await admin.query(api.crm.finance.getFinanceOverview, {})).summary;
  await h.recount();
  expect(await summary()).toMatchObject({ approvedExpenses: 40_500 });
  await h.recount({ force: true });
  expect(await summary()).toMatchObject({
    approvedExpenses: 40_000,
    approvedExpensesOtherCurrencies: [{ amount: 500, currency: "USD" }],
  });
});

test("a payment still reaches the totals when its month is stored twice", async () => {
  const h = metricHarness();
  const [admin, jobCardId] = await Promise.all([h.admin(), h.job()]);
  const [invoiceId] = [await h.invoice(jobCardId), await h.invoice(jobCardId)];
  await h.recount();
  await h.t.run(async (ctx) => {
    const month = (await ctx.db.query("crmMetricBuckets").collect()).find(
      (row) => row.scope === "all" && row.periodType === "month"
    );
    if (!month) {
      throw new Error("Fixture has no month");
    }
    // Two first saves of a month at one moment each stored it, with a part of the amounts.
    const { _creationTime, _id, ...copy } = month;
    await ctx.db.patch("crmMetricBuckets", month._id, {
      values: { ...month.values, "invoices.expected": 500 },
    });
    await ctx.db.insert("crmMetricBuckets", { ...copy, values: { "invoices.expected": 500 } });
    await ctx.db.patch("invoices", invoiceId, { expectedAmount: 800 });
  });
  expect((await h.audit()).duplicatePeriods).toBe(1);
  await h.t.mutation(internal.crm.metricAggregates.syncEntity, {
    sourceId: invoiceId,
    sourceType: "invoices",
  });
  expect(await h.audit()).toMatchObject({ duplicatePeriods: 0, wrongAmounts: 0 });
  const { summary } = await admin.query(api.crm.finance.getFinanceOverview, {});
  expect(summary.totalRevenue).toBe(1300);
});
