import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { projectNotificationInsert } from "./notificationUnreadProjection";

const NOW = new Date("2026-12-26T18:00:00.000Z").getTime();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

type Recipient = Pick<
  Doc<"notifications">,
  "recipientRole" | "recipientStaffId" | "recipientUserId"
>;

async function setup({ projected }: { projected: boolean }) {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const person = async (subject: string, roles: Doc<"staffUsers">["roles"]) => {
    const authUserId = `https://auth.citius.test|${subject}`;
    const staffId = await t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId,
        createdAt: NOW,
        email: `${subject}@citius.test`,
        emailNormalized: `${subject}@citius.test`,
        name: subject,
        roles,
        updatedAt: NOW,
      })
    );
    return { as: t.withIdentity({ subject, tokenIdentifier: authUserId }), authUserId, staffId };
  };
  const [asha, dev] = await Promise.all([
    person("asha", ["Sales", "Operations"]),
    person("dev", ["Sales"]),
  ]);
  if (projected) {
    await t.run((ctx) =>
      ctx.db.insert("notificationUnreadProjectionReadiness", {
        generation: 1,
        key: "notificationUnread",
        ready: true,
        residuals: 0,
        scanned: 0,
        stage: "complete",
        startedAt: NOW,
        status: "complete",
        updatedAt: NOW,
        version: 1,
      })
    );
  }
  const notify = async (count: number, recipient: Recipient, createdAt = NOW - 1000) => {
    for (let start = 0; start < count; start += 100) {
      await t.run(async (ctx) => {
        for (let index = start; index < Math.min(count, start + 100); index += 1) {
          const notice = { ...recipient, createdAt: createdAt - index };
          await ctx.db.insert("notifications", {
            ...notice,
            ...(await projectNotificationInsert(ctx, notice)),
            body: `Body ${index}`,
            title: `Notice ${index}`,
          });
        }
      });
    }
  };
  return { asha, dev, notify, t };
}

type Person = Awaited<ReturnType<typeof setup>>["asha"];
const summary = ({ as }: Person) => as.query(api.crm.activity.notificationSummary, {});
const clearAll = ({ as }: Person) => as.mutation(api.crm.activity.markAllNotificationsRead, {});

for (const projected of [true, false]) {
  test(`Clear all empties one person's unread list and nobody else's (counted: ${projected})`, async () => {
    const { asha, dev, notify } = await setup({ projected });
    await notify(3, { recipientRole: "Sales" });
    await notify(2, { recipientStaffId: asha.staffId });
    await notify(1, { recipientUserId: asha.authUserId });
    await notify(1, { recipientRole: "Operations", recipientStaffId: asha.staffId });
    expect(await summary(asha)).toMatchObject({ unreadCount: 7 });

    expect(await clearAll(asha)).toEqual({ marked: 7 });

    expect(await summary(asha)).toMatchObject({ unreadCount: 0 });
    const kept = await asha.as.query(api.crm.activity.listNotifications, { limit: 20 });
    expect(kept).toHaveLength(7);
    expect(kept.every((notice) => notice.readAt)).toBe(true);
    expect(await summary(dev)).toMatchObject({ unreadCount: 3 });
    expect(await clearAll(asha)).toEqual({ marked: 0 });
  });
}

test("A long history is cleared in the background, and a notice that comes later stays unread", async () => {
  const { asha, dev, notify, t } = await setup({ projected: true });
  await notify(650, { recipientRole: "Sales" });
  await notify(250, { recipientStaffId: asha.staffId });
  await notify(5, { recipientRole: "Operations" });

  expect(await clearAll(asha)).toEqual({ marked: 205 });
  await notify(1, { recipientRole: "Sales" }, NOW + 1000);
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());

  expect(await summary(asha)).toEqual({ coverage: "complete", unreadCount: 1 });
  expect(await summary(dev)).toEqual({ coverage: "complete", unreadCount: 906 - 255 });
});
