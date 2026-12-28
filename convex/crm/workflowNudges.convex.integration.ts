import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import schema from "../schema";
import { seedEarlier } from "../seedClock.fixture";
import { modules } from "../test.setup";

const FIXED_NOW = new Date("2026-08-21T03:30:00.000Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("registered workflow nudge operation", () => {
  test("records the repeat marker without notification content", async () => {
    const t = convexTest({ modules, schema, transactionLimits: true });
    const backToNow = seedEarlier();
    const queryId = await t.run(async (ctx) => {
      await ctx.db.insert("staffUsers", {
        active: true,
        createdAt: FIXED_NOW.getTime(),
        email: "contracting-head@citius-e2e.test",
        emailAlertRoles: ["Contracting Head"],
        emailNormalized: "contracting-head@citius-e2e.test",
        name: "Contracting Head Fixture",
        roles: ["Contracting Head"],
        updatedAt: FIXED_NOW.getTime(),
      });
      return await ctx.db.insert("queries", {
        clientName: "Synthetic workflow nudge client",
        contractingStatus: "Query Received",
        createdAt: FIXED_NOW.getTime() - 25 * 60 * 60 * 1000,
        createdBy: "integration",
        paxCount: 1,
        queryCode: "Q-NUDGE-INTEGRATION",
        queryType: "FIT",
        salesStatus: "Proposal in discussion",
        travelType: "Domestic Travel",
        updatedAt: FIXED_NOW.getTime(),
      });
    });
    backToNow();

    expect(await t.mutation(internal.crm.workflowNudges.runScheduledNudges, {})).toEqual({
      checked: 1,
      sent: 1,
      status: "running",
    });
    await t.run(async (ctx) => {
      const markers = await ctx.db.query("portalWorkflowRuleRuns").collect();
      expect(markers).toHaveLength(1);
      expect(markers[0]).toMatchObject({
        entityId: String(queryId),
        entityType: "query",
        lastTriggeredAt: FIXED_NOW.getTime(),
        ruleKey: "query_without_contracting_owner_after_24h",
      });
      expect(markers[0]).not.toHaveProperty("body");
      expect(markers[0]).not.toHaveProperty("title");
    });
  });

  test("a second reminder waits the full 24-hour quiet period even for a manual run", async () => {
    const t = convexTest({ modules, schema, transactionLimits: true });
    const backToNow = seedEarlier();
    const t0 = FIXED_NOW.getTime();
    const issuer = "https://workflow-nudges.test";
    const subject = "workflow-admin";
    const authUserId = `${issuer}|${subject}`;
    const { queryId } = await t.run(async (ctx) => {
      await ctx.db.insert("authIdentityLinks", {
        canonicalAuthUserId: authUserId,
        createdAt: t0,
        legacyAuthUserId: subject,
        status: "linked",
        updatedAt: t0,
      });
      await ctx.db.insert("staffUsers", {
        active: true,
        authUserId,
        createdAt: t0,
        email: "workflow-admin@citius-e2e.test",
        emailNormalized: "workflow-admin@citius-e2e.test",
        name: "Workflow Admin",
        roles: ["Admin"],
        updatedAt: t0,
      });
      await ctx.db.insert("staffUsers", {
        active: true,
        createdAt: t0,
        email: "",
        emailNormalized: "",
        name: "Workflow Head",
        roles: ["Contracting Head", "Operations Head"],
        updatedAt: t0,
      });
      return {
        queryId: await ctx.db.insert("queries", {
          clientName: "Synthetic quiet period client",
          contractingStatus: "Query Received",
          createdAt: t0 - 25 * 60 * 60 * 1000,
          createdBy: "integration",
          paxCount: 1,
          queryCode: "Q-NUDGE-QUIET",
          queryType: "FIT",
          salesStatus: "Proposal in discussion",
          travelType: "Domestic Travel",
          updatedAt: t0,
        }),
      };
    });
    backToNow();
    const admin = t.withIdentity({
      email: "workflow-admin@citius-e2e.test",
      issuer,
      subject,
      tokenIdentifier: authUserId,
    });
    const hour = 60 * 60 * 1000;
    const notifications = async () =>
      await t.run(async (ctx) => await ctx.db.query("notifications").collect());
    const marker = async () =>
      await t.run(async (ctx) => await ctx.db.query("portalWorkflowRuleRuns").first());

    expect(await t.mutation(internal.crm.workflowNudges.runScheduledNudges, {})).toEqual({
      checked: 1,
      sent: 1,
      status: "running",
    });
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(5));
    expect(await notifications()).toHaveLength(1);
    expect(await marker()).toMatchObject({
      entityId: String(queryId),
      lastTriggeredAt: t0,
      ruleKey: "query_without_contracting_owner_after_24h",
    });

    // 23 hours later neither a fresh scheduled generation nor a manual run sends again.
    vi.setSystemTime(new Date(t0 + 23 * hour));
    expect(await t.mutation(internal.crm.workflowNudges.runScheduledNudges, {})).toEqual({
      checked: 0,
      sent: 0,
      status: "completed",
    });
    expect(await admin.mutation(api.crm.workflowNudges.runNudgesNow, {})).toEqual({
      checked: 1,
      sent: 0,
      status: "running",
    });
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(5));
    expect(await notifications()).toHaveLength(1);
    expect(await marker()).toMatchObject({ lastTriggeredAt: t0 });

    // Even one second before 24 hours, a manual run still waits.
    vi.setSystemTime(new Date(t0 + 24 * hour - 1000));
    expect(await admin.mutation(api.crm.workflowNudges.runNudgesNow, {})).toEqual({
      checked: 1,
      sent: 0,
      status: "running",
    });
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(5));
    expect(await notifications()).toHaveLength(1);
    expect(await marker()).toMatchObject({ lastTriggeredAt: t0 });

    // At the 24-hour boundary the manual run sends again.
    vi.setSystemTime(new Date(t0 + 24 * hour));
    expect(await admin.mutation(api.crm.workflowNudges.runNudgesNow, {})).toEqual({
      checked: 1,
      sent: 1,
      status: "running",
    });
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(5));
    expect(await notifications()).toHaveLength(2);
    expect(await marker()).toMatchObject({ lastTriggeredAt: t0 + 24 * hour });
  });
});
