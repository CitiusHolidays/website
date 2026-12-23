import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";

const enquiry = {
  clientName: "Asha Traveller",
  consent: true as const,
  contactEmail: "asha@example.invalid",
  source: "Website" as const,
  submissionKeyHash: "a".repeat(64),
};

async function harness() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  rateLimiterTest.register(t, "rateLimiter");
  await t.run(async (ctx) => {
    for (const name of ["one", "two"]) {
      await ctx.db.insert("staffUsers", {
        active: true,
        createdAt: Date.now(),
        email: `sales-${name}@example.invalid`,
        emailNormalized: `sales-${name}@example.invalid`,
        name: `Sales ${name}`,
        roles: ["Sales"],
        updatedAt: Date.now(),
      });
    }
  });
  return t;
}

function saved(t: Awaited<ReturnType<typeof harness>>) {
  return t.run(async (ctx) => ({
    emails: await ctx.db.query("notificationEmailOutbox").collect(),
    enquiries: await ctx.db.query("inboundQueryIntents").collect(),
    notices: await ctx.db.query("notifications").collect(),
    summaries: await ctx.db.query("notificationEmailEventSummaries").collect(),
  }));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-23T10:00:00Z"));
  vi.stubGlobal("fetch", () => {
    throw new Error("Test forbids external requests");
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("saves a Website enquiry that emails two Sales people and the info mailbox", async () => {
  const t = await harness();
  const result = await t.mutation(internal.crm.inboundQueryIntents.submitIntentInternal, enquiry);
  expect(result.effects).toEqual({
    crmIntake: "created",
    infoMailboxEmail: "queued",
    salesBell: "queued",
    salesEmail: "queued",
  });
  const { emails, enquiries, summaries } = await saved(t);
  expect(enquiries).toMatchObject([{ clientName: "Asha Traveller", source: "Website" }]);
  expect(emails.map((email) => email.recipient).sort()).toEqual([
    "info@citius.in",
    "sales-one@example.invalid",
    "sales-two@example.invalid",
  ]);
  expect(summaries).toMatchObject([{ queued: 3, total: 3 }]);
});

test("keeps the enquiry when its notification fails, says so, and tells Sales a minute later", async () => {
  const t = await harness();
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  // Email keys are digests, so without one nothing can be queued.
  const breakQueue = vi
    .spyOn(crypto.subtle, "digest")
    .mockRejectedValue(new Error("Asha Traveller broke the queue"));

  const result = await t.mutation(internal.crm.inboundQueryIntents.submitIntentInternal, enquiry);
  expect(result.effects).toEqual({
    crmIntake: "created",
    infoMailboxEmail: "failed",
    salesBell: "failed",
    salesEmail: "failed",
  });
  expect(await saved(t)).toMatchObject({
    emails: [],
    enquiries: [{ _id: result.id, status: "pending" }],
    notices: [],
  });
  const logged = error.mock.calls.flat().join("\n");
  expect(logged).toContain("inbound_enquiry_notification_failed");
  expect(logged).not.toContain("Asha");

  breakQueue.mockRestore();
  vi.advanceTimersByTime(60_000);
  await t.finishInProgressScheduledFunctions();
  const later = await saved(t);
  expect(later.enquiries).toHaveLength(1);
  expect(later.emails).toHaveLength(3);
  expect(later.notices.length).toBeGreaterThan(0);
});
