import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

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
  const ran: number[] = [];
  for (const start of starts) {
    vi.setSystemTime(new Date(start));
    // Each day follows the one before it.
    await t.mutation(internal.crm.workflowNudges.runScheduledNudges, {});
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(5));
    ran.push(
      await t.run(
        async (ctx) => (await ctx.db.query("portalWorkflowNudgeRuns").first())?.startedAt ?? 0
      )
    );
  }
  expect(ran.map((time) => new Date(time).toISOString())).toEqual(starts);
});
