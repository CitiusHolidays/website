import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import schema from "../schema";
import { modules } from "../test.setup";
import { proposalLinkProjection } from "./proposalLinkProjection";

/**
 * Cement staff reach a proposal through a linked Cement query of their own. None of the proposals
 * here carries a preview of its queries, so each one is looked up by its links. Synthetic data only.
 */
const ISSUER = "https://proposal-visibility.test";
const NAME = "Cement Person";
const NOW = 1000;
const FIRST_PAGE = { cursor: null, numItems: 50 };

type Role = Doc<"staffUsers">["roles"][number];
type QueryFields = Partial<Doc<"queries">>;

/** Each way a query can be somebody's. */
const OWNED_BY = {
  contractingOwnerId: ({ staffId }) => ({ contractingOwnerId: staffId }),
  contractingOwnerName: () => ({ contractingOwnerName: ` ${NAME.toUpperCase()} ` }),
  createdBy: ({ login }) => ({ createdBy: login }),
  salesOwnerId: ({ login }) => ({ salesOwnerId: login }),
  salesOwnerName: () => ({ salesOwnerName: NAME }),
  ticketingOwnerId: ({ staffId }) => ({ ticketingOwnerId: staffId }),
  ticketingOwnerName: () => ({ ticketingOwnerName: NAME }),
} satisfies Record<string, (person: { login: string; staffId: Id<"staffUsers"> }) => QueryFields>;
const WAYS = Object.entries(OWNED_BY);

async function addProposal(ctx: MutationCtx, proposalCode: string, queries: QueryFields[]) {
  const proposalId = await ctx.db.insert("proposals", {
    clientName: "Acme",
    createdAt: NOW,
    createdBy: "auth-someone",
    preparedBy: "Someone",
    proposalCode,
    status: "Draft",
    updatedAt: NOW,
  });
  for (const [index, fields] of queries.entries()) {
    const queryId = await ctx.db.insert("queries", {
      clientName: "Acme",
      contractingStatus: "Query Received",
      createdAt: NOW,
      createdBy: "auth-someone",
      paxCount: 2,
      queryCode: `Q-${proposalCode}-${index}`,
      queryType: "MICE",
      salesStatus: "Proposal in discussion",
      travelType: "Domestic Travel",
      updatedAt: NOW,
      ...fields,
    });
    const query = await ctx.db.get("queries", queryId);
    if (query) {
      await ctx.db.insert("proposalQueryLinks", {
        createdAt: NOW,
        createdBy: "auth-someone",
        proposalId,
        queryId,
        ...proposalLinkProjection(query),
      });
    }
  }
  return proposalId;
}

async function setup(roles: Role[]) {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const login = `${ISSUER}|person`;
  const staffId = await t.run(async (ctx) => {
    await ctx.db.insert("authIdentityLinks", {
      canonicalAuthUserId: login,
      createdAt: NOW,
      legacyAuthUserId: "person",
      status: "linked",
      updatedAt: NOW,
    });
    return await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: "person",
      createdAt: NOW,
      email: "person@example.invalid",
      emailNormalized: "person@example.invalid",
      name: NAME,
      roles,
      updatedAt: NOW,
    });
  });
  const actor = t.withIdentity({
    email: "person@example.invalid",
    issuer: ISSUER,
    subject: "person",
    tokenIdentifier: login,
  });
  const seen = async () =>
    (await actor.query(api.crm.proposals.listPage, { paginationOpts: FIRST_PAGE })).page
      .map((row) => row.proposalCode)
      .sort();
  return { actor, person: { login, staffId }, seen, t };
}

test.each(["Sales Cement", "Contracting Cement"] as const)(
  "%s sees the Cement proposals that are theirs, and no others",
  async (role) => {
    const { person, seen, t } = await setup([role]);
    await t.run(async (ctx) => {
      for (const [way, owned] of WAYS) {
        for (const queryType of ["Cement", "Cement Bidding", "MICE", "FIT"] as const) {
          await addProposal(ctx, `${way} ${queryType}`, [{ ...owned(person), queryType }]);
        }
      }
      await addProposal(ctx, "other Cement", [{ queryType: "Cement" }]);
      await addProposal(ctx, "other Cement Bidding", [{ queryType: "Cement Bidding" }]);
      await addProposal(ctx, "without a query", []);
      // Their own query is not Cement, and the Cement one is somebody else's.
      await addProposal(ctx, "mixed, not theirs", [
        { createdBy: person.login, queryType: "MICE" },
        { queryType: "Cement" },
      ]);
      await addProposal(ctx, "mixed, theirs", [
        { createdBy: person.login, queryType: "MICE" },
        { createdBy: person.login, queryType: "Cement" },
      ]);
    });
    expect(await seen()).toEqual(
      [
        ...WAYS.flatMap(([way]) => [`${way} Cement`, `${way} Cement Bidding`]),
        "mixed, theirs",
      ].sort()
    );
  }
);

test("The query itself decides its type, not an older copy of it on the link", async () => {
  const { person, seen, t } = await setup(["Sales Cement"]);
  await t.run(async (ctx) => {
    await addProposal(ctx, "no longer Cement", [{ createdBy: person.login, queryType: "Cement" }]);
    const query = await ctx.db.query("queries").first();
    if (query) {
      await ctx.db.patch("queries", query._id, { queryType: "MICE" });
    }
  });
  expect(await seen()).toEqual([]);
});

test("One proposal and its queries open for the same people as the list", async () => {
  const { actor, person, t } = await setup(["Contracting Cement"]);
  const [own, other] = await t.run(async (ctx) => [
    await addProposal(ctx, "own", [{ contractingOwnerId: person.staffId, queryType: "Cement" }]),
    await addProposal(ctx, "other", [{ queryType: "Cement" }]),
  ]);
  const codes = async (proposalId: Id<"proposals">) => {
    const [detail, queries] = await Promise.all([
      actor.query(api.crm.proposals.getDetail, { proposalId }),
      actor.query(api.crm.proposals.listLinkedQueriesPage, {
        paginationOpts: FIRST_PAGE,
        proposalId,
      }),
    ]);
    return [detail?.proposalCode, ...queries.page.map((query) => query.queryCode)];
  };
  expect(await codes(own)).toEqual(["own", "Q-own-0"]);
  expect(await codes(other)).toEqual([undefined]);
});

test("Director Cement sees every proposal, and Operations Cement may not open the list", async () => {
  const director = await setup(["Director Cement"]);
  const operations = await setup(["Operations Cement"]);
  for (const { t } of [director, operations]) {
    await t.run(async (ctx) => {
      await addProposal(ctx, "Cement", [{ queryType: "Cement" }]);
      await addProposal(ctx, "MICE", [{ queryType: "MICE" }]);
    });
  }
  expect(await director.seen()).toEqual(["Cement", "MICE"]);
  await expect(operations.seen()).rejects.toThrow("FORBIDDEN");
});
