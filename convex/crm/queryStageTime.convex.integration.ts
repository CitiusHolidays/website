import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

const ISSUER = "https://auth.citius.test";
const ENTERED_AT = 100;

type QueryStatuses = Partial<
  Pick<
    Doc<"queries">,
    | "contractingStageChangedAt"
    | "contractingStatus"
    | "leadStage"
    | "salesStageChangedAt"
    | "salesStatus"
  >
>;

async function setup() {
  const t = convexTest({ modules, schema });
  const staff = await t.run(async (ctx) => {
    const insertStaff = async (subject: string, name: string, role: "Admin" | "Contracting") =>
      await ctx.db.insert("staffUsers", {
        active: true,
        authUserId: `${ISSUER}|${subject}`,
        createdAt: 1,
        email: `${subject}@citius.test`,
        emailNormalized: `${subject}@citius.test`,
        name,
        roles: [role],
        updatedAt: 1,
      });
    return {
      admin: await insertStaff("stage_admin", "Stage Admin", "Admin"),
      contracting: await insertStaff("stage_contracting", "Stage Contracting", "Contracting"),
    };
  });
  const admin = t.withIdentity({
    issuer: ISSUER,
    subject: "stage_admin",
    tokenIdentifier: `${ISSUER}|stage_admin`,
  });
  const seedQuery = async (statuses: QueryStatuses = {}) =>
    await t.run(
      async (ctx) =>
        await ctx.db.insert("queries", {
          clientName: "Acme",
          contractingStageChangedAt: ENTERED_AT,
          contractingStatus: "Query Received",
          createdAt: ENTERED_AT,
          createdBy: `${ISSUER}|stage_admin`,
          leadStage: "Inquiry",
          paxCount: 10,
          queryCode: "Q-stage",
          queryType: "MICE",
          salesStageChangedAt: ENTERED_AT,
          salesStatus: "Proposal in discussion",
          travelType: "Domestic Travel",
          updatedAt: ENTERED_AT,
          ...statuses,
        })
    );
  const stamps = async (queryId: Id<"queries">) =>
    await t.run(async (ctx) => {
      const row = await ctx.db.get("queries", queryId);
      return {
        contracting: row?.contractingStageChangedAt,
        sales: row?.salesStageChangedAt,
        updatedAt: row?.updatedAt,
      };
    });
  return { admin, seedQuery, staff, stamps, t };
}

type Fixture = Awaited<ReturnType<typeof setup>>;

async function expectStamped(
  fixture: Fixture,
  queryId: Id<"queries">,
  moved: { contracting: boolean; sales: boolean }
) {
  const { contracting, sales, updatedAt } = await fixture.stamps(queryId);
  expect(updatedAt).toBeGreaterThan(ENTERED_AT);
  expect({ contracting, sales }).toEqual({
    contracting: moved.contracting ? updatedAt : ENTERED_AT,
    sales: moved.sales ? updatedAt : ENTERED_AT,
  });
}

const NEW_QUERY = {
  clientName: "New client",
  paxCount: 12,
  queryType: "MICE",
  travelType: "Domestic Travel",
} as const;

test("Creating a Query starts both stage clocks at its creation time", async () => {
  const fixture = await setup();
  const { t } = fixture;
  const [salesOwnerStaffId, intentId] = await Promise.all([
    t.run(
      async (ctx) =>
        await ctx.db.insert("staffUsers", {
          active: true,
          authUserId: `${ISSUER}|stage_sales`,
          createdAt: 1,
          email: "stage-sales@citius.test",
          emailNormalized: "stage-sales@citius.test",
          name: "Stage Sales",
          roles: ["Sales"],
          updatedAt: 1,
        })
    ),
    t.run(
      async (ctx) =>
        await ctx.db.insert("inboundQueryIntents", {
          clientName: "Website lead",
          consentAt: 1,
          createdAt: 1,
          source: "Website",
          status: "pending",
        })
    ),
  ]);
  const [direct, inbound] = await Promise.all([
    fixture.admin.mutation(api.crm.queries.create, {
      ...NEW_QUERY,
      contractingStaffId: fixture.staff.contracting,
      salesOwnerStaffId,
    }),
    fixture.admin.mutation(api.crm.inboundQueryIntents.convertToQuery, {
      ...NEW_QUERY,
      intentId,
      salesOwnerStaffId,
    }),
  ]);
  const rows = await t.run(
    async (ctx) =>
      await Promise.all([direct.id, inbound.queryId].map((id) => ctx.db.get("queries", id)))
  );
  for (const row of rows) {
    expect(row?.createdAt).toBeGreaterThan(ENTERED_AT);
    expect(row?.salesStageChangedAt).toBe(row?.createdAt);
    expect(row?.contractingStageChangedAt).toBe(row?.createdAt);
  }
});

test("Assigning a Contracting SPOC stamps only when work returns to Query Received", async () => {
  const fixture = await setup();
  const [started, waiting] = await Promise.all([
    fixture.seedQuery({ contractingStatus: "Proposal in progress" }),
    fixture.seedQuery(),
  ]);
  await fixture.admin.mutation(api.crm.queries.assignContracting, {
    queryId: started,
    staffId: fixture.staff.contracting,
  });
  await fixture.admin.mutation(api.crm.queries.assignQueryTeams, {
    contractingStaffId: fixture.staff.contracting,
    queryId: waiting,
  });
  await expectStamped(fixture, started, { contracting: true, sales: false });
  await expectStamped(fixture, waiting, { contracting: false, sales: false });
});

test("Submitting to Contracting stamps the sales move once and not on a re-submit", async () => {
  const fixture = await setup();
  const [fresh, submitted] = await Promise.all([
    fixture.seedQuery(),
    fixture.seedQuery({ leadStage: "Proposal" }),
  ]);
  await fixture.admin.mutation(api.crm.queries.submitToContracting, { queryId: fresh });
  await fixture.admin.mutation(api.crm.queries.submitToContracting, { queryId: submitted });
  await expectStamped(fixture, fresh, { contracting: false, sales: true });
  await expectStamped(fixture, submitted, { contracting: false, sales: false });
});

test("Contracting progress stamps a new status and ignores a repeated one", async () => {
  const fixture = await setup();
  const [moved, repeated] = await Promise.all([
    fixture.seedQuery(),
    fixture.seedQuery({ contractingStatus: "Proposal in progress" }),
  ]);
  for (const queryId of [moved, repeated]) {
    await fixture.admin.mutation(api.crm.queries.updateContractingProgress, {
      contractingLandCost: 500,
      contractingStatus: "Proposal in progress",
      queryId,
    });
  }
  await expectStamped(fixture, moved, { contracting: true, sales: false });
  await expectStamped(fixture, repeated, { contracting: false, sales: false });
});

test("Sales Decision stamps each board it moves", async () => {
  const fixture = await setup();
  const [lost, revised, unchanged] = await Promise.all([
    fixture.seedQuery({ leadStage: "Proposal" }),
    fixture.seedQuery({
      contractingStatus: "Proposal sent",
      leadStage: "Proposal",
    }),
    fixture.seedQuery({
      contractingStatus: "Proposal sent",
      leadStage: "Proposal",
    }),
  ]);
  await fixture.admin.mutation(api.crm.queries.applySalesDecision, {
    lostReason: "Price",
    queryId: lost,
    salesStatus: "Order Lost",
  });
  await fixture.admin.mutation(api.crm.queries.applySalesDecision, {
    destination: "Bali",
    queryId: revised,
    salesStatus: "Date/Destination Change Required",
  });
  await fixture.admin.mutation(api.crm.queries.applySalesDecision, {
    queryId: unchanged,
    salesStatus: "Proposal in discussion",
  });
  await expectStamped(fixture, lost, { contracting: true, sales: true });
  await expectStamped(fixture, revised, { contracting: true, sales: true });
  await expectStamped(fixture, unchanged, { contracting: false, sales: false });
});

test("Moving a sales card stamps the sales board only", async () => {
  const fixture = await setup();
  const queryId = await fixture.seedQuery();
  await fixture.admin.mutation(api.crm.queries.moveSalesPipelineStage, {
    expectedLeadStage: "Inquiry",
    queryId,
    targetStage: "Proposal",
  });
  await expectStamped(fixture, queryId, { contracting: false, sales: true });
});

const PRICING = {
  airfarePerPax: 100,
  landCostPerPax: 100,
  sellingPrice: 300,
  taxRate: 5,
  visaCostPerPax: 0,
};

test("Creating and sending a Proposal stamp contracting, and confirming it stamps both boards", async () => {
  const fixture = await setup();
  const [queryId, alreadyStarted] = await Promise.all([
    fixture.seedQuery(),
    fixture.seedQuery({ contractingStatus: "Proposal in progress" }),
  ]);
  const proposal = await fixture.admin.mutation(api.crm.proposals.create, {
    ...PRICING,
    queryIds: [queryId, alreadyStarted],
  });
  await expectStamped(fixture, queryId, { contracting: true, sales: false });
  expect(await fixture.stamps(alreadyStarted)).toMatchObject({ contracting: ENTERED_AT });

  await fixture.t.run(async (ctx) => {
    await ctx.db.patch("queries", queryId, { contractingStageChangedAt: ENTERED_AT });
  });
  await fixture.admin.mutation(api.crm.proposals.sendToSales, {
    commandId: crypto.randomUUID(),
    proposalId: proposal.id,
    proposalRevision: 1,
    queryId,
  });
  await expectStamped(fixture, queryId, { contracting: true, sales: false });

  await fixture.t.run(async (ctx) => {
    await ctx.db.patch("queries", queryId, { contractingStageChangedAt: ENTERED_AT });
  });
  await fixture.admin.mutation(api.crm.queries.applySalesDecision, {
    commandId: crypto.randomUUID(),
    confirmedPax: 10,
    destination: "Bali",
    proposalId: proposal.id,
    proposalRevision: 1,
    queryId,
    salesStatus: "Order Confirmed",
    travelEndDate: "2027-03-05",
    travelStartDate: "2027-03-01",
  });
  await expectStamped(fixture, queryId, { contracting: true, sales: true });
});

test("Moving a contracting card stamps the contracting board only", async () => {
  const fixture = await setup();
  const queryId = await fixture.seedQuery();
  const proposal = await fixture.admin.mutation(api.crm.proposals.create, {
    ...PRICING,
    queryId,
  });
  await fixture.t.run(async (ctx) => {
    await ctx.db.patch("queries", queryId, { contractingStageChangedAt: ENTERED_AT });
  });
  await fixture.admin.mutation(api.crm.queries.moveContractingPipelineStage, {
    commandId: crypto.randomUUID(),
    expectedContractingStatus: "Proposal in progress",
    proposalId: proposal.id,
    proposalRevision: 1,
    queryId,
    targetStage: "Proposal sent",
  });
  await expectStamped(fixture, queryId, { contracting: true, sales: false });
});

test("List rows carry the stage times, and null for rows saved before they existed", async () => {
  const fixture = await setup();
  const [stamped, legacy] = await Promise.all([
    fixture.seedQuery(),
    fixture.seedQuery({
      contractingStageChangedAt: undefined,
      salesStageChangedAt: undefined,
    }),
  ]);
  await fixture.admin.mutation(api.crm.queries.update, { notes: "Edited", queryId: legacy });
  const { page } = await fixture.admin.query(api.crm.queries.listPage, {
    paginationOpts: { cursor: null, numItems: 25 },
  });
  const times = new Map(
    page.map((row) => [row.id, [row.salesStageChangedAt, row.contractingStageChangedAt]])
  );
  const enteredAt = new Date(ENTERED_AT).toISOString();
  expect(times.get(stamped)).toEqual([enteredAt, enteredAt]);
  expect(times.get(legacy)).toEqual([null, null]);
});
