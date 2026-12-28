import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import schema from "../schema";
import { seedEarlier } from "../seedClock.fixture";
import { modules } from "../test.setup";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const HOUR_MS = 60 * 60 * 1000;

test("the daily reminders run every day, also when a start is earlier than yesterday's", async () => {
  const t = convexTest({ modules, schema });
  rateLimiterTest.register(t, "rateLimiter");
  // The job is due at 03:30 UTC. The server starts it a moment later, never the same moment.
  const starts = [
    "2026-12-21T03:30:01.900Z",
    "2026-12-22T03:30:01.200Z",
    "2026-12-23T03:30:01.600Z",
    "2026-12-24T03:30:00.900Z",
  ];
  const firstStart = Date.parse(starts[0]);
  const insertQuery = async (
    queryCode: string,
    salesStatus: "Order Confirmed" | "Proposal in discussion"
  ) => {
    await t.run(async (ctx) => {
      await ctx.db.insert("queries", {
        clientName: `${queryCode} client`,
        contractingStatus: "Query Received",
        createdAt: firstStart - 25 * HOUR_MS,
        createdBy: "integration",
        paxCount: 1,
        queryCode,
        queryType: "FIT",
        salesStatus,
        travelType: "Domestic Travel",
        updatedAt: firstStart,
      });
    });
  };
  vi.setSystemTime(new Date(firstStart));
  const backToNow = seedEarlier();
  await t.run(async (ctx) => {
    await ctx.db.insert("staffUsers", {
      active: true,
      createdAt: firstStart,
      email: "",
      emailNormalized: "",
      name: "Workflow test head",
      roles: ["Contracting Head", "Accounts Head"],
      updatedAt: firstStart,
    });
  });
  await insertQuery("Q-DAILY-1", "Proposal in discussion");
  backToNow();
  const ran: number[] = [];
  const sent: number[] = [];
  for (const [index, start] of starts.entries()) {
    if (index === 1) {
      // A second pending query appears after Day 1 so Day 2 still has something to send while
      // Day 1's reminder stays quiet for its full 24 hours.
      vi.setSystemTime(new Date(firstStart + 12 * HOUR_MS));
      await insertQuery("Q-DAILY-2", "Order Confirmed");
    }
    if (index === 3) {
      // A third pending query appears after Day 3's run so Day 4 also dispatches after both
      // earlier reminders were emitted less than 24 hours before it.
      vi.setSystemTime(new Date(Date.parse(starts[2]) + 12 * HOUR_MS));
      await insertQuery("Q-DAILY-3", "Order Confirmed");
    }
    vi.setSystemTime(new Date(start));
    // Each day follows the one before it.
    const result = await t.mutation(internal.crm.workflowNudges.runScheduledNudges, {});
    sent.push(result.sent);
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(5));
    ran.push(
      await t.run(
        async (ctx) => (await ctx.db.query("portalWorkflowNudgeRuns").first())?.startedAt ?? 0
      )
    );
  }
  expect(ran.map((time) => new Date(time).toISOString())).toEqual(starts);
  expect(sent).toEqual([1, 1, 2, 1]);
  expect(await t.run(async (ctx) => (await ctx.db.query("notifications").collect()).length)).toBe(
    5
  );
});
