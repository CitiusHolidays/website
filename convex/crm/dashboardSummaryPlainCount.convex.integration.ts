import { fromAny } from "@total-typescript/shoehorn";
import type { FunctionArgs } from "convex/server";
import { expect, test } from "vitest";
import { api } from "../_generated/api";
import type { QueryCtx } from "../_generated/server";
import { getPortalSummary } from "./dashboard";
import { buildCompany, NOW, type PersonKey, TODAY } from "./dashboardRows.fixture";
import { canSeeQueryRecord } from "./lib/recordScope";

// Synthetic data only. The home's figures beside a plain count of every query in the database, so
// that nothing here knows which index the home used to find a row.

type Args = FunctionArgs<typeof api.crm.dashboard.getPortalSummary>;
interface Handler {
  _handler: (
    ctx: QueryCtx,
    args: Args
  ) => Promise<{
    metrics: { activeQueries: number; confirmedJobs: number };
    partialTotals: string[];
  }>;
}

const PEOPLE = [
  "cement",
  "colleague",
  "contracting",
  "sales",
  "ticketing",
] as const satisfies PersonKey[];
const PERIODS = [undefined, { from: "2026-12-01", to: TODAY }];
const SIZE = { jobCards: 20, proposals: 20, queries: 420, salesShare: 0.5, totalsPublished: true };

test.each([1, 2, 4])("company %i: every figure is the plain count of the rows", async (seed) => {
  const company = await buildCompany({ ...SIZE, seed });
  await company.t.run(async (ctx) => {
    const staff = await ctx.db.query("staffUsers").collect();
    const idOf = (key: PersonKey) => staff.find(({ email }) => email.startsWith(key))?._id;
    // Queries that are one person's by every route at once, on the newest page and behind it.
    const queries = await ctx.db.query("queries").collect();
    await Promise.all(
      [3, 40, 200, 300, 419].map((index) =>
        ctx.db.patch("queries", queries[index]._id, {
          contractingOwnerId: idOf("sales"),
          createdBy: company.login("sales"),
          salesOwnerId: company.login("sales"),
          ticketingOwnerId: idOf("sales"),
        })
      )
    );
  });
  for (const person of PEOPLE) {
    for (const dateRange of PERIODS) {
      const { access, queries, summary } = await company.as(person).run(async (ctx) => ({
        access: await ctx.runQuery(api.crm.staff.getMyPortalAccess, {}),
        queries: await ctx.db.query("queries").collect(),
        summary: await fromAny<Handler, unknown>(getPortalSummary)._handler(
          fromAny<QueryCtx, unknown>(ctx),
          { dateRange, referenceDate: TODAY, referenceNow: NOW }
        ),
      }));
      if (!access) {
        throw new Error("no access");
      }
      const since = dateRange ? Date.parse(`${dateRange.from}T00:00:00Z`) : 0;
      const own = queries.filter((row) => row.createdAt >= since && canSeeQueryRecord(access, row));
      const { activeQueries, confirmedJobs } = summary.metrics;
      expect({ activeQueries, confirmedJobs, person }).toEqual({
        activeQueries: own.filter(
          ({ salesStatus }) => !["Order Confirmed", "Order Lost"].includes(salesStatus)
        ).length,
        confirmedJobs: own.filter(
          ({ contractingStatus, salesStatus }) =>
            salesStatus === "Order Confirmed" || contractingStatus === "Order Confirmed"
        ).length,
        person,
      });
    }
  }
});

test("with more queries made for a colleague than are read, the newest ones are counted", async () => {
  const company = await buildCompany({ ...SIZE, jobCards: 0, proposals: 0, queries: 900, seed: 1 });
  await company.t.run(async (ctx) => {
    const queries = await ctx.db.query("queries").collect();
    await Promise.all(
      queries.map(({ _id }) =>
        ctx.db.patch("queries", _id, {
          createdBy: company.login("sales"),
          salesOwnerId: company.login("colleague"),
          salesOwnerName: undefined,
        })
      )
    );
  });
  const [rows, { metrics, partialTotals }] = await Promise.all([
    company.t.run((ctx) => ctx.db.query("queries").collect()),
    company.as("sales").run((ctx) =>
      fromAny<Handler, unknown>(getPortalSummary)._handler(fromAny<QueryCtx, unknown>(ctx), {
        referenceDate: TODAY,
        referenceNow: NOW,
      })
    ),
  ]);
  const newest = rows.slice(-480);
  expect(metrics.activeQueries).toBe(
    newest.filter(({ salesStatus }) => salesStatus === "Proposal in discussion").length
  );
  expect(partialTotals).toContain("activeQueries");
});

test.each([
  ["salesOwnerName", "sales", "meera  SALES"],
  ["contractingOwnerName", "contracting", " Asha Costing"],
] as const)(
  "an old query that is theirs by %s only is counted once",
  async (field, person, name) => {
    const company = await buildCompany({ ...SIZE, salesShare: 0, seed: 1 });
    const read = () =>
      company.as(person).run((ctx) =>
        fromAny<Handler, unknown>(getPortalSummary)._handler(fromAny<QueryCtx, unknown>(ctx), {
          referenceDate: TODAY,
          referenceNow: NOW,
        })
      );
    const before = await read();
    await company.t.run(async (ctx) => {
      const [oldest] = await ctx.db.query("queries").withIndex("by_createdAt").take(1);
      await ctx.db.patch("queries", oldest._id, {
        contractingOwnerId: undefined,
        contractingOwnerName: undefined,
        createdBy: company.login("colleague"),
        salesOwnerId: undefined,
        salesOwnerName: undefined,
        ticketingOwnerId: undefined,
        [field]: name,
        salesStatus: "Proposal in discussion",
      });
    });
    const { metrics, partialTotals } = await read();
    expect(metrics.activeQueries).toBe(before.metrics.activeQueries + 1);
    expect(partialTotals).toEqual([]);
  }
);

test("with more names to look through than are read, the totals say that they are cut", async () => {
  const company = await buildCompany({ ...SIZE, jobCards: 0, proposals: 0, queries: 900, seed: 1 });
  await company.t.run(async (ctx) => {
    const queries = await ctx.db.query("queries").withIndex("by_createdAt").take(500);
    await Promise.all(
      queries.map(({ _id }) =>
        ctx.db.patch("queries", _id, {
          createdBy: company.login("colleague"),
          salesOwnerId: undefined,
          salesOwnerName: "Somebody Else",
        })
      )
    );
  });
  const { partialTotals } = await company.as("sales").run((ctx) =>
    fromAny<Handler, unknown>(getPortalSummary)._handler(fromAny<QueryCtx, unknown>(ctx), {
      referenceDate: TODAY,
      referenceNow: NOW,
    })
  );
  expect(partialTotals).toContain("activeQueries");
});
