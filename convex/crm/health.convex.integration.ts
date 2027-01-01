import type { WithoutSystemFields } from "convex/server";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { type Actor, actor, harness, seed } from "./appTrip.fixture";
import { ALL_ROLES } from "./lib/rolePolicy";

// Sign-in emails and AI answers for an Admin (F122, F125). Synthetic data only.

type Harness = ReturnType<typeof harness>;
type Email = WithoutSystemFields<Doc<"authEmailDeliveries">>;
type Answer = WithoutSystemFields<Doc<"aiTelemetry">>;
const HOUR = 60 * 60 * 1000;

async function setRoles(t: Harness, roles: Doc<"staffUsers">["roles"]) {
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("staffUsers").collect()).find(({ email }) =>
      email.startsWith("sales@")
    );
    if (row) {
      await ctx.db.patch("staffUsers", row._id, { roles });
    }
  });
}
async function setUp() {
  const t = harness();
  await seed(t);
  await setRoles(t, ["Admin"]);
  return t;
}
const read = (t: Harness, who: Actor = "sales") =>
  actor(t, who).query(api.crm.health.lastWeek, { at: Date.now() });

let next = 0;
function addEmail(t: Harness, over: Partial<Email>) {
  const at = Date.now() - HOUR / 2;
  next += 1;
  const row: Email = {
    attempts: 1,
    correlationDigest: String(next).padStart(64, "0"),
    createdAt: at,
    expiresAt: at + HOUR,
    purpose: "password_reset",
    status: "sent",
    updatedAt: at,
    ...over,
  };
  return t.run((ctx) => ctx.db.insert("authEmailDeliveries", row));
}
function addAnswer(t: Harness, over: Partial<Answer>) {
  const row: Answer = {
    createdAt: Date.now(),
    fallback: false,
    feature: "concierge",
    latencyMs: 1000,
    model: "synthetic",
    retentionUntil: Date.now() + HOUR,
    terminalState: "completed",
    ...over,
  };
  return t.run((ctx) => ctx.db.insert("aiTelemetry", row));
}

test("only an Admin may read it", async () => {
  const t = await setUp();
  await expect(read(t)).resolves.toBeTruthy();
  for (const role of ALL_ROLES.filter((name) => name !== "Admin")) {
    await setRoles(t, [role]);
    await expect(read(t), role).rejects.toThrow("FORBIDDEN");
  }
  await expect(read(t, "asha")).rejects.toThrow();
});

describe("sign-in emails", () => {
  test("counts sent, waiting and not sent, with the reasons together", async () => {
    const t = await setUp();
    await addEmail(t, {});
    await addEmail(t, { status: "retrying" });
    await addEmail(t, { failureCode: "provider_rejected", status: "exhausted" });
    await addEmail(t, { failureCode: "provider_rejected", status: "exhausted" });
    await addEmail(t, {
      failureCode: "operator_suppressed",
      purpose: "verification",
      status: "skipped",
      updatedAt: Date.now(),
    });
    expect((await read(t)).emails).toMatchObject({
      failures: [
        { count: 1, purpose: "verification", reason: "operator_suppressed" },
        { count: 2, purpose: "password_reset", reason: "provider_rejected" },
      ],
      notSent: 3,
      sent: 1,
      waiting: 1,
    });
  });

  test("one that never finished before its link ran out did not go", async () => {
    const t = await setUp();
    await addEmail(t, { expiresAt: Date.now() - 1, status: "sending" });
    expect((await read(t)).emails).toMatchObject({
      failures: [{ reason: "never_finished" }],
      notSent: 1,
      waiting: 0,
    });
  });

  test("a stored reason nobody knows comes out as unknown, and no identifier leaves", async () => {
    const t = await setUp();
    await addEmail(t, { failureCode: "asha@example.test bounced", status: "exhausted" });
    const result = await read(t);
    expect(result.emails.failures).toMatchObject([{ reason: "unknown" }]);
    expect(JSON.stringify(result)).not.toMatch(/@|0{20}|synthetic/u);
  });

  test("leaves out what is older than a week", async () => {
    const t = await setUp();
    await addEmail(t, { updatedAt: Date.now() - 8 * 24 * HOUR });
    expect((await read(t)).emails).toMatchObject({ notSent: 0, sent: 0, waiting: 0 });
  });
});

test("AI answers: how many, how fast, failed, and zeros for a page left open since before", async () => {
  const t = await setUp();
  const times = [900, 1000, 1100, 9000];
  await Promise.all([
    ...times.map((latencyMs, index) =>
      addAnswer(t, { latencyMs, usedApprovedFacts: [true, true, false, undefined][index] })
    ),
    addAnswer(t, { latencyMs: 60_000, terminalState: "failed" }),
    addAnswer(t, { terminalState: "interrupted" }),
  ]);
  const [concierge, planner] = (await read(t)).answers;
  expect(concierge).toMatchObject({
    failed: 1,
    finished: 4,
    slowMs: 9000,
    stopped: 1,
    typicalMs: 1000,
    // Whatever old rows hold.
    withFacts: 0,
    withoutFacts: 0,
  });
  expect(planner).toMatchObject({ failed: 0, finished: 0, lastAt: null, typicalMs: null });
});
