import { fromAny } from "@total-typescript/shoehorn";
import type { FunctionArgs } from "convex/server";
import { expect, test } from "vitest";
import type { api } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { getPortalSummary } from "./dashboard";
import { buildCompany, countReads, NOW, type PersonKey, TODAY } from "./dashboardRows.fixture";

const PAGE = 240;
const SIZE = {
  jobCards: 188,
  proposals: 188,
  queries: 330,
  salesShare: 0.45,
  seed: 7,
  totalsPublished: true,
};

interface Summary {
  metrics: { activeQueries: number; confirmedJobs: number; proposalsSent: number };
  partialTotals: string[];
}
interface Handler {
  _handler: (
    ctx: QueryCtx,
    args: FunctionArgs<typeof api.crm.dashboard.getPortalSummary>
  ) => Promise<Summary>;
}

type Company = Awaited<ReturnType<typeof buildCompany>>;

/** The summary one person gets, and the rows of each table that it took. */
const readSummary = (
  company: Company,
  person: PersonKey,
  dateRange?: { from: string; to: string }
) =>
  company.as(person).run(async (ctx) => {
    const { ctx: counted, reads } = countReads(fromAny<QueryCtx, unknown>(ctx));
    const summary = await fromAny<Handler, unknown>(getPortalSummary)._handler(counted, {
      dateRange,
      referenceDate: TODAY,
      referenceNow: NOW,
    });
    return { reads, summary };
  });

/** Every query, newest first, as the page of the home reads them. */
const allQueries = async (company: Company) =>
  (await company.t.run((ctx) => ctx.db.query("queries").collect())).sort(
    (a, b) => b.createdAt - a.createdAt || b._creationTime - a._creationTime
  );

const open = (rows: Doc<"queries">[]) =>
  rows.filter(({ salesStatus }) => salesStatus === "Proposal in discussion").length;

test("a salesperson's older queries are each read once, behind the newest page", async () => {
  const company = await buildCompany(SIZE);
  const queries = await allQueries(company);
  const me = company.login("sales");
  const page = queries.slice(0, PAGE);
  const edge = page[PAGE - 1]?.createdAt;
  const isMine = (row: Doc<"queries">) => row.createdBy === me || row.salesOwnerId === me;
  const mine = queries.filter(isMine);
  const older = queries.slice(PAGE).filter(isMine);
  const forColleague = (row: Doc<"queries">) => row.createdBy === me && row.salesOwnerId !== me;
  // The page's own rows that are read again: made for a colleague, or as old as its oldest row.
  const again = page.filter(
    (row) => (forColleague(row) && row.salesOwnerId) || (isMine(row) && row.createdAt === edge)
  );
  // The data holds each kind the reads have to find, and a moment that the page cuts in two.
  expect(older.some(forColleague)).toBe(true);
  expect(older.some((row) => row.createdBy !== me)).toBe(true);
  expect(queries[PAGE]?.createdAt).toBe(edge);

  const { reads, summary } = await readSummary(company, "sales");
  expect(reads.rows.queries).toBe(PAGE + older.length + again.length);
  expect(again.length).toBeLessThan(older.length);
  expect(summary.metrics.activeQueries).toBe(open(mine));
  expect(summary.partialTotals).toEqual([]);
});

test("stored days are read only for those whose changes come from them", async () => {
  const company = await buildCompany(SIZE);
  // Three stored months say whether the totals are complete and when they were last updated.
  expect((await readSummary(company, "sales")).reads.rows.crmMetricBuckets).toBe(3);
});

test.each(["sales", "contracting", "ticketing"] as const)(
  "%s leads no group, so nothing is read to find one",
  async (person) => {
    const { rows } = (await readSummary(await buildCompany(SIZE), person)).reads;
    expect([rows.tourManagerAssignments, rows.travelBatches]).toEqual([undefined, undefined]);
  }
);

test.each([
  [["Admin", "Tour Manager"]],
  [["Operations Head", "Tour Manager"]],
  [["Operations Head", "Operations Cement"]],
] satisfies [Doc<"staffUsers">["roles"]][])(
  "%j cannot have one group, so nothing is read to find one",
  async (roles) => {
    const company = await buildCompany(SIZE);
    await company.t.run(async (ctx) => {
      const staff = await ctx.db.query("staffUsers").collect();
      const person = staff.find(({ email }) => email.startsWith("tourManager"));
      if (person) {
        await ctx.db.patch("staffUsers", person._id, { roles });
      }
    });
    const { rows } = (await readSummary(company, "tourManager")).reads;
    expect(rows.tourManagerAssignments).toBeUndefined();
  }
);

test("a tour manager without another role is looked up once", async () => {
  const company = await buildCompany(SIZE);
  const led = await company.t.run(
    async (ctx) => (await ctx.db.query("tourManagerAssignments").collect()).length
  );
  const { rows } = (await readSummary(company, "tourManager")).reads;
  expect(rows.tourManagerAssignments).toBe(led);
});

const PERIOD = { from: "2026-12-01", to: TODAY };
/** Rows of `queries`, then active and confirmed queries and sent proposals. */
const EXPECTED = [
  ["sales", undefined, 301, [74, 45, 72]],
  ["sales", PERIOD, 407, [51, 29, 72]],
  ["contracting", undefined, 287, [35, 25, 59]],
  ["contracting", PERIOD, 346, [26, 16, 59]],
  ["ticketing", undefined, 282, [26, 15, 23]],
  ["ticketing", PERIOD, 313, [17, 9, 23]],
  ["tourManager", undefined, 113, [0, 0, 0]],
  ["tourManager", PERIOD, 113, [0, 0, 0]],
  ["cement", undefined, 254, [19, 10, 14]],
  ["cement", PERIOD, 272, [13, 8, 14]],
] as const;

for (const [person, period, rows, figures] of EXPECTED) {
  test(`${person}${period ? " in a period" : ""}: the figures stay whole on ${rows} query rows`, async () => {
    const { reads, summary } = await readSummary(await buildCompany(SIZE), person, period);
    const { activeQueries, confirmedJobs, proposalsSent } = summary.metrics;
    expect([activeQueries, confirmedJobs, proposalsSent]).toEqual(figures);
    expect(summary.partialTotals).toEqual([]);
    expect(reads.rows.queries).toBe(rows);
  });
}

test.each([
  ["salesOwnerName", []],
  // No index leads to this name, so an older one may be missing.
  ["ticketingOwnerName", ["activeQueries", "confirmedJobs", "proposalsSent"]],
] as const)("a query that is theirs by %s only is counted, and cuts %j", async (field, cut) => {
  const company = await buildCompany(SIZE);
  await company.t.run(async (ctx) => {
    const [newest] = await ctx.db.query("queries").withIndex("by_createdAt").order("desc").take(1);
    await ctx.db.patch("queries", newest._id, {
      createdBy: company.login("colleague"),
      salesOwnerId: undefined,
      [field]: " meera  SALES",
      salesStatus: "Proposal in discussion",
    });
  });
  const queries = await allQueries(company);
  const me = company.login("sales");
  const mine = queries.filter((row) => row.createdBy === me || row.salesOwnerId === me);
  const { summary } = await readSummary(company, "sales");
  expect(summary.metrics.activeQueries).toBe(open(mine) + 1);
  expect(summary.partialTotals).toEqual(cut);
});

test("someone with more queries than one read may take is shown the newest and told so", async () => {
  const company = await buildCompany({
    ...SIZE,
    jobCards: 0,
    proposals: 0,
    queries: 900,
    salesShare: 0.7,
  });
  const { reads, summary } = await readSummary(company, "sales");
  expect(summary.partialTotals).toContain("activeQueries");
  // The page and two full reads, less what the page already held.
  expect(reads.rows.queries).toBeLessThan(PAGE + 480 + 480);
});
