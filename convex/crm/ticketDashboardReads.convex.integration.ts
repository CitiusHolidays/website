import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import schema from "../schema";
import { modules } from "../test.setup";
import { METRIC_VERSION } from "./metricAggregates";
import { loadSourceDocument, syncProjection } from "./metricProjection";
import { handleDashboard } from "./ticketingDashboardReads";
import { handleListTickets } from "./ticketReads";

const ISSUER = "https://ticket-dashboard.test";
const NOW = Date.parse("2026-12-21T06:00:00Z");
const DAY = 86_400_000;
const TWO_MONTHS = { from: "2026-10-22", to: "2026-12-21" };

type Role = Doc<"staffUsers">["roles"][number];
type JobCardFields = (
  staffId: Id<"staffUsers">,
  index: number,
  /** One query of the person's, for the Job Cards that should have it. */
  queryId: Id<"queries">
) => Partial<Doc<"jobCards">>;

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
    const queryId = await ctx.db.insert("queries", {
      clientName: "Acme",
      contractingStatus: "Order Confirmed",
      createdAt: 1000,
      createdBy: "auth-someone",
      paxCount: 2,
      queryCode: "Q-1",
      queryType: "MICE",
      salesStatus: "Order Confirmed",
      ticketingOwnerId: staffId,
      travelType: "Domestic Travel",
      updatedAt: 1000,
    });
    // One after the other, because each record adds to the stored totals of the ones before.
    await Array.from({ length: count }, (_, index) => index).reduce(async (earlier, index) => {
      await earlier;
      await addJobCard(ctx, index, fields(staffId, index, queryId));
    }, Promise.resolve());
  });
  const read = (dateRange?: typeof TWO_MONTHS) =>
    actor.run(async (ctx) => {
      const counted = countReads(ctx);
      const { aggregateCoverage, issued, pnrCount } = await handleDashboard(counted.ctx, {
        dateRange,
        referenceNow: NOW,
      });
      const { page } = await handleListTickets(ctx, {
        paginationOpts: { cursor: null, numItems: 100 },
      });
      return {
        complete: aggregateCoverage.complete,
        issued,
        listed: page.length,
        pnrCount,
        reads: counted.reads(),
      };
    });
  /** Job Cards of other people, with nothing on them. */
  const addBare = (more: number) =>
    t.run(async (ctx) => {
      await Promise.all(
        Array.from({ length: more }, (_, index) =>
          ctx.db.insert("jobCards", {
            clientName: "Acme",
            confirmedPax: 2,
            createdAt: 1000 + index,
            createdBy: "auth-someone",
            jobCode: `JC-B${index}`,
            status: "Open",
            updatedAt: 1000,
          })
        )
      );
    });
  return { addBare, read };
}

async function addJobCard(ctx: MutationCtx, index: number, fields: Partial<Doc<"jobCards">>) {
  const createdAt = fields.createdAt ?? NOW - (index % 60) * DAY;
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

  /** The first Job Card is the person's own and new; the others are 200 days old. */
  const withOlder = (role: Role, fields: ((id: Id<"staffUsers">) => Partial<Doc<"jobCards">>)[]) =>
    setUp(role, fields.length + 1, (id, index) =>
      index === 0
        ? { operationsOwnerId: id }
        : { ...fields[index - 1](id), createdAt: NOW - 200 * DAY }
    );

  test.each([
    { fields: [(id) => ({ collaboratorStaffIds: [id] })], how: "they were added to" },
    { fields: [() => ({ operationsOwnerName: " person " })], how: "that names them without an id" },
    {
      // The id is a colleague's, but the list still goes by the name.
      fields: [() => ({ contractingOwnerId: "someone", contractingOwnerName: "Person" })],
      how: "that names them beside another id",
    },
  ] satisfies { fields: ((id: Id<"staffUsers">) => Partial<Doc<"jobCards">>)[]; how: string }[])(
    "an old Job Card $how is counted, though nothing recent points to it",
    async ({ fields }) => {
      const { read } = await withOlder("Operations", fields);
      expect(await read()).toMatchObject({ complete: true, issued: 2, listed: 2, pnrCount: 2 });
    }
  );

  test("both Job Cards of one query are counted when only one names the person", async () => {
    const { read } = await setUp("Ticketing", 2, (id, index, queryId) => ({
      createdAt: NOW - index * 200 * DAY,
      queryId,
      ticketingOwnerId: index === 0 ? id : undefined,
    }));
    expect(await read()).toMatchObject({ complete: true, issued: 2, listed: 2, pnrCount: 2 });
  });

  test("a Cement role that owns the ticketing of another Job Card too counts the Cement one", async () => {
    const { read } = await setUp("Operations Cement", 2, (id, index) => ({
      queryType: index === 0 ? "Cement" : "MICE",
      ticketingOwnerId: id,
    }));
    expect(await read()).toMatchObject({ complete: true, issued: 1, listed: 1, pnrCount: 1 });
  });

  test("a company with more Job Cards than one read takes gets no number, not a short one", async () => {
    const { addBare, read } = await setUp("Operations", 1, (id) => ({ operationsOwnerId: id }));
    await addBare(1499);
    expect(await read()).toMatchObject({ complete: true, issued: 1 });
    await addBare(1);
    expect(await read()).toMatchObject({ complete: false, issued: 0 });
  });
});
