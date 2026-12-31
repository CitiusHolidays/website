import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import schema from "../schema";
import { modules } from "../test.setup";
import { ALL_ROLES, getRolePermissions, type StaffRole } from "./lib/rolePolicy";

/**
 * Who reads in Recovery about a failed email to one named person: Admin, Directors and that person.
 * Every other read of the same update, and sending it again, stays with the people it was for.
 * Synthetic data only.
 */

const ISSUER = "https://recovery-one-person.test";
const NOW = Date.parse("2026-12-31T06:00:00Z");
const paginationOpts = { cursor: null, numItems: 50 };
type Purpose = { kind: "event" } | { kind: "roles"; roles: string[] };

async function addPerson(ctx: MutationCtx, key: string, roles: StaffRole[]) {
  return await ctx.db.insert("staffUsers", {
    active: true,
    authUserId: `${ISSUER}|${key}`,
    createdAt: NOW,
    email: `${key.replaceAll(" ", "-").toLowerCase()}@example.invalid`,
    emailNormalized: `${key.replaceAll(" ", "-").toLowerCase()}@example.invalid`,
    name: `Synthetic ${key}`,
    roles,
    updatedAt: NOW,
  });
}

/** An update whose email the service refused, as the workflow notices store it. */
async function addFailed(
  ctx: MutationCtx,
  title: string,
  to: Id<"staffUsers">[],
  {
    bell = true,
    purpose = { kind: "event" },
    role,
  }: Partial<{
    bell: boolean;
    purpose: Purpose;
    role: StaffRole;
  }> = {}
) {
  const about = { body: "Synthetic body", createdAt: NOW, title };
  const [first] = to;
  const person = await ctx.db.get("staffUsers", first);
  const eventId = bell
    ? String(
        await ctx.db.insert("notifications", {
          ...about,
          ...(role
            ? { recipientRole: role }
            : { recipientStaffId: first, recipientUserId: person?.authUserId }),
        })
      )
    : `workflow:${title}`;
  await ctx.db.insert("notificationEmailEventOrigins", {
    audienceStaffIds: to,
    audienceUserIds: [],
    createdAt: NOW,
    eventId,
    label: title,
  });
  for (const staffId of to) {
    await ctx.db.insert("notificationEmailOutbox", {
      attempts: 1,
      body: "Synthetic body",
      createdAt: NOW,
      eventId,
      failureCode: "provider_rejected",
      idempotencyKey: `crm-notification/${eventId}/${staffId}`,
      nextAttemptAt: 0,
      recipientPurposes: [purpose],
      recipientStaffId: staffId,
      status: "failed",
      title,
      updatedAt: NOW,
    });
  }
  await ctx.db.insert("notificationEmailEventSummaries", {
    eventId,
    exhausted: to.length,
    queued: 0,
    retrying: 0,
    sending: 0,
    sent: 0,
    skipped: 0,
    total: to.length,
    updatedAt: NOW,
  });
  return eventId;
}

const harness = () => convexTest({ modules, schema, transactionLimits: true });
type Harness = ReturnType<typeof harness>;
const as = (t: Harness, key: string) =>
  t.withIdentity({
    email: `${key.replaceAll(" ", "-").toLowerCase()}@example.invalid`,
    issuer: ISSUER,
    subject: key,
    tokenIdentifier: `${ISSUER}|${key}`,
  });

async function office() {
  const t = harness();
  const ids = await t.run(async (ctx) => {
    const reader = await addPerson(ctx, "reader", ["Sales"]);
    const head = await addPerson(ctx, "head", ["Sales Head"]);
    for (const role of ALL_ROLES) {
      await addPerson(ctx, role, [role]);
    }
    return {
      events: [
        await addFailed(ctx, "To one Sales person", [reader]),
        await addFailed(ctx, "To one head, no bell", [head], { bell: false }),
        await addFailed(ctx, "To two people", [head, reader]),
        await addFailed(ctx, "To a role of one", [head], {
          purpose: { kind: "roles", roles: ["Sales Head"] },
          role: "Sales Head",
        }),
      ],
      head,
      reader,
    };
  });
  return { ...ids, t };
}

const listed = async (t: Harness, key: string) =>
  (await as(t, key).query(api.crm.emailRetry.listFailed, { paginationOpts, referenceNow: NOW }))
    .page;
const byText = (one: string, other: string) => one.localeCompare(other);
const titles = (rows: { title: string }[]) => rows.map(({ title }) => title).sort(byText);
const countOf = async (t: Harness, key: string) =>
  (await as(t, key).query(api.crm.recovery.counts, { referenceNow: NOW })).find(
    ({ kind }) => kind === "email"
  )?.count;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const ONE_PERSONS = ["To one head, no bell", "To one Sales person"];

describe.each(ALL_ROLES)("%s", (role) => {
  const oversees = role === "Admin" || role === "Directors";
  const opensEmail = getRolePermissions([role]).includes("view:emailDeliveryStatus");
  const ofItsRole = role === "Sales Head" ? ["To a role of one"] : [];
  const expected = oversees ? ONE_PERSONS : ofItsRole;

  test("the list and its count hold one person's email only for Admin and Directors", async () => {
    const { t } = await office();
    if (!opensEmail) {
      await expect(listed(t, role)).rejects.toThrow("FORBIDDEN");
      expect(await countOf(t, role)).toBeUndefined();
      return;
    }
    expect(titles(await listed(t, role))).toEqual(expected);
    expect(await countOf(t, role)).toBe(expected.length);
  });

  test("nothing else about the update opens, and only its own people send it again", async () => {
    const { events, t } = await office();
    const me = as(t, role);
    const [bells, summary] = await Promise.all([
      me.query(api.crm.activity.listNotifications, {}),
      me.query(api.crm.activity.notificationSummary, {}),
    ]);
    expect(titles(bells)).toEqual(ofItsRole);
    expect(summary.unreadCount).toBe(ofItsRole.length);
    if (opensEmail) {
      const activity = await me.query(api.crm.notificationEmailLedger.listDeliverySummary, {});
      expect(activity.summaries).toHaveLength(ofItsRole.length);
    }
    for (const eventId of events.slice(0, 3)) {
      await expect(me.mutation(api.crm.emailRetry.retry, { eventId })).rejects.toThrow(
        opensEmail ? "not found" : "FORBIDDEN"
      );
    }
  });
});

test("the person it was for reads it as theirs and may send it again", async () => {
  const { t } = await office();
  const rows = await listed(t, "head");
  expect(titles(rows)).toEqual(["To a role of one", "To one head, no bell", "To two people"]);
  expect(rows.find(({ title }) => title === "To one head, no bell")).toMatchObject({
    recipient: { name: "Synthetic head", you: true },
    sender: "you",
  });
  // A group is a number of people, never a name.
  expect(rows.find(({ title }) => title === "To two people")).toMatchObject({
    recipient: null,
    sender: "you",
  });
});

test("an Admin reads whose it was, and whether that person can send it again", async () => {
  const { head, reader, t } = await office();
  const rowOf = async (title: string) =>
    (await listed(t, "Admin")).find((row) => row.title === title);
  expect(await rowOf("To one head, no bell")).toMatchObject({
    recipient: { name: "Synthetic head", you: false },
    sender: "recipient",
  });
  // Sales does not have Recovery's email, so nobody can press the button.
  expect(await rowOf("To one Sales person")).toMatchObject({
    recipient: { name: "Synthetic reader", you: false },
    sender: "nobody",
  });
  await t.run(async (ctx) => {
    await ctx.db.patch("staffUsers", head, { active: false });
    await ctx.db.delete("staffUsers", reader);
  });
  expect(await rowOf("To one head, no bell")).toMatchObject({ sender: "nobody" });
  expect(await rowOf("To one Sales person")).toMatchObject({
    recipient: { name: null, you: false },
    retry: { state: "nobody" },
    sender: "nobody",
  });
});

test("somebody with two roles, one of them Directors, reads it too", async () => {
  const { t } = await office();
  await t.run((ctx) => addPerson(ctx, "both", ["Finance", "Directors"]));
  expect(titles(await listed(t, "both"))).toEqual(ONE_PERSONS);
});
