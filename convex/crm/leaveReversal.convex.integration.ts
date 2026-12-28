import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { inclusiveLeaveDays } from "./leavePolicy";

// Synthetic data only.
const NOW = Date.parse("2026-12-01T06:00:00Z");
const ISSUER = "https://leave-reversal.test";
const YEARS = ["2025-2026", "2026-2027"] as const;
const TYPES = ["Casual", "Sick"] as const;
const OPENING = 30;
type LeaveType = (typeof TYPES)[number];

async function setup() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const staffId = await t.run(async (ctx) => {
    const person = (name: string, roles: ("Admin" | "Sales")[]) => {
      const email = `${name}@leave-reversal.test`;
      return ctx.db.insert("staffUsers", {
        active: true,
        authUserId: name,
        createdAt: NOW,
        email,
        emailNormalized: email,
        name: `Synthetic ${name}`,
        roles,
        updatedAt: NOW,
      });
    };
    await person("admin", ["Admin"]);
    await ctx.db.insert("authIdentityLinks", {
      canonicalAuthUserId: `${ISSUER}|admin`,
      createdAt: NOW,
      legacyAuthUserId: "admin",
      status: "linked",
      updatedAt: NOW,
    });
    const id = await person("seller", ["Sales"]);
    for (const fiscalYear of YEARS) {
      for (const leaveType of TYPES) {
        await ctx.db.insert("staffLeaveBalances", {
          accruedDays: 0,
          availableDays: OPENING,
          carriedForwardDays: 0,
          encashableDays: 0,
          fiscalYear,
          leaveType,
          openingDays: OPENING,
          staffId: id,
          updatedAt: NOW,
          usedDays: 0,
        });
      }
    }
    return id;
  });
  const admin = t.withIdentity({ issuer: ISSUER, subject: "admin" });
  return {
    admin,
    approve: async (leaveId: Id<"staffLeaveRecords">) => {
      await admin.mutation(api.crm.leave.decide, { leaveId, status: "Approved" });
      await admin.mutation(api.crm.leave.decide, { leaveId, status: "Approved" });
    },
    balance: (fiscalYear: string, leaveType: LeaveType) =>
      t.run(async (ctx) => {
        const row = await ctx.db
          .query("staffLeaveBalances")
          .withIndex("by_staffId_and_fiscalYear_and_leaveType", (q) =>
            q.eq("staffId", staffId).eq("fiscalYear", fiscalYear).eq("leaveType", leaveType)
          )
          .unique();
        return { available: row?.availableDays, used: row?.usedDays };
      }),
    ledger: () =>
      t.run(async (ctx) =>
        (await ctx.db.query("staffLeaveLedger").collect()).map((entry) => ({
          days: entry.days,
          entryType: entry.entryType,
          fiscalYear: entry.fiscalYear,
          leaveType: entry.leaveType,
        }))
      ),
    request: (startDate: string, endDate: string, leaveType: LeaveType = "Casual") =>
      t.run((ctx) =>
        ctx.db.insert("staffLeaveRecords", {
          createdAt: NOW,
          createdBy: "seller",
          endDate,
          leaveType,
          reason: "Synthetic request",
          staffId,
          startDate,
          status: "Pending",
          updatedAt: NOW,
        })
      ),
    staffId,
    t,
  };
}

describe("The balance follows the approved leave", () => {
  test("Deleting an approved leave gives its days back, once", async () => {
    const lab = await setup();
    const leaveId = await lab.request("2026-12-07", "2026-12-08");
    await lab.approve(leaveId);
    expect(await lab.balance("2026-2027", "Casual")).toEqual({ available: 28, used: 2 });

    await lab.admin.mutation(api.crm.leave.remove, { leaveId });
    expect(await lab.balance("2026-2027", "Casual")).toEqual({ available: 30, used: 0 });
    await expect(lab.admin.mutation(api.crm.leave.remove, { leaveId })).rejects.toThrow();
    expect(await lab.balance("2026-2027", "Casual")).toEqual({ available: 30, used: 0 });
    expect((await lab.ledger()).map((entry) => entry.entryType)).toEqual(["usage", "reversal"]);
  });

  test("Deleting a leave that never took days changes nothing", async () => {
    const lab = await setup();
    const [pending, rejected, halfway] = await Promise.all([
      lab.request("2026-12-07", "2026-12-07"),
      lab.request("2026-12-09", "2026-12-09"),
      lab.request("2026-12-11", "2026-12-11"),
    ]);
    await lab.admin.mutation(api.crm.leave.decide, { leaveId: rejected, status: "Rejected" });
    await lab.admin.mutation(api.crm.leave.decide, { leaveId: halfway, status: "Approved" });
    for (const leaveId of [pending, rejected, halfway]) {
      await lab.admin.mutation(api.crm.leave.remove, { leaveId });
    }
    expect(await lab.balance("2026-2027", "Casual")).toEqual({ available: 30, used: 0 });
    expect(await lab.ledger()).toEqual([]);
  });

  test("The days return to the year and type they came from after the leave was changed", async () => {
    const lab = await setup();
    const leaveId = await lab.request("2026-03-30", "2026-03-31");
    await lab.approve(leaveId);
    await lab.admin.mutation(api.crm.leave.update, {
      endDate: "2026-04-03",
      leaveId,
      leaveType: "Sick",
      startDate: "2026-04-01",
    });
    expect(await lab.balance("2025-2026", "Casual")).toEqual({ available: 30, used: 0 });
    expect(await lab.balance("2026-2027", "Sick")).toEqual({ available: 27, used: 3 });

    await lab.admin.mutation(api.crm.leave.update, { leaveId, reason: "Synthetic note" });
    expect(await lab.ledger()).toHaveLength(3);
    await lab.admin.mutation(api.crm.leave.remove, { leaveId });
    expect(await lab.balance("2026-2027", "Sick")).toEqual({ available: 30, used: 0 });
  });

  test("A year that has lapsed stays empty", async () => {
    const lab = await setup();
    const leaveId = await lab.request("2026-03-10", "2026-03-11");
    await lab.approve(leaveId);
    await lab.t.run(async (ctx) => {
      const row = await ctx.db
        .query("staffLeaveBalances")
        .withIndex("by_staffId_and_fiscalYear_and_leaveType", (q) =>
          q.eq("staffId", lab.staffId).eq("fiscalYear", "2025-2026").eq("leaveType", "Casual")
        )
        .unique();
      if (!row) {
        throw new Error("No balance to lapse");
      }
      await ctx.db.patch("staffLeaveBalances", row._id, { availableDays: 0 });
      await ctx.db.insert("staffLeaveLedger", {
        createdAt: NOW,
        createdBy: "system",
        days: 28,
        entryType: "lapse",
        fiscalYear: "2025-2026",
        leaveType: "Casual",
        staffId: lab.staffId,
      });
    });
    await lab.admin.mutation(api.crm.leave.remove, { leaveId });
    expect(await lab.balance("2025-2026", "Casual")).toEqual({ available: 0, used: 0 });
  });
});

/** Small seeded generator, so a failing run can be repeated. */
function random(seed: number) {
  let state = seed;
  return (limit: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % limit;
  };
}

interface LiveLeave {
  approved: boolean;
  endDate: string;
  leaveType: LeaveType;
  startDate: string;
}

function daysTaken(rows: LiveLeave[], fiscalYear: string, leaveType: LeaveType) {
  return rows
    .filter((row) => row.approved && row.leaveType === leaveType)
    .filter((row) => (row.startDate < "2026-04-01" ? YEARS[0] : YEARS[1]) === fiscalYear)
    .reduce((sum, row) => sum + inclusiveLeaveDays(row.startDate, row.endDate), 0);
}

const MONTHS = ["2026-02", "2026-03", "2026-04", "2026-12"] as const;

function randomDates(pick: (limit: number) => number) {
  const month = MONTHS[pick(MONTHS.length)] ?? MONTHS[0];
  const first = 1 + pick(25);
  const day = (value: number) => `${month}-${String(value).padStart(2, "0")}`;
  return { endDate: day(first + pick(3)), startDate: day(first) };
}

/** Days nobody asked for yet: the CRM refuses a day that another request already holds. */
function freeDates(pick: (limit: number) => number, others: LiveLeave[]) {
  let dates = randomDates(pick);
  while (others.some((row) => row.startDate <= dates.endDate && row.endDate >= dates.startDate)) {
    dates = randomDates(pick);
  }
  return dates;
}

const EVERY_BALANCE = YEARS.flatMap((fiscalYear) =>
  TYPES.map((leaveType) => ({ fiscalYear, leaveType }))
);

test.each([11, 29, 47, 83])(
  "Any order of requests, approvals, changes and deletions adds up (seed %i)",
  async (seed) => {
    const lab = await setup();
    const pick = random(seed);
    const live = new Map<Id<"staffLeaveRecords">, LiveLeave>();
    const span = (except?: Id<"staffLeaveRecords">) =>
      freeDates(
        pick,
        [...live].flatMap(([id, row]) => (id === except ? [] : [row]))
      );
    for (let step = 0; step < 24; step += 1) {
      const ids = [...live.keys()];
      const leaveId = ids[pick(Math.max(ids.length, 1))];
      const record = leaveId ? live.get(leaveId) : undefined;
      const action = pick(4);
      if (action === 0 || !(leaveId && record)) {
        const dates = span();
        const leaveType = TYPES[pick(2)] ?? "Casual";
        const id = await lab.request(dates.startDate, dates.endDate, leaveType);
        live.set(id, { ...dates, approved: false, leaveType });
      } else if (action === 1 && !record.approved) {
        await lab.approve(leaveId);
        record.approved = true;
      } else if (action === 2) {
        const change = { ...span(leaveId), leaveType: TYPES[pick(2)] ?? "Casual" };
        await lab.admin.mutation(api.crm.leave.update, { leaveId, ...change });
        Object.assign(record, change);
      } else if (action === 3) {
        await lab.admin.mutation(api.crm.leave.remove, { leaveId });
        live.delete(leaveId);
      }
      for (const { fiscalYear, leaveType } of EVERY_BALANCE) {
        const used = daysTaken([...live.values()], fiscalYear, leaveType);
        expect(await lab.balance(fiscalYear, leaveType)).toEqual({
          available: Math.max(OPENING - used, 0),
          used,
        });
      }
    }
  }
);
