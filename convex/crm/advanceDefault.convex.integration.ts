import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

/** The advance Finance expects from a trip: by its terms, or 70 percent when none were agreed. */
const NOW = Date.parse("2026-11-12T06:00:00Z");

test.each<[string, Doc<"jobCards">["paymentTerms"], number]>([
  ["without terms", undefined, 700],
  [
    "with terms of 90 percent",
    { label: "FIT", maxAdvancePercent: 100, minAdvancePercent: 90 },
    900,
  ],
])("a trip %s", async (_what, paymentTerms, expected) => {
  const t = convexTest({ modules, schema });
  const filed = { createdAt: NOW, createdBy: "made-up", updatedAt: NOW };
  const invoiceId = await t.run(async ({ db }) => {
    const jobCardId = await db.insert("jobCards", {
      ...filed,
      clientName: "Made-up Mills",
      confirmedPax: 2,
      jobCode: "JC-1",
      paymentTerms,
      status: "Open",
    });
    return await db.insert("invoices", {
      ...filed,
      balanceAmount: 1000,
      expectedAmount: 1000,
      hasOutstandingBalance: true,
      invoiceNumber: "INV-1",
      jobCardId,
      receivedAmount: 0,
      status: "Generated",
    });
  });
  await t.mutation(internal.crm.metricAggregates.enqueueDirtySources, {
    sourceIds: [String(invoiceId)],
    sourceType: "invoices",
  });
  await t.mutation(internal.crm.metricAggregates.processDirtyUnit, {});
  const kept = await t.run(async ({ db }) =>
    (await db.query("crmMetricProjections").collect()).map((row) => JSON.stringify(row))
  );
  expect(kept.join()).toContain(`"invoices.advancePipeline":${expected}`);
});
