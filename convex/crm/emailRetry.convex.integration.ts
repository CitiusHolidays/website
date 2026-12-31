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
const DAY_MS = 24 * 60 * 60 * 1000;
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

describe("what heads read about a failed email", () => {
  test("the update, the reason and whether it can go again, never an address", async () => {
    const t = harness();
    await broken(t, ["one", "two"]);
    await allowRetry(t);
    const rows = await failed(t);
    expect(rows).toMatchObject([
      {
        failures: [{ count: 2 }],
        retry: { count: 2, state: "ready" },
        title: "New website enquiry",
      },
    ]);
    const text = JSON.stringify(rows);
    expect(text).not.toContain("example.test");
    expect(text).not.toContain("raw provider text");
  });

  test("someone the update was not for does not see it, and may not retry it", async () => {
    const t = harness();
    const { eventId } = await broken(t);
    await allowRetry(t);
    expect(await failed(t, "outsider")).toEqual([]);
    await expect(retry(t, eventId, "outsider")).rejects.toThrow("not found");
    // No oversight permission at all.
    await expect(failed(t, "one")).rejects.toThrow("FORBIDDEN");
    await expect(retry(t, eventId, "one")).rejects.toThrow("FORBIDDEN");
    expect(sent).toEqual([]);
  });
});

describe("the one retry", () => {
  test("two presses at once from two windows send one email", async () => {
    const t = harness();
    const { eventId } = await broken(t);
    await allowRetry(t);
    const answers = await Promise.all([retry(t, eventId), retry(t, eventId)]);
    expect(answers.map(({ queued }) => queued).sort()).toEqual([0, 1]);
    await settle(t);
    expect(sent.map(({ to }) => to)).toEqual(["one@example.test"]);
    expect(await failed(t)).toEqual([]);
  });

  test("a retry that fails again is not offered another", async () => {
    const t = harness();
    const { eventId } = await broken(t);
    await allowRetry(t);
    answer = refused(422, "validation_error");
    await retry(t, eventId);
    await settle(t);
    expect(sent).toHaveLength(1);
    expect(await failed(t)).toMatchObject([{ retry: { count: 0, state: "used" } }]);
    expect(await retry(t, eventId)).toEqual({ queued: 0 });
    await settle(t);
    expect(sent).toHaveLength(1);
  });

  test("only those it did not reach get it", async () => {
    const t = harness();
    let turn = 0;
    const { eventId } = await broken(t, ["one", "two"], () => {
      turn += 1;
      return turn === 1 ? Response.json({ id: "ok" }) : refused(422, "validation_error")();
    });
    await allowRetry(t);
    expect(await retry(t, eventId)).toEqual({ queued: 1 });
    await settle(t);
    expect(sent.map(({ to }) => to)).toEqual(["two@example.test"]);
  });

  test("a person who left before the press, or between the press and the sending, gets nothing", async () => {
    const t = harness();
    const { eventId, staff } = await broken(t, ["one", "two"]);
    await allowRetry(t);
    const leave = (key: "one" | "two") =>
      t.run((ctx) => ctx.db.patch("staffUsers", staff[key], { active: false }));
    await leave("one");
    expect(await failed(t)).toMatchObject([{ retry: { count: 1, state: "ready" } }]);
    expect(await retry(t, eventId)).toEqual({ queued: 1 });
    await leave("two");
    await settle(t);
    expect(sent).toEqual([]);
  });

  test("a corrected address does not get it, and staff read that it changed", async () => {
    const t = harness();
    const { eventId, staff } = await broken(t);
    await allowRetry(t);
    await t.run((ctx) =>
      ctx.db.patch("staffUsers", staff.one, {
        email: "right@example.test",
        emailNormalized: "right@example.test",
      })
    );
    expect(await failed(t)).toMatchObject([{ retry: { count: 0, state: "address_changed" } }]);
    expect(await retry(t, eventId)).toEqual({ queued: 0 });
    await settle(t);
    expect(sent).toEqual([]);
  });

  test("one that may have arrived keeps its key within a day, and is not sent after it", async () => {
    const t = harness();
    const unclear = refused(500, "internal_server_error");
    const { eventId } = await broken(t, ["one"], unclear);
    await allowRetry(t);
    const [row] = await failed(t);
    expect(row.failures).toMatchObject([{ reason: "may_have_arrived" }]);
    expect(row.retry.state).toBe("ready");
    vi.setSystemTime(NOW + DAY_MS + 1);
    expect(await failed(t)).toMatchObject([{ retry: { count: 0, state: "may_have_arrived" } }]);
    expect(await retry(t, eventId)).toEqual({ queued: 0 });
    await settle(t);
    expect(sent).toEqual([]);
  });

  test("while the switch is off nothing goes, not even one that was already waiting", async () => {
    const t = harness();
    const { eventId } = await broken(t);
    expect(await failed(t)).toMatchObject([{ retry: { state: "off" } }]);
    await expect(retry(t, eventId)).rejects.toThrow("switched off");
    await allowRetry(t);
    await retry(t, eventId);
    await allowRetry(t, "disabled");
    await settle(t);
    expect(sent).toEqual([]);
  });

  test("nothing goes again by itself", async () => {
    const t = harness();
    await broken(t);
    await allowRetry(t);
    vi.setSystemTime(NOW + DAY_MS / 2);
    await t.action(internal.crm.notificationEmailRepair.repairStuckEmails, {
      confirm: "drop the old emails",
    });
    await settle(t);
    expect(sent).toEqual([]);
  });

  test("old news is not sent", async () => {
    const t = harness();
    const { eventId } = await broken(t);
    await allowRetry(t);
    vi.setSystemTime(NOW + 8 * DAY_MS);
    expect(await failed(t)).toMatchObject([{ retry: { count: 0, state: "too_old" } }]);
    expect(await retry(t, eventId)).toEqual({ queued: 0 });
  });
});
