import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { getPipelineStage, getSalesPipelineStage } from "../../src/lib/portal/workflow";
import { api, internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import type { StaffRole } from "./lib/rolePolicy";
import { METRIC_VERSION } from "./metricAggregates";

const ISSUER = "https://auth.citius.test";
const OPEN_CONTRACTING_COLUMNS = [
  "Query Received",
  "Proposal in progress",
  "Proposal sent",
  "Change in destination",
  "Date/Destination Change Required",
];

type QuerySeed = Partial<Omit<Doc<"queries">, "_creationTime" | "_id">>;

function querySeed(overrides: QuerySeed = {}) {
  return {
    clientName: "Acme",
    contractingStatus: "Proposal in progress" as const,
    createdAt: Date.UTC(2026, 10, 5),
    createdBy: "someone_else",
    leadStage: "Negotiation" as const,
    paxCount: 10,
    queryCode: "Q-total",
    queryType: "MICE" as const,
    salesStatus: "Proposal in discussion" as const,
    travelType: "Domestic Travel" as const,
    updatedAt: 1,
    ...overrides,
  };
}

function setup() {
  const t = convexTest({ modules, schema });
  const signIn = async (role: StaffRole) => {
    const subject = `totals_${role.replaceAll(" ", "_").toLowerCase()}`;
    const tokenIdentifier = `${ISSUER}|${subject}`;
    const staffId = await t.run(
      async (ctx) =>
        await ctx.db.insert("staffUsers", {
          active: true,
          authUserId: tokenIdentifier,
          createdAt: 1,
          email: `${subject}@citius.test`,
          emailNormalized: `${subject}@citius.test`,
          name: `Totals ${role}`,
          roles: [role],
          updatedAt: 1,
        })
    );
    return {
      as: t.withIdentity({ issuer: ISSUER, subject, tokenIdentifier }),
      staffId,
      tokenIdentifier,
    };
  };
  const seed = async (rows: QuerySeed[]) =>
    await t.run(
      async (ctx) => await Promise.all(rows.map((row) => ctx.db.insert("queries", querySeed(row))))
    );
  const publishMetrics = async () => {
    const ids = await t.run(async (ctx) =>
      (await ctx.db.query("queries").collect()).map((row) => String(row._id))
    );
    for (const sourceId of ids) {
      await t.mutation(internal.crm.metricAggregates.syncEntity, {
        sourceId,
        sourceType: "queries",
      });
    }
    await t.run(async (ctx) => {
      await ctx.db.insert("crmMetricPublications", {
        generation: 1,
        key: "global",
        metricVersion: METRIC_VERSION,
        publishedAt: 1,
      });
    });
  };
  return { publishMetrics, seed, signIn, t };
}

type SignedIn = Awaited<ReturnType<ReturnType<typeof setup>["signIn"]>>["as"];

async function totals(as: SignedIn, pipeline: "contracting" | "sales") {
  const result = await as.query(api.crm.queries.stageTotals, { pipeline });
  return {
    scope: result.scope,
    stages: Object.fromEntries(
      result.stages.map(({ stage, total }) => [
        stage,
        total.status === "available" ? total.count : total.reason,
      ])
    ),
  };
}

/** Counts per column from the rows the list returns, using the board's own column rule. */
async function listCounts(as: SignedIn) {
  const { isDone, page } = await as.query(api.crm.queries.listPage, {
    paginationOpts: { cursor: null, numItems: 50 },
  });
  expect(isDone).toBe(true);
  const count = (columns: string[], stageOf: (row: (typeof page)[number]) => string) =>
    Object.fromEntries(
      columns.map((column) => [column, page.filter((row) => stageOf(row) === column).length])
    );
  return {
    contracting: count(OPEN_CONTRACTING_COLUMNS, getPipelineStage),
    sales: count(["Inquiry", "Proposal", "Negotiation"], getSalesPipelineStage),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Scope", () => {
  const WIDE_ROLES: StaffRole[] = [
    "Admin",
    "Directors",
    "Director Cement",
    "Sales Head",
    "Contracting Head",
    "Operations Head",
    "Head of Ticketing",
    "Accounts Head",
  ];
  const OWN_ROLES: StaffRole[] = [
    "Sales",
    "Sales Cement",
    "Contracting",
    "Contracting Cement",
    "Ticketing",
    "Accounts",
    "Finance",
    "Operations",
    "Operations Cement",
    "Tour Manager",
  ];

  const seedForScope = async (
    seed: ReturnType<typeof setup>["seed"],
    actor: { staffId: string; tokenIdentifier: string }
  ) => {
    await seed([
      {},
      { contractingStatus: "Query Received", leadStage: "Proposal" },
      { createdBy: actor.tokenIdentifier, leadStage: "Inquiry" },
      { contractingStatus: "Proposal sent", leadStage: undefined, queryType: "Cement" },
      {
        contractingStatus: "Proposal sent",
        createdBy: actor.tokenIdentifier,
        leadStage: undefined,
        queryType: "Cement",
      },
      { contractingOwnerId: actor.staffId, leadStage: "Proposal", queryType: "Cement Bidding" },
      { contractingStatus: "Change in destination", ticketingOwnerId: actor.staffId },
      // Older rows: a closed outcome on one status only, or an open Lead Stage beside it.
      { contractingStatus: "Order Lost", leadStage: "Proposal" },
      { leadStage: "Negotiation", salesStatus: "Order Confirmed" },
      { leadStage: "Lost", salesStatus: "Order Lost" },
    ]);
  };

  test.each(WIDE_ROLES)("%s counts every Query, like the list", async (role) => {
    const { publishMetrics, seed, signIn } = setup();
    const actor = await signIn(role);
    await seedForScope(seed, actor);
    await publishMetrics();
    const expected = await listCounts(actor.as);
    expect(await totals(actor.as, "sales")).toEqual({
      scope: "all",
      stages: { ...expected.sales, Confirmation: 0, Lost: 1 },
    });
    expect(expected.sales).toEqual({ Inquiry: 1, Negotiation: 3, Proposal: 5 });
    expect(await totals(actor.as, "contracting")).toEqual({
      scope: "all",
      stages: {
        ...expected.contracting,
        "Order Confirmed": "notTracked",
        "Order Lost": "notTracked",
      },
    });
  });

  test.each(OWN_ROLES)("%s counts only the rows the list shows them", async (role) => {
    const { publishMetrics, seed, signIn } = setup();
    const actor = await signIn(role);
    await seedForScope(seed, actor);
    await publishMetrics();
    const expected = await listCounts(actor.as);
    expect(await totals(actor.as, "sales")).toEqual({
      scope: "own",
      stages: {
        ...expected.sales,
        Confirmation: "notCountedForScope",
        Lost: "notCountedForScope",
      },
    });
    expect(await totals(actor.as, "contracting")).toEqual({
      scope: "own",
      stages: {
        ...expected.contracting,
        "Order Confirmed": "notTracked",
        "Order Lost": "notTracked",
      },
    });
  });

  test("A Sales rep sees their own four, a Cement rep only the Cement ones", async () => {
    for (const [role, sales] of [
      ["Sales", { Inquiry: 1, Negotiation: 1, Proposal: 2 }],
      ["Sales Cement", { Inquiry: 0, Negotiation: 0, Proposal: 2 }],
    ] as const) {
      const { seed, signIn } = setup();
      const actor = await signIn(role);
      await seedForScope(seed, actor);
      expect((await totals(actor.as, "sales")).stages).toMatchObject(sales);
    }
  });

  test("Staff without a Query permission and signed-out visitors are refused, like the list", async () => {
    const { signIn, t } = setup();
    const { as } = await signIn("HR");
    for (const actor of [as, t]) {
      await expect(actor.query(api.crm.queries.stageTotals, { pipeline: "sales" })).rejects.toThrow(
        "FORBIDDEN"
      );
      await expect(
        actor.query(api.crm.queries.listPage, { paginationOpts: { cursor: null, numItems: 5 } })
      ).rejects.toThrow("FORBIDDEN");
    }
  });
});

describe("Closed sales stages", () => {
  test("Closed joins Lost, and rows without a Lead Stage join the stage the board derives", async () => {
    const { publishMetrics, seed, signIn } = setup();
    const { as } = await signIn("Directors");
    await seed([
      { leadStage: "Closed" },
      { leadStage: "Lost" },
      { leadStage: undefined, salesStatus: "Order Lost" },
      { leadStage: "Confirmation" },
      { contractingStatus: "Order Confirmed", leadStage: undefined },
      { contractingStatus: "Query Received", leadStage: undefined },
      { leadStage: undefined },
    ]);
    await publishMetrics();
    expect((await totals(as, "sales")).stages).toEqual({
      Confirmation: 2,
      Inquiry: 1,
      Lost: 3,
      Negotiation: 1,
      Proposal: 0,
    });
  });

  test("Are not available until the metric counts are complete", async () => {
    const { seed, signIn } = setup();
    const { as } = await signIn("Directors");
    await seed([{ leadStage: "Lost" }, {}]);
    expect((await totals(as, "sales")).stages).toEqual({
      Confirmation: "countsNotReady",
      Inquiry: 0,
      Lost: "countsNotReady",
      Negotiation: 1,
      Proposal: 0,
    });
  });

  test("Are withheld from a move until its metric counts arrive", async () => {
    const { publishMetrics, seed, signIn, t } = setup();
    const { as } = await signIn("Directors");
    const [queryId] = await seed([{}, { leadStage: "Lost" }]);
    await publishMetrics();
    expect((await totals(as, "sales")).stages).toMatchObject({ Lost: 1, Negotiation: 1 });

    await as.mutation(api.crm.queries.applySalesDecision, {
      lostReason: "Price",
      queryId,
      salesStatus: "Order Lost",
    });
    expect((await totals(as, "sales")).stages).toMatchObject({
      Confirmation: "countsCatchingUp",
      Lost: "countsCatchingUp",
      Negotiation: 0,
    });

    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await totals(as, "sales")).stages).toMatchObject({
      Confirmation: 0,
      Lost: 2,
      Negotiation: 0,
    });
  });

  test("Are withheld while a Query is queued, and unaffected by other queued records", async () => {
    const { publishMetrics, seed, signIn, t } = setup();
    const { as } = await signIn("Directors");
    const [queryId] = await seed([{ leadStage: "Lost" }]);
    await publishMetrics();
    const queue = async (sourceType: "queries" | "tickets") =>
      await t.mutation(internal.crm.metricAggregates.enqueueDirtySources, {
        sourceIds: [String(queryId)],
        sourceType,
      });
    await queue("tickets");
    expect((await totals(as, "sales")).stages).toMatchObject({ Lost: 1 });
    await queue("queries");
    expect((await totals(as, "sales")).stages).toMatchObject({ Lost: "countsCatchingUp" });
  });
});

describe("Row limit", () => {
  const many = (count: number, row: QuerySeed) => Array.from({ length: count }, () => row);

  test("Counts 500 rows in a stage and declines 501", async () => {
    const { publishMetrics, seed, signIn } = setup();
    const { as } = await signIn("Directors");
    await seed([...many(500, {}), { contractingStatus: "Proposal sent", leadStage: "Proposal" }]);
    expect((await totals(as, "sales")).stages).toMatchObject({ Negotiation: 500, Proposal: 1 });
    expect((await totals(as, "contracting")).stages).toMatchObject({
      "Proposal in progress": 500,
      "Proposal sent": 1,
    });

    await seed([{}]);
    await publishMetrics();
    expect((await totals(as, "sales")).stages).toEqual({
      Confirmation: "tooManyRows",
      Inquiry: 0,
      Lost: "tooManyRows",
      Negotiation: "tooManyRows",
      Proposal: 1,
    });
    expect((await totals(as, "contracting")).stages).toMatchObject({
      "Proposal in progress": "tooManyRows",
      "Proposal sent": 1,
    });
  });

  test("Declines every sales stage when too many rows have no Lead Stage", async () => {
    const { seed, signIn } = setup();
    const { as } = await signIn("Sales");
    await seed(many(501, { leadStage: undefined }));
    expect(new Set(Object.values((await totals(as, "sales")).stages))).toEqual(
      new Set(["tooManyRows"])
    );
  });
});

test("Each sales stage filter lists exactly the Queries its total counts", async () => {
  const { publishMetrics, seed, signIn } = setup();
  const { as } = await signIn("Admin");
  await seed([
    { leadStage: "Inquiry" },
    { leadStage: "Proposal" },
    { leadStage: "Confirmation", salesStatus: "Order Confirmed" },
    // Older rows, stored before every Query had a Lead Stage.
    { contractingStatus: "Query Received", leadStage: undefined },
    { contractingStatus: "Proposal sent", leadStage: undefined },
    { contractingStatus: "Proposal in progress", leadStage: undefined },
    { leadStage: undefined, salesStatus: "Order Confirmed" },
    { contractingStatus: "Order Lost", leadStage: undefined, salesStatus: "Order Lost" },
    { contractingStatus: "Order Lost", leadStage: "Lost", salesStatus: "Order Lost" },
    { contractingStatus: "Order Lost", leadStage: "Closed", salesStatus: "Order Lost" },
  ]);
  await publishMetrics();
  const { stages } = await totals(as, "sales");
  expect(stages).toEqual({ Confirmation: 2, Inquiry: 2, Lost: 3, Negotiation: 1, Proposal: 2 });
  for (const stage of ["Inquiry", "Proposal", "Negotiation", "Confirmation", "Lost"] as const) {
    const list = await as.query(api.crm.queries.listPage, {
      historyScope: stage === "Lost" ? "lost" : "active",
      leadStage: stage,
      paginationOpts: { cursor: null, numItems: 50 },
    });
    expect({ count: list.page.length, stage }).toEqual({ count: stages[stage], stage });
  }
});

test("A stage filter shows a Sales person none of the older Queries they may not see", async () => {
  const { seed, signIn } = setup();
  const { as, tokenIdentifier } = await signIn("Sales");
  await seed([
    { contractingStatus: "Proposal sent", createdBy: tokenIdentifier, leadStage: undefined },
    { contractingStatus: "Proposal sent", leadStage: undefined },
    { leadStage: "Proposal" },
  ]);
  const list = await as.query(api.crm.queries.listPage, {
    leadStage: "Proposal",
    paginationOpts: { cursor: null, numItems: 50 },
  });
  expect(list.page).toHaveLength(1);
});

test("A stage page is full on the first read when every Query has its Lead Stage", async () => {
  const { seed, signIn } = setup();
  const { as } = await signIn("Admin");
  // The newest 450 belong to another stage: more than one page may read.
  await seed([
    ...Array.from({ length: 5 }, (_, index) => ({
      createdAt: index + 1,
      leadStage: "Proposal" as const,
      queryType: index === 0 ? ("Cement" as const) : ("MICE" as const),
    })),
    ...Array.from({ length: 450 }, (_, index) => ({
      createdAt: 1000 + index,
      leadStage: "Inquiry" as const,
    })),
  ]);
  const first = await as.query(api.crm.queries.listPage, {
    leadStage: "Proposal",
    paginationOpts: { cursor: null, numItems: 3 },
  });
  expect(first.page.map((row) => new Date(row.createdAt).getTime())).toEqual([5, 4, 3]);
  const rest = await as.query(api.crm.queries.listPage, {
    leadStage: "Proposal",
    paginationOpts: { cursor: first.continueCursor, numItems: 3 },
  });
  expect(rest.page.map((row) => new Date(row.createdAt).getTime())).toEqual([2, 1]);
  const cement = await as.query(api.crm.queries.listPage, {
    leadStage: "Proposal",
    paginationOpts: { cursor: null, numItems: 3 },
    queryType: "Cement",
  });
  expect(cement.page).toHaveLength(1);
});
