import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { forRandomCases, type RandomCase } from "../../test-helpers/randomCases";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { outcome } from "./groupWrites.fixture";
import { fiscalYearForDate, inclusiveLeaveDays, type LeaveType } from "./leavePolicy";

// Synthetic data only. leaveReversal.convex.integration.ts covers balances that already exist; here
// a person starts with none, as at the start of a year, and asks through the same door as staff.

const NOW = Date.parse("2026-12-01T06:00:00Z");
const ISSUER = "https://leave-random.test";
const YEARS = ["2025-2026", "2026-2027"] as const;
/** The days a confirmed person has for a year, and the most they can take at once. */
const ALLOWED = {
  Bereavement: { atOnce: 5, year: 5 },
  Casual: { atOnce: 3, year: 8 },
  Marriage: { atOnce: 5, year: 5 },
  Paternity: { atOnce: 10, year: 10 },
  Sick: { atOnce: Number.POSITIVE_INFINITY, year: 10 },
} as const satisfies Partial<Record<LeaveType, { atOnce: number; year: number }>>;
type Counted = keyof typeof ALLOWED;
// SAFETY: the keys of ALLOWED are exactly these types.
const COUNTED = Object.keys(ALLOWED) as Counted[];

async function office() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const person = (name: string, roles: Doc<"staffUsers">["roles"]) =>
    t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId: `${ISSUER}|${name}`,
        createdAt: NOW,
        email: `${name}@example.invalid`,
        emailNormalized: `${name}@example.invalid`,
        name,
        roles,
        updatedAt: NOW,
      })
    );
  await person("admin", ["Admin"]);
  const staffId = await person("seller", ["Sales"]);
  const as = (name: string) =>
    t.withIdentity({ issuer: ISSUER, subject: name, tokenIdentifier: `${ISSUER}|${name}` });
  const admin = as("admin");
  const seller = as("seller");
  return {
    admin,
    /** The head's review, then HR's. Answers whether the leave is approved after them. */
    approve: async (leaveId: Id<"staffLeaveRecords">) => {
      const decide = () =>
        outcome(admin.mutation(api.crm.leave.decide, { leaveId, status: "Approved" }));
      const answers = [await decide(), await decide()];
      const leave = await t.run((ctx) => ctx.db.get("staffLeaveRecords", leaveId));
      return { answers, approved: leave?.status === "Approved" };
    },
    ask: async (request: { endDate: string; leaveType: LeaveType; startDate: string }) => {
      const asked = seller.mutation(api.crm.leave.create, { ...request, reason: "Synthetic" });
      const answer = await outcome(asked);
      if (answer !== "saved") {
        return { answer };
      }
      // SAFETY: the mutation answers with the id of the leave it just made.
      return { answer, leaveId: (await asked).id as Id<"staffLeaveRecords"> };
    },
    balance: async (fiscalYear: string, leaveType: LeaveType) => {
      const all = await admin.query(api.crm.leave.balances, {
        fiscalYear,
        referenceDate: "2026-12-01",
        staffId,
      });
      const row = all.find((balance) => balance.leaveType === leaveType);
      return { available: row?.availableDays, used: row?.usedDays };
    },
  };
}

interface Leave {
  approved: boolean;
  days: number;
  fiscalYear: string;
  leaveType: Counted;
}

function randomDates(random: RandomCase) {
  // March and April sit on either side of the policy year; December is mid-year.
  const month = random.pick(["2026-02", "2026-03", "2026-04", "2026-12"]);
  const first = random.int(1, 20);
  const day = (value: number) => `${month}-${String(value).padStart(2, "0")}`;
  return { endDate: day(first + random.int(0, 7)), startDate: day(first) };
}

type Office = Awaited<ReturnType<typeof office>>;
type Leaves = Map<Id<"staffLeaveRecords">, Leave>;

const used = (leaves: Leaves, fiscalYear: string, leaveType: Counted) =>
  [...leaves.values()]
    .filter((row) => row.approved && row.fiscalYear === fiscalYear)
    .filter((row) => row.leaveType === leaveType)
    .reduce((sum, row) => sum + row.days, 0);
const left = (leaves: Leaves, fiscalYear: string, leaveType: Counted) =>
  ALLOWED[leaveType].year - used(leaves, fiscalYear, leaveType);

const ACTIONS = {
  approve: async (lab: Office, leaves: Leaves, random: RandomCase) => {
    const [leaveId, leave] = random.pick([...leaves].filter(([, row]) => !row.approved));
    const fits = leave.days <= left(leaves, leave.fiscalYear, leave.leaveType);
    const { answers, approved } = await lab.approve(leaveId);
    random.note(`approve ${JSON.stringify(leave)}: ${answers.join(" ")}`);
    // Two requests can each fit while they wait, and only one of them once it is approved.
    expect(approved).toBe(fits);
    leave.approved = approved;
  },
  ask: async (lab: Office, leaves: Leaves, random: RandomCase) => {
    const dates = randomDates(random);
    const leaveType = random.pick(COUNTED);
    const fiscalYear = fiscalYearForDate(dates.startDate);
    const days = inclusiveLeaveDays(dates.startDate, dates.endDate);
    const allowed =
      days <= ALLOWED[leaveType].atOnce && days <= left(leaves, fiscalYear, leaveType);
    const { answer, leaveId } = await lab.ask({ ...dates, leaveType });
    random.note(`ask for ${leaveType} ${dates.startDate} to ${dates.endDate}: ${answer}`);
    expect(leaveId !== undefined).toBe(allowed);
    if (leaveId) {
      leaves.set(leaveId, { approved: false, days, fiscalYear, leaveType });
    }
  },
  delete: async (lab: Office, leaves: Leaves, random: RandomCase) => {
    const [leaveId, leave] = random.pick([...leaves]);
    random.note(`delete ${JSON.stringify(leave)}`);
    await lab.admin.mutation(api.crm.leave.remove, { leaveId });
    leaves.delete(leaveId);
  },
  refuse: async (lab: Office, leaves: Leaves, random: RandomCase) => {
    const [leaveId, leave] = random.pick([...leaves].filter(([, row]) => !row.approved));
    random.note(`refuse ${JSON.stringify(leave)}`);
    await lab.admin.mutation(api.crm.leave.decide, { leaveId, status: "Rejected" });
    leaves.delete(leaveId);
  },
};

function randomAction(leaves: Leaves, random: RandomCase) {
  const waiting = [...leaves.values()].some((row) => !row.approved);
  return random.pick([
    ACTIONS.ask,
    ACTIONS.ask,
    ...(leaves.size > 0 ? [ACTIONS.delete] : []),
    ...(waiting ? [ACTIONS.approve, ACTIONS.approve, ACTIONS.refuse] : []),
  ]);
}

test("Asking, approving, refusing and deleting always leaves the right balance", {
  timeout: 60_000,
}, async () => {
  await forRandomCases(8, async (random) => {
    const lab = await office();
    const leaves: Leaves = new Map();
    for (let count = 0; count < 16; count += 1) {
      await randomAction(leaves, random)(lab, leaves, random);
      for (const fiscalYear of YEARS) {
        for (const leaveType of COUNTED) {
          expect(await lab.balance(fiscalYear, leaveType)).toEqual({
            available: left(leaves, fiscalYear, leaveType),
            used: used(leaves, fiscalYear, leaveType),
          });
        }
      }
    }
  });
});

describe("Privilege leave", () => {
  // Known bug 12: the first approved Privilege leave of a year takes one day too many. This starts
  // to fail once that is fixed; drop `.fails` then.
  test.fails("takes the days asked for, from the first leave of the year", async () => {
    const lab = await office();
    const before = await lab.balance("2026-2027", "Privilege");
    const { answer, leaveId } = await lab.ask({
      endDate: "2026-12-08",
      leaveType: "Privilege",
      startDate: "2026-12-07",
    });
    if (!leaveId) {
      throw new Error(answer);
    }
    await lab.approve(leaveId);
    const after = await lab.balance("2026-2027", "Privilege");
    expect(after).toEqual({ available: Number(before.available) - 2, used: 2 });
  });
});

describe("Changing an approved leave", () => {
  /** Eight of the year's ten Sick days are approved, as leaves of six and of two days. */
  async function twoDaysLeft() {
    const lab = await office();
    const take = async (startDate: string, endDate: string) => {
      const { answer, leaveId } = await lab.ask({ endDate, leaveType: "Sick", startDate });
      if (!leaveId) {
        throw new Error(answer);
      }
      expect((await lab.approve(leaveId)).approved).toBe(true);
      return leaveId;
    };
    await take("2026-12-01", "2026-12-06");
    const leaveId = await take("2026-12-10", "2026-12-11");
    expect(await lab.balance("2026-2027", "Sick")).toEqual({ available: 2, used: 8 });
    return {
      changeEnd: (endDate: string) =>
        outcome(lab.admin.mutation(api.crm.leave.update, { endDate, leaveId })),
      lab,
    };
  }

  test("is saved when the balance covers it", async () => {
    const { changeEnd, lab } = await twoDaysLeft();
    expect(await changeEnd("2026-12-13")).toBe("saved");
    expect(await lab.balance("2026-2027", "Sick")).toEqual({ available: 0, used: 10 });
  });

  // A rule Citius set after these tests were written, and the CRM does not keep yet. This starts to
  // fail once it is built; drop `.fails` then.
  test.fails("is refused when the balance does not cover it", async () => {
    const { changeEnd, lab } = await twoDaysLeft();
    expect(await changeEnd("2026-12-14")).not.toBe("saved");
    expect(await lab.balance("2026-2027", "Sick")).toEqual({ available: 2, used: 8 });
  });
});
