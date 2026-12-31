import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";
import { enqueueNotificationEmailOutbox, RETRY_EMAIL_CONTROL } from "./notificationEmailOutbox";

// Failed CRM email and its one retry (F120). Synthetic data only.

const ISSUER = "https://email-retry.test";
const NOW = Date.parse("2026-12-01T06:00:00Z");
const STAFF = {
  head: ["Sales Head"],
  one: ["Sales"],
  outsider: ["Contracting Head"],
  two: ["Sales"],
} as const;
type Key = keyof typeof STAFF;
type Harness = ReturnType<typeof harness>;

/** What the email service answers, and to whom it was asked to send. */
let answer: () => Response;
let sent: { key: string | null; to: string }[];

const accepted = () => Response.json({ id: `receipt-${sent.length}` });
const refused = (status: number, name: string) => () =>
  Response.json({ message: "raw provider text", name, statusCode: status }, { status });

function harness() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  rateLimiterTest.register(t, "rateLimiter");
  return t;
}

const as = (t: Harness, key: Key) =>
  t.withIdentity({
    email: `${key}@example.test`,
    issuer: ISSUER,
    subject: key,
    tokenIdentifier: `${ISSUER}|${key}`,
  });

/** Gives every waiting email its turns, one after another, until none is waiting. */
async function settle(t: Harness): Promise<void> {
  const jobs = await t.run((ctx) => ctx.db.query("notificationEmailOutbox").collect());
  const next = jobs.find(({ status }) => status === "pending" || status === "sending");
  if (!next) {
    return;
  }
  vi.setSystemTime(Math.max(Date.now(), next.nextAttemptAt, next.leaseExpiresAt ?? 0));
  await t.action(internal.crm.notificationEmails.dispatchNotificationEmail, { jobId: next._id });
  await settle(t);
}

async function allowRetry(t: Harness, state: "disabled" | "enabled" = "enabled") {
  await t.run(async (ctx) => {
    const row = await ctx.db
      .query("operationalControlStates")
      .withIndex("by_key", (q) => q.eq("key", RETRY_EMAIL_CONTROL))
      .first();
    if (row) {
      await ctx.db.patch("operationalControlStates", row._id, { state });
      return;
    }
    const by = { updatedAt: NOW, updatedBy: "synthetic", updatedByName: "Synthetic Admin" };
    await ctx.db.insert("operationalControlPlaneState", {
      activatedAt: NOW,
      activatedBy: by.updatedBy,
      activatedByName: by.updatedByName,
      key: "global",
      reason: "Synthetic activation.",
      revision: 1,
    });
    const decision = { ...by, reason: "Synthetic decision.", revision: 1 };
    await ctx.db.insert("operationalControlStates", {
      ...decision,
      key: RETRY_EMAIL_CONTROL,
      state,
    });
    await ctx.db.insert("operationalControlStates", {
      ...decision,
      key: "email.crm_workflow",
      state: "enabled",
    });
  });
}

/** One update about an enquiry, emailed to `to`, whose email the service refuses. */
async function broken(t: Harness, to: Key[] = ["one"], fail = refused(422, "validation_error")) {
  const ids = await t.run(async (ctx) => {
    const member = (key: Key) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId: `${ISSUER}|${key}`,
        createdAt: NOW,
        email: `${key}@example.test`,
        emailNormalized: `${key}@example.test`,
        name: key,
        roles: [...STAFF[key]],
        updatedAt: NOW,
      });
    await Promise.all([member("head"), member("outsider")]);
    const staff = { one: await member("one"), two: await member("two") };
    const eventId = await ctx.db.insert("notifications", {
      body: "Synthetic body",
      createdAt: NOW,
      entityId: "intent-1",
      entityType: "inboundQueryIntent",
      recipientRole: "Sales Head",
      title: "New website enquiry",
    });
    return { eventId: String(eventId), staff };
  });
  answer = fail;
  await t.run((ctx) =>
    enqueueNotificationEmailOutbox(ctx, {
      body: "Synthetic body",
      entityId: "intent-1",
      entityType: "inboundQueryIntent",
      eventId: ids.eventId,
      recipients: to.map((key) => `${key}@example.test`),
      title: "New website enquiry",
    })
  );
  await settle(t);
  sent = [];
  answer = accepted;
  return ids;
}

const failed = async (t: Harness, key: Key = "head") =>
  (
    await as(t, key).query(api.crm.emailRetry.listFailed, {
      paginationOpts: { cursor: null, numItems: 20 },
      referenceNow: Date.now(),
    })
  ).page;
const retry = (t: Harness, eventId: string, key: Key = "head") =>
  as(t, key).mutation(api.crm.emailRetry.retry, { eventId });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("RESEND_API_KEY", "synthetic");
  vi.stubEnv("SITE_URL", "https://citius.test");
  sent = [];
  answer = accepted;
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    // SAFETY: the code under test wrote this body, and a missing one fails the assertion below.
    const body = JSON.parse(String(init.body)) as { to?: string[] } | null;
    sent.push({ key: new Headers(init.headers).get("Idempotency-Key"), to: String(body?.to) });
    return Promise.resolve(answer());
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Independent review probes (sept-check). A failing one is a finding. */
describe("sept-check: the retry", () => {
  const move = (
    t: Harness,
    id: Awaited<ReturnType<typeof broken>>["staff"]["one"],
    email: string
  ) => t.run((ctx) => ctx.db.patch("staffUsers", id, { email, emailNormalized: email }));

  test("E1 never goes to an address the update was not sent to", async () => {
    const t = harness();
    const { eventId, staff } = await broken(t);
    await allowRetry(t);
    await move(t, staff.one, "other@example.test");
    await retry(t, eventId);
    await settle(t);
    expect(sent.map(({ to }) => to)).toEqual([]);
  });

  test("E2 an address that already got the update does not get it again", async () => {
    const t = harness();
    let turn = 0;
    const { eventId, staff } = await broken(t, ["one", "two"], () => {
      turn += 1;
      return turn === 1 ? Response.json({ id: "ok" }) : refused(422, "validation_error")();
    });
    await allowRetry(t);
    // The second person's address is corrected to the mailbox they share with the first.
    await move(t, staff.two, "one@example.test");
    await retry(t, eventId);
    await settle(t);
    expect(sent.map(({ to }) => to)).toEqual([]);
  });

  test("E3 two people moved to one mailbox get one copy", async () => {
    const t = harness();
    const { eventId, staff } = await broken(t, ["one", "two"]);
    await allowRetry(t);
    await move(t, staff.one, "desk@example.test");
    await move(t, staff.two, "desk@example.test");
    await retry(t, eventId);
    await settle(t);
    expect(sent.length).toBeLessThanOrEqual(1);
  });

  test("E4 an older email whose result nobody knows is not sent a second time", async () => {
    const t = harness();
    const { eventId } = await broken(t);
    await t.run(async (ctx) => {
      const job = await ctx.db.query("notificationEmailOutbox").first();
      if (job) {
        // As `enqueueRecipient` writes it for an email the old sender had already tried.
        await ctx.db.patch("notificationEmailOutbox", job._id, {
          failureCode: "legacy_attempt_outcome_unknown",
          firstAttemptAt: undefined,
          mayHaveArrived: undefined,
          recipient: undefined,
          status: "uncertain",
        });
      }
    });
    await allowRetry(t);
    const [row] = await failed(t);
    expect(row.failures).toMatchObject([{ reason: "may_have_arrived" }]);
    await retry(t, eventId);
    await settle(t);
    expect(sent.map(({ to }) => to)).toEqual([]);
  });

  test("E5 an answer lost on the retry itself never leads to a second key or another press", async () => {
    const t = harness();
    const { eventId } = await broken(t);
    await allowRetry(t);
    answer = refused(500, "internal_server_error");
    await retry(t, eventId);
    await settle(t);
    expect(new Set(sent.map(({ key }) => key)).size).toBe(1);
    const before = sent.length;
    expect(await retry(t, eventId)).toEqual({ queued: 0 });
    await settle(t);
    expect(sent).toHaveLength(before);
  });

  test("E6 with the CRM email switch off a waiting retry does not leave", async () => {
    const t = harness();
    const { eventId } = await broken(t);
    await allowRetry(t);
    await retry(t, eventId);
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("operationalControlStates")
        .withIndex("by_key", (q) => q.eq("key", "email.crm_workflow"))
        .first();
      if (row) {
        await ctx.db.patch("operationalControlStates", row._id, { state: "disabled" });
      }
    });
    await settle(t);
    expect(sent).toEqual([]);
  });
});
