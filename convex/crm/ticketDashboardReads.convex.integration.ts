import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import schema from "../schema";
import { modules } from "../test.setup";
import { METRIC_VERSION } from "./metricAggregates";
import { loadSourceDocument, syncProjection } from "./metricProjection";
import { handleDashboard } from "./ticketingDashboardReads";

const ISSUER = "https://ticket-dashboard.test";
const NOW = Date.parse("2026-12-21T06:00:00Z");
const DAY = 86_400_000;
const TWO_MONTHS = { from: "2026-10-22", to: "2026-12-21" };

type Role = Doc<"staffUsers">["roles"][number];
type JobCardFields = (staffId: Id<"staffUsers">) => Partial<Doc<"jobCards">>;

/** `count` Job Cards with one ticket and one PNR each, over 60 days, with their stored totals. */
async function setUp(role: Role, count: number, fields: JobCardFields) {
  const t = convexTest({ modules, schema });
  const authUserId = `${ISSUER}|person`;
  const actor = t.withIdentity({
    email: "person@example.invalid",
    issuer: ISSUER,
    subject: "person",
    tokenIdentifier: authUserId,
  });
  await t.run(async (ctx) => {
    const staffId = await ctx.db.insert("staffUsers", {
      active: true,
      authUserId,
      createdAt: 1000,
      email: "person@example.invalid",
      emailNormalized: "person@example.invalid",
      name: "Person",
      roles: [role],
      updatedAt: 1000,
    });
    await ctx.db.insert("crmMetricPublications", {
      generation: 1,
      key: "global",
      metricVersion: METRIC_VERSION,
      publishedAt: NOW,
    });
    // One after the other, because each record adds to the stored totals of the ones before.
    await Array.from({ length: count }, (_, index) => index).reduce(async (earlier, index) => {
      await earlier;
      await addJobCard(ctx, index, fields(staffId));
    }, Promise.resolve());
  });
  const read = (dateRange?: typeof TWO_MONTHS) =>
    actor.run(async (ctx) => {
      const counted = countReads(ctx);
      const { aggregateCoverage, issued, pnrCount } = await handleDashboard(counted.ctx, {
        dateRange,
        referenceNow: NOW,
      });
      return { complete: aggregateCoverage.complete, issued, pnrCount, reads: counted.reads() };
    });
  return { read };
}

async function addJobCard(ctx: MutationCtx, index: number, fields: Partial<Doc<"jobCards">>) {
  const createdAt = NOW - (index % 60) * DAY;
  const base = { createdAt, createdBy: "auth-someone", updatedAt: createdAt };
  const jobCardId = await ctx.db.insert("jobCards", {
    ...base,
    clientName: "Acme",
    confirmedPax: 2,
    jobCode: `JC-${index}`,
    status: "Open",
    ...fields,
  });
  const ticketId = await ctx.db.insert("tickets", {
    ...base,
    jobCardId,
    paymentType: "Company Paid",
    ticketStatus: "Issued",
  });
  const pnrId = await ctx.db.insert("pnrs", {
    ...base,
    airline: "AI",
    issuedSeats: 1,
    jobCardId,
    pnrCode: `P${index}`,
    route: "DEL-DPS",
    totalSeats: 2,
  });
  await syncProjection(
    ctx,
    "tickets",
    ticketId,
    await loadSourceDocument(ctx, "tickets", ticketId)
  );
  await syncProjection(ctx, "pnrs", pnrId, await loadSourceDocument(ctx, "pnrs", pnrId));
}

/** The same context, with every index range that is started counted. */
function countReads(ctx: QueryCtx) {
  let reads = 0;
  const query: typeof ctx.db.query = (table) => {
    reads += 1;
    return ctx.db.query(table);
  };
  const db = { ...ctx.db, query };
  return { ctx: { ...ctx, db }, reads: () => reads };
}

describe("The Ticket Dashboard of somebody who opens only some Job Cards", () => {
  test.each([
    { fields: (id) => ({ operationsOwnerId: id }), perJobCard: 1, role: "Operations" },
    { fields: (id) => ({ ticketingOwnerId: id }), perJobCard: 0, role: "Ticketing" },
  ] satisfies { fields: JobCardFields; perJobCard: number; role: Role }[])(
    "$role: each further Job Card costs at most $perJobCard read, for all dates and for two months",
    async ({ fields, perJobCard, role }) => {
      const [few, many] = await Promise.all([setUp(role, 10, fields), setUp(role, 40, fields)]);
      for (const dates of [undefined, TWO_MONTHS]) {
        const [small, large] = await Promise.all([few.read(dates), many.read(dates)]);
        expect(small).toMatchObject({ complete: true, issued: 10, pnrCount: 10 });
        expect(large).toMatchObject({ complete: true, issued: 40, pnrCount: 40 });
        expect(large.reads - small.reads).toBeLessThanOrEqual(30 * perJobCard);
      }
    }
  );

  test("Job Cards somebody was added to are counted, though no index leads to them", async () => {
    const { read } = await setUp("Operations", 6, (id) => ({ collaboratorStaffIds: [id] }));
    expect(await read()).toMatchObject({ complete: true, issued: 6, pnrCount: 6 });
  });
});
