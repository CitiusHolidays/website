import type { FunctionArgs } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import schema from "../schema";
import { seedEarlier } from "../seedClock.fixture";
import { modules } from "../test.setup";

// Synthetic data only.
const NOW = Date.parse("2026-12-01T06:00:00Z");
const ISSUER = "https://proposal-save.test";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

async function sentProposal(fields: Partial<Doc<"proposals">> = {}) {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const backToNow = seedEarlier();
  const { proposalId, queryIds } = await t.run(async (ctx) => {
    const email = "admin@proposal-save.test";
    await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: "admin",
      createdAt: 1000,
      email,
      emailNormalized: email,
      name: "Synthetic Admin",
      roles: ["Admin"],
      updatedAt: 1000,
    });
    await ctx.db.insert("authIdentityLinks", {
      canonicalAuthUserId: `${ISSUER}|admin`,
      createdAt: 1000,
      legacyAuthUserId: "admin",
      status: "linked",
      updatedAt: 1000,
    });
    const queries = await Promise.all(
      ["Q-1", "Q-2"].map((queryCode) =>
        ctx.db.insert("queries", {
          clientName: "Acme",
          contractingStatus: "Proposal sent",
          createdAt: 1000,
          createdBy: "admin",
          destination: "Bali",
          paxCount: 2,
          queryCode,
          queryType: "MICE",
          salesStatus: "Proposal in discussion",
          travelType: "Domestic Travel",
          updatedAt: 1000,
        })
      )
    );
    const id = await ctx.db.insert("proposals", {
      clientName: "Acme",
      costPrice: 45_000,
      createdAt: 1000,
      createdBy: "admin",
      preparedBy: "Synthetic Admin",
      proposalCode: "P-1",
      queryId: queries[0],
      sellingPrice: 60_000,
      sentToSalesAt: 2000,
      status: "Sent",
      updatedAt: 1000,
      ...fields,
    });
    await ctx.db.insert("proposalQueryLinks", {
      createdAt: 1000,
      createdBy: "admin",
      proposalId: id,
      queryId: queries[0],
    });
    return { proposalId: id, queryIds: queries };
  });
  backToNow();
  const admin = t.withIdentity({
    email: "admin@proposal-save.test",
    issuer: ISSUER,
    subject: "admin",
    tokenIdentifier: `${ISSUER}|admin`,
  });
  const read = () => t.run((ctx) => ctx.db.get("proposals", proposalId));
  /** Every field as the form received it, with what the person changed on top. */
  const save = async (changes: Partial<FunctionArgs<typeof api.crm.proposals.update>> = {}) => {
    const detail = await admin.query(api.crm.proposals.getDetail, { proposalId });
    await admin.mutation(api.crm.proposals.update, {
      airfarePerPax: detail?.airfarePerPax,
      clientName: detail?.clientName,
      itinerarySummary: detail?.itinerarySummary,
      landCostPerPax: detail?.landCostPerPax,
      proposalId,
      queryIds: [queryIds[0]],
      sellingPrice: detail?.sellingPrice,
      taxRate: detail?.taxRate ?? null,
      visaCostPerPax: detail?.visaCostPerPax,
      ...changes,
    });
    return await read();
  };
  const writes = () =>
    t.run(async (ctx) => {
      const [activities, jobs, links] = await Promise.all([
        ctx.db.query("activityLogs").collect(),
        ctx.db.system.query("_scheduled_functions").collect(),
        ctx.db.query("proposalQueryLinks").collect(),
      ]);
      return { activities, jobs, links };
    });
  return { queryIds, read, save, writes };
}

test("saving a proposal without a change writes nothing and leaves it Sent", async () => {
  const { read, save, writes } = await sentProposal();
  const before = { proposal: await read(), writes: await writes() };
  vi.setSystemTime(NOW + 60_000);
  await save();
  expect({ proposal: await read(), writes: await writes() }).toEqual(before);
});

test("an older proposal with a cost and no parts keeps its cost when another field changes", async () => {
  const { save } = await sentProposal();
  expect(await save({ sellingPrice: 65_000 })).toMatchObject({
    costPrice: 45_000,
    sellingPrice: 65_000,
    status: "Draft",
  });
});

test("a changed cost part adds the cost up again and turns Sent into Draft", async () => {
  const { save } = await sentProposal({
    airfarePerPax: 15_000,
    landCostPerPax: 30_000,
    visaCostPerPax: 0,
  });
  const saved = await save({ airfarePerPax: 16_000 });
  expect(saved).toMatchObject({
    costPrice: 46_000,
    pricingEnteredAt: NOW,
    proposalRevision: 2,
    status: "Draft",
  });
  expect(saved?.sentToSalesAt).toBeUndefined();
});

test.each([
  ["the client name", { clientName: "Acme Travel" }],
  ["the summary", { itinerarySummary: "Four nights" }],
  ["the tax rate", { taxRate: 5 }],
  ["a cost part set back to 0", { landCostPerPax: 0 }],
] as const)("changing %s turns Sent into Draft", async (_field, change) => {
  const { save } = await sentProposal({ costPrice: 30_000, landCostPerPax: 30_000 });
  expect(await save(change)).toMatchObject({ ...change, status: "Draft" });
});

test("clearing the tax rate and linking another Query count as changes", async () => {
  const taxed = await sentProposal({ taxRate: 5 });
  const cleared = await taxed.save({ taxRate: null });
  expect(cleared).toMatchObject({ status: "Draft" });
  expect(cleared?.taxRate).toBeUndefined();

  const linked = await sentProposal();
  expect(await linked.save({ queryIds: linked.queryIds })).toMatchObject({
    costPrice: 45_000,
    linkedQueryCount: 2,
    status: "Draft",
  });
  expect((await linked.writes()).links).toHaveLength(2);
});
