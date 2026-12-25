import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { NOTICE_CASES } from "../../test-helpers/notices";
import { api } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";
import { ALL_ROLES, getRolePermissions, PERMISSIONS, type StaffRole } from "./lib/rolePolicy";
import { canOpenRecordPage, recordDestinations } from "./notificationPaths";

// Synthetic data only.
const NOW = Date.parse("2026-12-21T06:00:00Z");
const ISSUER = "https://email-links.test";
const NOTICES = [
  ...new Map(
    NOTICE_CASES.map(({ entityType, title }) => [`${entityType}:${title}`, { entityType, title }])
  ).values(),
];
const COUNTS = { exhausted: 0, queued: 0, retrying: 0, sending: 0, sent: 1, skipped: 0, total: 1 };

/** The log of one person who was sent every notice, half of them with a bell notice and half without. */
async function readLog(role: StaffRole) {
  const t = convexTest({ modules, schema });
  const authUserId = `${ISSUER}|reader`;
  const email = "reader@email-links.test";
  await t.run(async (ctx) => {
    const staffId = await ctx.db.insert("staffUsers", {
      active: true,
      authUserId,
      createdAt: NOW,
      email,
      emailNormalized: email,
      name: "Synthetic reader",
      roles: [role],
      updatedAt: NOW,
    });
    await Promise.all(
      NOTICES.map(async ({ entityType, title }, index) => {
        const about = { createdAt: NOW, entityId: `id-${index}`, entityType };
        const eventId =
          index % 2 === 0
            ? await ctx.db.insert("notifications", {
                ...about,
                body: "",
                recipientStaffId: staffId,
                title,
              })
            : `event-${index}`;
        if (index % 2 === 1) {
          await ctx.db.insert("notificationEmailEventOrigins", {
            ...about,
            audienceStaffIds: [staffId],
            audienceUserIds: [],
            eventId,
            label: title,
          });
        }
        await ctx.db.insert("notificationEmailEventSummaries", {
          ...COUNTS,
          eventId,
          updatedAt: NOW + index,
        });
      })
    );
  });
  const { summaries } = await t
    .withIdentity({ email, issuer: ISSUER, subject: "reader", tokenIdentifier: authUserId })
    .query(api.crm.notificationEmailLedger.listDeliverySummary, { limit: 100 });
  return new Map(summaries.map(({ origin, updatedAt }) => [updatedAt - NOW, origin]));
}

const READERS = ALL_ROLES.filter((role) =>
  getRolePermissions([role]).includes(PERMISSIONS.VIEW_EMAIL_DELIVERY_STATUS)
);

test("The email log is read by the roles this walk covers", () => {
  expect(READERS).toContain("Sales Head");
  expect(READERS.length).toBeGreaterThan(6);
  expect(NOTICES.length).toBeGreaterThan(50);
});

test.each(READERS)(
  "%s: a title in the email log links only to a page they may open",
  async (role) => {
    const log = await readLog(role);
    const access = { allowed: true, permissions: getRolePermissions([role]), roles: [role] };
    expect(log.size).toBe(NOTICES.length);
    const wrong = NOTICES.flatMap(({ entityType, title }, index) => {
      const origin = log.get(index);
      const record = { entityId: `id-${index}`, entityType, title };
      const open = recordDestinations(record).filter(({ page }) => canOpenRecordPage(access, page));
      const right = open.length
        ? origin?.opens === true && origin.href === open[0]?.href
        : // The address stays one that an open tab with the older page can follow.
          origin?.opens === false && origin.href === "/portal/activity";
      return right && origin?.label === title ? [] : [`${title}: ${JSON.stringify(origin)}`];
    });
    expect(wrong).toEqual([]);
  }
);
