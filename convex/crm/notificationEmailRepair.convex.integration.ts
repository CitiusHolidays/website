import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";
import { NOTIFICATION_MAX_WAIT_MS } from "./notificationEmailOutbox";

const NOW = new Date("2026-12-23T10:00:00Z").getTime();
const OLD = NOW - NOTIFICATION_MAX_WAIT_MS;
// A minute inside the limit: the test clock moves on a little with every commit.
const FRESH = OLD + 60_000;
const repair = internal.crm.notificationEmailRepair;
const confirm = "drop the old emails";

/** What main left behind: every email queued, and one summary row per recipient. */
async function seedStuckEmails() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  rateLimiterTest.register(t, "rateLimiter");
  await t.run(async (ctx) => {
    for (let index = 0; index < 60; index += 1) {
      const eventId = `event-${index}`;
      const createdAt = index % 3 === 0 ? FRESH : OLD;
      for (const person of ["a", "b"]) {
        const idempotencyKey = `crm-notification/${eventId}/recipient-${person}`;
        await ctx.db.insert("notificationEmailOutbox", {
          attempts: 0,
          body: "Facts",
          createdAt,
          eventId,
          idempotencyKey,
          nextAttemptAt: createdAt,
          recipient: `${person}@example.invalid`,
          status: "pending",
          title: "Title",
          updatedAt: createdAt,
        });
        await ctx.db.insert("notificationEmailDeliveries", {
          attempts: 0,
          createdAt,
          eventId,
          idempotencyKey,
          recipientHash: `recipient-${person}`,
          status: "queued",
          summaryProjectedEventId: eventId,
          summaryProjectedStatus: "queued",
          updatedAt: createdAt,
        });
        await ctx.db.insert("notificationEmailEventSummaries", {
          eventId,
          exhausted: 0,
          queued: 1,
          retrying: 0,
          sending: 0,
          sent: 0,
          skipped: 0,
          total: 1,
          updatedAt: createdAt,
        });
      }
    }
  });
  return t;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal("fetch", () => {
    throw new Error("Test forbids external requests");
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("counts first and changes nothing without the exact words", async () => {
  const t = await seedStuckEmails();
  const stuck = { doubledEvents: 60, freshWaiting: 40, oldWaiting: 80 };
  expect(await t.action(repair.countStuckEmails, {})).toEqual(stuck);
  await expect(t.action(repair.repairStuckEmails, {})).rejects.toThrow("Nothing was changed");
  await expect(t.action(repair.repairStuckEmails, { confirm: "yes" })).rejects.toThrow(
    "Nothing was changed"
  );
  expect(await t.action(repair.countStuckEmails, {})).toEqual(stuck);
});

test("drops old emails, keeps fresh ones, joins the summaries, and is safe to run twice", async () => {
  const t = await seedStuckEmails();
  const read = () =>
    t.run(async (ctx) => ({
      jobs: await ctx.db.query("notificationEmailOutbox").collect(),
      summaries: await ctx.db.query("notificationEmailEventSummaries").collect(),
    }));
  const after = { doubledEvents: 0, freshWaiting: 40, oldWaiting: 0 };
  expect(await t.action(repair.repairStuckEmails, { confirm })).toEqual({
    after,
    before: { doubledEvents: 60, freshWaiting: 40, oldWaiting: 80 },
  });

  const repaired = await read();
  for (const job of repaired.jobs) {
    if (job.createdAt === FRESH) {
      expect(job.status).toBe("pending");
      expect(job.recipient).toBeDefined();
    } else {
      expect(job).toMatchObject({ failureCode: "waited_too_long", status: "skipped" });
      expect(job.recipient).toBeUndefined();
    }
  }
  expect(repaired.summaries).toHaveLength(60);
  for (const summary of repaired.summaries) {
    const isFresh = Number(summary.eventId.slice("event-".length)) % 3 === 0;
    expect(summary).toMatchObject({
      queued: isFresh ? 2 : 0,
      skipped: isFresh ? 0 : 2,
      total: 2,
    });
  }

  expect(await t.action(repair.repairStuckEmails, { confirm })).toEqual({ after, before: after });
  expect(await read()).toEqual(repaired);
});
