import { describe, expect, test } from "bun:test";
import { api } from "@convex/_generated/api";
import schema from "@convex/schema";
import { modules } from "@convex/test.setup";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { fromAny } from "@total-typescript/shoehorn";
import { convexTest } from "convex-test";
import { installHappyDom } from "./browserGaps";
import { answerDatabaseCallsTogether, connectFlowBackend } from "./flowBackend";
import { openPage } from "./flowPage";
import { resolvePortalRoute } from "./flowPortalRouting";

interface ConvexRuntimeHolder {
  Convex: { asyncSyscall: (op: string, args: string) => Promise<string> };
}

describe("Flow engine hardening (F1, F3, F4)", () => {
  test("F1: overlapping FIFO answerDatabaseCallsTogether wrappers restore cleanly and catch concurrent lost updates", async () => {
    const backend = convexTest({ modules, schema });
    rateLimiterTest.register(backend);
    const holder = fromAny<ConvexRuntimeHolder, typeof globalThis>(globalThis);
    const original = holder.Convex;

    const releaseA = answerDatabaseCallsTogether();
    const wrappedOnce = holder.Convex;
    expect(wrappedOnce).not.toBe(original);

    const releaseB = answerDatabaseCallsTogether();
    expect(holder.Convex).toBe(wrappedOnce);

    // FIFO release: closing A while B is still active must keep the wrapper installed.
    releaseA();
    releaseA(); // Idempotent double-release must not underflow depth.
    expect(holder.Convex).toBe(wrappedOnce);

    // While B is active, concurrent read-then-insert must interleave on the shared setImmediate wave.
    const insertedCount = await backend.run(async (ctx) => {
      async function upsertWithDelay(extraMicrotasks: number) {
        for (let i = 0; i < extraMicrotasks; i += 1) {
          // biome-ignore lint/performance/noAwaitInLoops: Staggers microtask depth between parallel branches.
          await Promise.resolve();
        }
        const existing = await ctx.db
          .query("staffUsers")
          .withIndex("by_authUserId", (q) => q.eq("authUserId", "https://auth.citius.test|race"))
          .collect();
        if (existing.length === 0) {
          await ctx.db.insert("staffUsers", {
            active: true,
            authUserId: "https://auth.citius.test|race",
            createdAt: 1,
            email: "race@citius.test",
            emailNormalized: "race@citius.test",
            name: "race",
            roles: ["Admin"],
            updatedAt: 1,
          });
        }
      }
      await Promise.all([upsertWithDelay(0), upsertWithDelay(4)]);
      return (
        await ctx.db
          .query("staffUsers")
          .withIndex("by_authUserId", (q) => q.eq("authUserId", "https://auth.citius.test|race"))
          .collect()
      ).length;
    });
    expect(insertedCount).toBe(2);

    releaseB();
    expect(holder.Convex).toBe(original);
  });

  test("F3 & F4: table-level invalidation skips disjoint subscriptions and watchPaginatedQuery loads pages", async () => {
    const backend = convexTest({ modules, schema });
    rateLimiterTest.register(backend);
    const release = answerDatabaseCallsTogether();
    try {
      await backend.run((ctx) =>
        ctx.db.insert("staffUsers", {
          active: true,
          authUserId: "https://auth.citius.test|admin",
          createdAt: 1,
          email: "admin@citius.test",
          emailNormalized: "admin@citius.test",
          name: "admin",
          roles: ["Admin"],
          updatedAt: 1,
        })
      );
      const person = backend.withIdentity({
        subject: "admin",
        tokenIdentifier: "https://auth.citius.test|admin",
      });
      const connected = connectFlowBackend(person);

      // Subscribe to getMyPortalAccess (reads authIdentityLinks + staffUsers)
      let accessUpdates = 0;
      const accessWatch = connected.client.watchQuery(api.crm.staff.getMyPortalAccess, {});
      const unsubAccess = accessWatch.onUpdate(() => {
        accessUpdates += 1;
      });
      await connected.whenIdle();
      expect(accessUpdates).toBeGreaterThanOrEqual(1);

      // Subscribe via watchPaginatedQuery to queries listPage
      let paginatedUpdates = 0;
      const paginatedWatch = connected.watchPaginatedQuery(
        api.crm.queries.listPage,
        {},
        { initialNumItems: 10 }
      );
      const unsubPaginated = paginatedWatch.onUpdate(() => {
        paginatedUpdates += 1;
      });
      await connected.whenIdle();
      expect(paginatedUpdates).toBeGreaterThanOrEqual(1);
      const paginatedState = paginatedWatch.localQueryResult();
      expect(paginatedState).toBeDefined();
      expect(Array.isArray(paginatedState?.results)).toBe(true);

      // Mutation writing only to `dropdownOptions` / unrelated table via client.mutation or
      // creating a query should invalidate queries without re-running unrelated reads.
      const beforeStats = connected.stats();
      await connected.client.mutation(api.crm.queries.create, {
        clientName: "Table Test Co",
        paxCount: 4,
        queryType: "MICE",
        travelType: "Domestic Travel",
      });
      const afterStats = connected.stats();
      expect(afterStats.queriesSkipped).toBeGreaterThanOrEqual(beforeStats.queriesSkipped + 1);

      unsubAccess();
      unsubPaginated();
    } finally {
      release();
    }
  });

  test("F4: resolvePortalRoute maps static and detail routes for PathParamsContext and dynamic view switching", () => {
    expect(resolvePortalRoute("/portal", "accounts-job-cards")).toEqual({
      params: {},
      view: "dashboard",
    });
    expect(resolvePortalRoute("/portal/accounts/job-cards", "dashboard")).toEqual({
      params: {},
      view: "accounts-job-cards",
    });
    expect(resolvePortalRoute("/portal/queries/q_123", "dashboard")).toEqual({
      params: { id: "q_123" },
      view: "queries",
    });
    expect(resolvePortalRoute("/portal/job-cards/jc_456/", "dashboard")).toEqual({
      params: { id: "jc_456" },
      view: "job-cards",
    });
    expect(resolvePortalRoute("/portal/custom-unknown", "approvals")).toEqual({
      params: {},
      view: "approvals",
    });
  });

  test("F5: settled() honors its deadline and reports recorded backend failures instead of hanging", async () => {
    installHappyDom();
    const neverResolves = new Promise<never>(() => undefined);
    const hungBackend = {
      action: () => neverResolves,
      mutation: () => neverResolves,
      query: () => neverResolves,
    };
    const connected = connectFlowBackend(hungBackend);
    connected.failures.push({ message: "Simulated timeout cause", name: "crm/queries:listPage" });
    // Keep one pending call in flight so `backend.idle()` stays false until the deadline expires.
    connected.client.query(api.crm.staff.getMyPortalAccess, {}).catch(() => undefined);

    await expect(
      openPage({
        access: {},
        address: "/portal/accounts/job-cards",
        backend: connected,
        deadlineMs: 60,
        view: "accounts-job-cards",
      })
    ).rejects.toThrow("The screen did not settle.");
  });
});
