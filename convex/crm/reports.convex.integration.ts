import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { METRIC_VERSION } from "./metricAggregates";

const ISSUER = "https://reports.test";

type Role = Doc<"staffUsers">["roles"][number];

function setup() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const staff = async (roles: Role[]) => {
    const authUserId = `${ISSUER}|reader`;
    await t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId,
        createdAt: 1000,
        email: "reader@example.invalid",
        emailNormalized: "reader@example.invalid",
        location: "Mumbai",
        name: "Reader",
        roles,
        updatedAt: 1000,
      })
    );
    const actor = t.withIdentity({
      issuer: ISSUER,
      subject: "reader",
      tokenIdentifier: authUserId,
    });
    return () => actor.query(api.crm.reports.overview, {});
  };
  const invoices = (count: number) =>
    t.run(async (ctx) => {
      const jobCardId: Id<"jobCards"> = await ctx.db.insert("jobCards", {
        clientName: "Acme",
        confirmedPax: 2,
        createdAt: 1000,
        createdBy: "someone",
        jobCode: "JC-1",
        status: "Open",
        updatedAt: 1000,
      });
      for (let index = 0; index < count; index += 1) {
        await ctx.db.insert("invoices", {
          balanceAmount: 500,
          createdAt: 1000 + index,
          createdBy: "someone",
          expectedAmount: 500,
          invoiceNumber: `INV-${index}`,
          jobCardId,
          receivedAmount: 0,
          status: "Generated",
          updatedAt: 1000,
        });
      }
    });
  const enquiry = (salesStatus: Doc<"queries">["salesStatus"], createdBy = "someone") =>
    t.run((ctx) =>
      ctx.db.insert("queries", {
        budgetAmount: 100,
        clientName: "Acme",
        contractingStatus: salesStatus === "Order Confirmed" ? "Order Confirmed" : "Query Received",
        createdAt: 1000,
        createdBy,
        paxCount: 1,
        queryCode: "Q-1",
        queryType: "MICE",
        salesStatus,
        travelType: "Domestic Travel",
        updatedAt: 1000,
      })
    );
  const publish = (values: Record<string, number>) =>
    t.run(async (ctx) => {
      await ctx.db.insert("crmMetricPublications", {
        generation: 1,
        key: "global",
        metricVersion: METRIC_VERSION,
        publishedAt: 1000,
      });
      await ctx.db.insert("crmMetricBuckets", {
        periodKey: "1970-01",
        periodType: "month",
        scope: "all",
        updatedAt: 1000,
        values,
      });
    });
  return { enquiry, invoices, publish, staff };
}

const READERS: Role[] = [
  "Accounts",
  "Accounts Head",
  "Admin",
  "Director Cement",
  "Directors",
  "Finance",
];

for (const role of READERS) {
  for (const [count, shown, cut] of [
    [0, 0, false],
    [1, 500, false],
    [240, 120_000, false],
    [241, 120_000, true],
  ] as const) {
    test(`${role}: revenue from ${count} invoices, before stored totals are ready, says if it is cut`, async () => {
      const f = setup();
      const [overview] = await Promise.all([f.staff([role]), f.invoices(count)]);
      const report = await overview();
      expect(report.aggregateCoverage).toMatchObject({ complete: false, detailRowLimit: 240 });
      expect(report.summary.confirmedRevenue).toBe(shown);
      expect(report.cut).toEqual({ headcount: false, totals: cut });
    });
  }
}

test("stored totals are whole, however many records there are", async () => {
  const f = setup();
  const [overview] = await Promise.all([
    f.staff(["Directors"]),
    f.invoices(241),
    f.publish({ "invoices.expected": 120_500 }),
  ]);
  const report = await overview();
  expect(report.aggregateCoverage.complete).toBe(true);
  expect(report.summary.confirmedRevenue).toBe(120_500);
  expect(report.cut.totals).toBe(false);
});

const CONFIRMED_ONLY = new Set<Role>(["Accounts", "Finance"]);

for (const role of READERS) {
  test(`${role}: the report says whether it counts confirmed queries alone`, async () => {
    const f = setup();
    const overview = await f.staff([role]);
    await Promise.all([
      f.enquiry("Order Confirmed"),
      f.enquiry("Order Lost", `${ISSUER}|reader`),
      f.enquiry("Proposal in discussion", `${ISSUER}|reader`),
    ]);
    const confirmedOnly = CONFIRMED_ONLY.has(role);
    const expected = {
      confirmedOnly,
      confirmedQueries: 1,
      confirmedRevenue: 0,
      lostQueries: confirmedOnly ? 0 : 1,
      totalPipelineBudget: confirmedOnly ? 100 : 300,
    };
    expect((await overview()).summary).toEqual(expected);
    // The same figures once the stored totals take over.
    await f.publish({
      "queries.confirmed": 1,
      "queries.lost": 1,
      "queries.type.MICE.budget": 300,
      "queries.type.MICE.confirmed": 1,
      "queries.type.MICE.confirmedBudget": 100,
      "queries.type.MICE.count": 3,
    });
    expect((await overview()).summary).toEqual(expected);
  });
}
