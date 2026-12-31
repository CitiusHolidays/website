import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { filterRecordsByDateRange } from "./lib";
import { metricHarness } from "./metric.fixture";
import { notificationWorkAudience } from "./notificationWorkAudience";
import { minorReferenceDate } from "./travellerGuardianPolicy";

/** At 02:00 in India the server's own clock still says yesterday, here also last month. */
const TWO_AM = Date.parse("2026-12-01T02:00:00+05:30");
const TODAY = "2026-12-01";
const YESTERDAY = "2026-11-30";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(TWO_AM);
});
afterEach(() => vi.useRealTimers());

function office() {
  const h = metricHarness();
  rateLimiterTest.register(h.t, "rateLimiter");
  return h;
}

const periodsOf = async ({ t }: ReturnType<typeof office>) =>
  await t.run(async (ctx) =>
    (await ctx.db.query("crmMetricBuckets").collect())
      .filter((row) => row.scope === "all" && row.values && "queries.total" in row.values)
      .map((row) => `${row.periodKey}: ${row.values?.["queries.total"]}`)
      .sort()
  );

describe("At 02:00 in India it is already the new day", () => {
  test("a query raised now counts for today and this month", async () => {
    const h = office();
    await h.enquiry({ createdAt: TWO_AM });
    await h.recount();
    expect(await periodsOf(h)).toEqual(["2026-12-01: 1", "2026-12: 1"]);
  });

  test("a picked period starts and ends at midnight in India", () => {
    const at = (time: string) => ({ createdAt: Date.parse(`${time}+05:30`) });
    const rows = [
      at("2026-11-30T23:59:59"),
      at("2026-12-01T00:00:00"),
      at("2026-12-01T23:59:59"),
      at("2026-12-02T00:00:00"),
    ];
    expect(filterRecordsByDateRange(rows, { from: TODAY, to: TODAY })).toEqual(rows.slice(1, 3));
  });

  test("an expense without a date is today's", async () => {
    const h = office();
    const admin = await h.admin();
    await admin.mutation(api.crm.finance.createExpense, {
      amount: 100,
      category: "Office",
      paidBy: "Employee",
    });
    const [expense] = await h.t.run((ctx) => ctx.db.query("expenseEntries").collect());
    expect(expense.expenseDate).toBe(TODAY);
  });

  test("a trip without dates measures age today", () => {
    expect(minorReferenceDate(undefined, undefined, TWO_AM)).toBe(TODAY);
  });

  test("an invoice due yesterday is overdue, for the total, the reminder and its email", async () => {
    const h = office();
    const admin = await h.admin();
    await h.t.run(async (ctx) => {
      const [staff] = await ctx.db.query("staffUsers").collect();
      await ctx.db.patch("staffUsers", staff._id, { roles: ["Admin", "Accounts Head"] });
    });
    const jobCardId = await h.job();
    const [late, due] = await Promise.all([
      h.invoice(jobCardId, { dueDate: YESTERDAY }),
      h.invoice(jobCardId, { dueDate: TODAY }),
    ]);
    await h.recount();
    const overdue = await h.t.run(async (ctx) =>
      (await ctx.db.query("crmMetricProjections").collect())
        .filter((row) => row.values["invoices.overdue"])
        .map((row) => row.sourceId)
    );
    expect(overdue).toEqual([late]);
    const audience = (id: string) =>
      h.t.run(
        async (ctx) =>
          (await notificationWorkAudience(ctx, "invoice_overdue_balance", "invoice", id)).length
      );
    expect(await Promise.all([audience(late), audience(due)])).toEqual([1, 0]);

    await h.t.mutation(internal.crm.workflowNudges.runScheduledNudges, {});
    await h.settle();
    const reminded = await h.t.run(async (ctx) =>
      (await ctx.db.query("notifications").collect())
        .filter((row) => row.entityType === "invoice")
        .map((row) => row.entityId)
    );
    expect(new Set(reminded)).toEqual(new Set([late]));
    expect(admin).toBeDefined();
  });

  test("Run nudges now finds yesterday's invoice and the trip exactly 14 days away", async () => {
    const h = office();
    const admin = await h.admin();
    await h.t.run(async (ctx) => {
      const [staff] = await ctx.db.query("staffUsers").collect();
      await ctx.db.patch("staffUsers", staff._id, {
        roles: ["Admin", "Accounts Head", "Operations Head"],
      });
    });
    const jobCardId = await h.job({ travelStartDate: "2026-12-15" });
    await h.invoice(jobCardId, { dueDate: YESTERDAY });
    await h.t.run((ctx) =>
      ctx.db.insert("travellers", {
        callingStatus: "Pending",
        createdAt: TWO_AM,
        createdBy: "fixture",
        foodPreference: "Veg",
        fullName: "Synthetic traveller",
        guestType: "Employee",
        jobCardId,
        passportStatus: "Pending",
        paymentType: "Company Paid",
        roomType: "Double",
        ticketStatus: "Pending Issue",
        updatedAt: TWO_AM,
        visaRequired: true,
        visaStatus: "Not Started",
      })
    );
    await admin.mutation(api.crm.workflowNudges.runNudgesNow, {});
    await h.settle();
    const titles = await h.t.run(async (ctx) =>
      (await ctx.db.query("notifications").collect()).map((row) => row.title)
    );
    expect(titles).toContain("Invoice has overdue balance");
    expect(titles).toContain("Visa blockers before departure");
  });

  test("a departure of yesterday is over, and one 14 days from today is near", async () => {
    const h = office();
    await h.admin();
    await h.t.run(async (ctx) => {
      const [staff] = await ctx.db.query("staffUsers").collect();
      await ctx.db.patch("staffUsers", staff._id, { roles: ["Operations Head"] });
    });
    const jobs = await Promise.all(
      [YESTERDAY, TODAY, "2026-12-15", "2026-12-16"].map((travelStartDate) =>
        h.job({ travelStartDate })
      )
    );
    await h.t.run(async (ctx) => {
      for (const jobCardId of jobs) {
        await ctx.db.insert("travellers", {
          callingStatus: "Pending",
          createdAt: TWO_AM,
          createdBy: "fixture",
          foodPreference: "Veg",
          fullName: "Synthetic traveller",
          guestType: "Employee",
          jobCardId,
          passportStatus: "Pending",
          paymentType: "Company Paid",
          roomType: "Double",
          ticketStatus: "Pending Issue",
          updatedAt: TWO_AM,
          visaRequired: true,
          visaStatus: "Not Started",
        });
      }
    });
    const near = await h.t.run(
      async (ctx) =>
        await Promise.all(
          jobs.map(
            async (id) =>
              (await notificationWorkAudience(ctx, "departure_14d_visa_not_ready", "jobCard", id))
                .length
          )
        )
    );
    expect(near).toEqual([0, 1, 1, 0]);
    await h.t.mutation(internal.crm.workflowNudges.runScheduledNudges, {});
    await h.settle();
    const reminded = await h.t.run(async (ctx) =>
      (await ctx.db.query("notifications").collect())
        .filter((row) => row.title === "Visa blockers before departure")
        .map((row) => row.entityId)
    );
    expect(new Set(reminded)).toEqual(new Set([jobs[1], jobs[2]]));
  });
});

describe("Totals stored before the change", () => {
  test("a forced recount moves them to India's day once, and a second one changes nothing", async () => {
    const h = office();
    const early = await h.enquiry({ createdAt: TWO_AM });
    await h.enquiry({ createdAt: Date.parse("2026-12-01T12:00:00+05:30") });
    await h.recount();
    // As the old rule stored it: the early one a day, and a month, before.
    await h.t.run(async (ctx) => {
      const rows = await ctx.db.query("crmMetricProjections").collect();
      const row = rows.find(({ sourceId }) => sourceId === early);
      if (!row) {
        throw new Error("The query was not counted");
      }
      await ctx.db.patch("crmMetricProjections", row._id, {
        day: YESTERDAY,
        fingerprint: JSON.stringify({ day: YESTERDAY }),
      });
      const buckets = await ctx.db.query("crmMetricBuckets").collect();
      for (const bucket of buckets) {
        await ctx.db.patch("crmMetricBuckets", bucket._id, {
          values: Object.fromEntries(
            Object.entries<number>(bucket.values ?? {}).map(([key, value]) => [key, value / 2])
          ),
        });
        await ctx.db.insert("crmMetricBuckets", {
          periodKey: bucket.periodType === "day" ? YESTERDAY : YESTERDAY.slice(0, 7),
          periodType: bucket.periodType,
          scope: bucket.scope,
          updatedAt: TWO_AM,
          values: row.values,
        });
      }
    });
    expect(await periodsOf(h)).toEqual([
      "2026-11-30: 1",
      "2026-11: 1",
      "2026-12-01: 1",
      "2026-12: 1",
    ]);

    await h.recount({ force: true });
    const once = await periodsOf(h);
    expect(once).toEqual(["2026-12-01: 2", "2026-12: 2"]);
    expect(await h.audit()).toMatchObject({ duplicatePeriods: 0, wrongAmounts: 0 });
    await h.recount({ force: true });
    expect(await periodsOf(h)).toEqual(once);
  });
});
