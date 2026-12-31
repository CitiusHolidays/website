import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { classifyCustomerJourney } from "../customerJourneyModel";
import { filterRecordsByDateRange } from "./lib";
import { metricHarness } from "./metric.fixture";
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

  test("an invoice due yesterday is overdue in the total", async () => {
    const h = office();
    const _admin = await h.admin();
    await h.t.run(async (ctx) => {
      const [staff] = await ctx.db.query("staffUsers").collect();
      await ctx.db.patch("staffUsers", staff._id, { roles: ["Admin", "Accounts Head"] });
    });
    const jobCardId = await h.job();
    const [late, _due] = await Promise.all([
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
  });
});

/** Presses "Run nudges now" as an Admin until every page is done, and names what each notice is about. */
async function runNudgesNow(h: ReturnType<typeof office>) {
  const [admin] = await Promise.all([
    h.admin(),
    h.t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        createdAt: 1000,
        email: "head@metric.test",
        emailNormalized: "head@metric.test",
        name: "Synthetic Head",
        roles: ["Accounts Head", "Operations Head", "Head of Ticketing"],
        updatedAt: 1000,
      })
    ),
  ]);
  await admin.mutation(api.crm.workflowNudges.runNudgesNow, {});
  await h.settle();
  return await h.t.run(async (ctx) =>
    (await ctx.db.query("notifications").collect()).map((row) => `${row.title}: ${row.entityId}`)
  );
}

function notReady(h: ReturnType<typeof office>, jobCardId: Id<"jobCards">) {
  return h.t.run((ctx) =>
    ctx.db.insert("travellers", {
      callingStatus: "Pending",
      createdAt: 1000,
      createdBy: "admin",
      foodPreference: "Veg",
      fullName: "Synthetic Guest",
      guestType: "Employee",
      jobCardId,
      passportExpiryDate: YESTERDAY,
      paymentType: "Company Paid",
      roomType: "Single",
      ticketStatus: "Pending Issue",
      updatedAt: 1000,
      visaRequired: true,
      visaStatus: "Not Started",
    })
  );
}

describe("Run nudges now at 02:00 in India goes by the new day", () => {
  test("an invoice due yesterday is overdue, and one due today is not", async () => {
    const h = office();
    const jobCardId = await h.job();
    const late = await h.invoice(jobCardId, { dueDate: YESTERDAY });
    await h.invoice(jobCardId, { dueDate: TODAY });
    expect((await runNudgesNow(h)).filter((notice) => notice.startsWith("Invoice"))).toEqual([
      `Invoice has overdue balance: ${late}`,
    ]);
  });

  test("the fourteen days before a departure count from today", async () => {
    const h = office();
    const [gone, leavesToday, lastDay, tooFar] = await Promise.all(
      [YESTERDAY, TODAY, "2026-12-15", "2026-12-16"].map((travelStartDate) =>
        h.job({ travelStartDate })
      )
    );
    await Promise.all([gone, leavesToday, lastDay, tooFar].map((id) => notReady(h, id)));
    const notices = await runNudgesNow(h);
    const about = (title: string) =>
      new Set(
        notices.filter((notice) => notice.startsWith(title)).map((line) => line.split(": ")[1])
      );
    expect(about("Visa blockers")).toEqual(new Set([leavesToday, lastDay]));
    expect(about("Ticket blockers")).toEqual(new Set([leavesToday, lastDay]));
    expect(about("Passport validity")).toEqual(new Set([leavesToday, lastDay, tooFar]));
  });
});

test("a customer's trip that ended yesterday is past", () => {
  const ended = (endDate: string) =>
    classifyCustomerJourney({ status: "confirmed" }, { endDate, startDate: "2026-11-20" }, TWO_AM);
  expect(ended(YESTERDAY)).toBe("past");
  expect(ended(TODAY)).toBe("upcoming");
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
