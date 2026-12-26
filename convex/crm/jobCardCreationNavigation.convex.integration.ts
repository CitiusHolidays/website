import { fromAny } from "@total-typescript/shoehorn";
import { convexTest } from "convex-test";
import { expect, onTestFinished, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

interface ConvexGlobal {
  Convex: { asyncSyscall: (op: string, args: string) => Promise<string> };
}

/**
 * The deployed runtime answers all the database calls that are waiting together, so parallel
 * work runs in step. The test database answers each one at once, which hides lost updates.
 */
function answerDatabaseCallsTogether() {
  // SAFETY: convex-test installs this runtime object before a test starts.
  const runtime = fromAny<ConvexGlobal, unknown>(globalThis);
  const instant = runtime.Convex;
  runtime.Convex = Object.create(instant, {
    asyncSyscall: {
      value: async (op: string, args: string) => {
        await new Promise((resolve) => setImmediate(resolve));
        return await instant.asyncSyscall(op, args);
      },
    },
  });
  return () => {
    runtime.Convex = instant;
  };
}

const ACCOUNTS = "https://auth.citius.test|accounts";
const HEAD = "https://auth.citius.test|head";

async function seed(roles: Doc<"staffUsers">["roles"]) {
  const t = convexTest({ modules, schema });
  onTestFinished(answerDatabaseCallsTogether());
  const staffId = await t.run(async (ctx) => {
    await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: ACCOUNTS,
      createdAt: 100,
      email: "accounts@citius.test",
      emailNormalized: "accounts@citius.test",
      name: "Accounts",
      roles: ["Accounts"],
      updatedAt: 100,
    });
    return await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: HEAD,
      createdAt: 100,
      email: "head@citius.test",
      emailNormalized: "head@citius.test",
      name: "Head",
      roles,
      updatedAt: 100,
    });
  });
  const confirmedQuery = (code: string) =>
    t.run(async (ctx) => {
      const queryId = await ctx.db.insert("queries", {
        clientName: "Acme",
        contractingOwnerId: staffId,
        contractingOwnerName: "Head",
        contractingStatus: "Order Confirmed",
        createdAt: 100,
        createdBy: ACCOUNTS,
        paxCount: 10,
        queryCode: code,
        queryType: "MICE",
        salesStatus: "Order Confirmed",
        travelType: "Domestic Travel",
        updatedAt: 100,
      });
      const proposalId = await ctx.db.insert("proposals", {
        clientName: "Acme",
        createdAt: 100,
        createdBy: ACCOUNTS,
        itinerarySummary: "Goa",
        preparedBy: ACCOUNTS,
        proposalCode: `P-${code}`,
        queryId,
        sellingPrice: 80_000,
        status: "Sent",
        updatedAt: 100,
      });
      const confirmedOfferId = await ctx.db.insert("confirmedOffers", {
        airfarePerPax: 20_000,
        confirmedPax: 10,
        createdAt: 100,
        createdBy: ACCOUNTS,
        landCostPerPax: 45_000,
        profitPerPax: 12_000,
        proposalId,
        queryId,
        sellingPricePerPax: 80_000,
        travelStartDate: "2026-11-02",
        updatedAt: 100,
        visaCostPerPax: 3000,
      });
      await ctx.db.patch("queries", queryId, { confirmedOfferId });
      return queryId;
    });
  const arrivals = () =>
    t.run((ctx) =>
      ctx.db
        .query("portalNavigationActivity")
        .withIndex("by_staffId_and_href", (q) =>
          q.eq("staffId", staffId).eq("href", "/portal/job-cards")
        )
        .collect()
    );
  return {
    accounts: t.withIdentity({ subject: "accounts", tokenIdentifier: ACCOUNTS }),
    arrivals,
    confirmedQuery,
    head: t.withIdentity({ subject: "head", tokenIdentifier: HEAD }),
    staffId,
    t,
  };
}

const CONTRACTING_OWNERS: Doc<"staffUsers">["roles"][] = [
  ["Contracting"],
  ["Contracting Head"],
  ["Contracting Head", "Sales Head"],
];

for (const roles of CONTRACTING_OWNERS) {
  test(`Job Cards keep opening when one person with ${roles.join(" and ")} gets several notices`, async () => {
    const { accounts, arrivals, confirmedQuery, head } = await seed(roles);
    for (const code of ["Q-1", "Q-2", "Q-3"]) {
      const queryId = await confirmedQuery(code);
      const created = await accounts.mutation(api.crm.jobCards.createFromQuery, {
        confirmedPax: 10,
        queryId,
      });
      expect(await accounts.query(api.crm.jobCards.getListRow, { queryId })).toMatchObject({
        id: created.id,
      });
      expect(await arrivals()).toHaveLength(1);
    }
    const { byHref } = await head.query(api.crm.navShortcuts.workState, {});
    expect(byHref["/portal/job-cards"]).toMatchObject({ newActivity: true });
  });
}

test("Extra arrivals stored earlier block nobody, and the next notice removes them", async () => {
  const { accounts, arrivals, confirmedQuery, head, staffId, t } = await seed(["Contracting Head"]);
  const latest = await t.run(async (ctx) => {
    const ids = await Promise.all(
      [100, 200].map(async (createdAt) => {
        const notificationId = await ctx.db.insert("notifications", {
          body: "Earlier notice",
          createdAt,
          title: "Earlier notice",
        });
        await ctx.db.insert("portalNavigationActivity", {
          href: "/portal/job-cards",
          notificationId,
          staffId,
          updatedAt: createdAt,
        });
        return notificationId;
      })
    );
    return ids[1];
  });
  const { byHref, viewerKey } = await head.query(api.crm.navShortcuts.workState, {});
  expect(byHref["/portal/job-cards"]).toMatchObject({ eventIds: [latest], newActivity: true });
  await head.mutation(api.crm.navShortcuts.acknowledgeActivity, {
    href: "/portal/job-cards",
    notificationIds: [latest],
    viewerKey,
  });
  const seen = await head.query(api.crm.navShortcuts.workState, {});
  expect(seen.byHref["/portal/job-cards"]).toMatchObject({ newActivity: false });

  const queryId = await confirmedQuery("Q-1");
  await accounts.mutation(api.crm.jobCards.createFromQuery, { confirmedPax: 10, queryId });
  expect(await arrivals()).toHaveLength(1);
});
