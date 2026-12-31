import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only.
const NOW = Date.parse("2026-12-01T06:00:00Z");
const ISSUER = "https://leave-requests.test";
type Role = Doc<"staffUsers">["roles"][number];
interface LeaveDays
  extends Pick<Doc<"staffLeaveRecords">, "endDate" | "leaveType" | "reason" | "startDate"> {}
const DAYS: LeaveDays = {
  endDate: "2026-12-29",
  leaveType: "Casual",
  reason: "Synthetic request",
  startDate: "2026-12-28",
};

function setup() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const as = (name: string) => t.withIdentity({ issuer: ISSUER, subject: name });
  return {
    as,
    balance: async (name: string, leaveType: string) => {
      const rows = await as(name).query(api.crm.leave.balances, { referenceDate: "2026-12-26" });
      const row = rows.find((entry) => entry.leaveType === leaveType);
      return { available: row?.availableDays, used: row?.usedDays };
    },
    decide: (name: string, leaveId: Id<"staffLeaveRecords">, status: "Approved" | "Rejected") =>
      as(name).mutation(api.crm.leave.decide, { leaveId, status }),
    leave: (leaveId: Id<"staffLeaveRecords">) =>
      t.run(async (ctx) => await ctx.db.get("staffLeaveRecords", leaveId)),
    list: async (name: string) =>
      (
        await as(name).query(api.crm.leave.list, {
          paginationOpts: { cursor: null, numItems: 50 },
        })
      ).page,
    listRow: (name: string, leaveId: Id<"staffLeaveRecords">) =>
      as(name).query(api.crm.leave.getListRow, { leaveId }),
    patchPerson: (name: string, patch: Partial<Doc<"staffUsers">>) =>
      t.run(async (ctx) => {
        const email = `${name}@leave-requests.test`;
        const row = await ctx.db
          .query("staffUsers")
          .withIndex("by_emailNormalized", (q) => q.eq("emailNormalized", email))
          .unique();
        if (!row) {
          throw new Error(`No staff member ${name}`);
        }
        await ctx.db.patch("staffUsers", row._id, patch);
      }),
    person: (name: string, roles: Role[], headApproverId?: Id<"staffUsers">) =>
      t.run(async (ctx) => {
        const email = `${name}@leave-requests.test`;
        await ctx.db.insert("authIdentityLinks", {
          canonicalAuthUserId: `${ISSUER}|${name}`,
          createdAt: NOW,
          legacyAuthUserId: name,
          status: "linked",
          updatedAt: NOW,
        });
        return await ctx.db.insert("staffUsers", {
          active: true,
          authUserId: name,
          createdAt: NOW,
          email,
          emailNormalized: email,
          leaveHeadApproverId: headApproverId,
          name: `Synthetic ${name}`,
          roles,
          updatedAt: NOW,
        });
      }),
    request: async (name: string, days: Partial<typeof DAYS> = {}) =>
      (await as(name).mutation(api.crm.leave.create, { ...DAYS, ...days })).id,
    t,
    told: (title: string) =>
      t.run(async (ctx) =>
        (await ctx.db.query("notifications").collect())
          .filter((row) => row.title === title)
          .map((row) => row.recipientUserId ?? row.recipientRole)
          .sort()
      ),
  };
}

describe("The named head approver decides, whatever their role", () => {
  test("a Finance Head approves for Accounts, and nobody else in Finance can", async () => {
    const lab = setup();
    const head = await lab.person("financeHead", ["Finance"]);
    await lab.person("colleague", ["Finance"]);
    await lab.person("accounts", ["Accounts"], head);
    const leaveId = await lab.request("accounts");

    await expect(lab.decide("colleague", leaveId, "Approved")).rejects.toThrow("FORBIDDEN");
    await expect(lab.decide("accounts", leaveId, "Approved")).rejects.toThrow("FORBIDDEN");
    await lab.decide("financeHead", leaveId, "Approved");
    expect(await lab.leave(leaveId)).toMatchObject({
      headReviewStatus: "Approved",
      status: "Pending",
    });
    await expect(lab.decide("financeHead", leaveId, "Approved")).rejects.toThrow("FORBIDDEN");
  });

  test("they can say no as well", async () => {
    const lab = setup();
    const head = await lab.person("financeHead", ["Finance"]);
    await lab.person("accounts", ["Accounts"], head);
    const leaveId = await lab.request("accounts");
    await lab.decide("financeHead", leaveId, "Rejected");
    expect(await lab.leave(leaveId)).toMatchObject({ status: "Rejected" });
  });
});

describe("Privilege leave takes the days that were approved", () => {
  test("two days off leave two fewer, and come back when the leave is deleted", async () => {
    const lab = setup();
    await lab.person("admin", ["Admin"]);
    await lab.person("seller", ["Sales"]);
    expect(await lab.balance("seller", "Privilege")).toEqual({ available: 21, used: 0 });
    const leaveId = await lab.request("seller", { leaveType: "Privilege" });
    await lab.decide("admin", leaveId, "Approved");
    await lab.decide("admin", leaveId, "Approved");
    expect(await lab.balance("seller", "Privilege")).toEqual({ available: 19, used: 2 });
    await lab.as("admin").mutation(api.crm.leave.remove, { leaveId });
    expect(await lab.balance("seller", "Privilege")).toEqual({ available: 21, used: 0 });
  });
});

describe("An approval covers the days it was given for", () => {
  async function approvedByHead() {
    const lab = setup();
    const head = await lab.person("head", ["Sales Head"]);
    await lab.person("hr", ["HR"]);
    await lab.person("seller", ["Sales"], head);
    const leaveId = await lab.request("seller");
    await lab.decide("head", leaveId, "Approved");
    return { ...lab, leaveId };
  }

  test("a longer leave goes back to the head, who is told", async () => {
    const lab = await approvedByHead();
    await lab.as("seller").mutation(api.crm.leave.update, {
      endDate: "2026-12-30",
      leaveId: lab.leaveId,
    });
    const leave = await lab.leave(lab.leaveId);
    expect(leave).toMatchObject({ headReviewStatus: "Pending", status: "Pending" });
    expect(leave?.headReviewedByName).toBeUndefined();
    expect(await lab.told("Leave awaiting your approval")).toEqual(["head", "head"]);
    await expect(lab.decide("hr", lab.leaveId, "Approved")).rejects.toThrow();
    await lab.decide("head", lab.leaveId, "Approved");
    await lab.decide("hr", lab.leaveId, "Approved");
    expect(await lab.leave(lab.leaveId)).toMatchObject({ status: "Approved" });
  });

  test("another type of leave goes back too", async () => {
    const lab = await approvedByHead();
    await lab.as("seller").mutation(api.crm.leave.update, {
      leaveId: lab.leaveId,
      leaveType: "Sick",
    });
    expect(await lab.leave(lab.leaveId)).toMatchObject({ headReviewStatus: "Pending" });
  });

  test("fewer of the same days, or a new reason, keep the approval", async () => {
    const lab = await approvedByHead();
    await lab.as("seller").mutation(api.crm.leave.update, {
      endDate: "2026-12-28",
      leaveId: lab.leaveId,
      reason: "Synthetic shorter request",
    });
    expect(await lab.leave(lab.leaveId)).toMatchObject({
      endDate: "2026-12-28",
      headReviewStatus: "Approved",
    });
    expect(await lab.told("Leave awaiting your approval")).toEqual(["head"]);
  });
});

describe("Changing an approved leave checks the balance again", () => {
  async function approved(leaveType: LeaveDays["leaveType"] = "Casual") {
    const lab = setup();
    await lab.person("admin", ["Admin"]);
    await lab.person("seller", ["Sales"]);
    const leaveId = await lab.request("seller", { leaveType });
    await lab.decide("admin", leaveId, "Approved");
    await lab.decide("admin", leaveId, "Approved");
    const edit = (days: Partial<LeaveDays>) =>
      lab.as("admin").mutation(api.crm.leave.update, { leaveId, ...days });
    /** Leaves the person this many Casual days for the year, on top of the two days off. */
    const leftOver = (availableDays: number) =>
      lab.t.run(async (ctx) => {
        const [row] = await ctx.db.query("staffLeaveBalances").collect();
        if (!row) {
          throw new Error("No balance was saved");
        }
        await ctx.db.patch("staffLeaveBalances", row._id, {
          availableDays,
          openingDays: availableDays + 2,
        });
      });
    return { ...lab, edit, leaveId, leftOver };
  }

  test("more days than are left are refused, and nothing changes", async () => {
    const lab = await approved();
    await lab.leftOver(0);
    await expect(lab.edit({ endDate: "2026-12-30" })).rejects.toThrow(
      "Insufficient Casual leave balance."
    );
    expect(await lab.leave(lab.leaveId)).toMatchObject({ endDate: DAYS.endDate });
    expect(await lab.balance("seller", "Casual")).toEqual({ available: 0, used: 2 });
  });

  test("the days it already has count towards the new ones", async () => {
    const lab = await approved();
    await lab.leftOver(1);
    await lab.edit({ endDate: "2026-12-30" });
    expect(await lab.balance("seller", "Casual")).toEqual({ available: 0, used: 3 });
  });

  test("another type of leave needs enough days of that type", async () => {
    const lab = await approved("Leave Without Pay");
    await lab.edit({ endDate: "2027-01-10" });
    await expect(lab.edit({ leaveType: "Casual" })).rejects.toThrow("Casual leave");
    expect(await lab.leave(lab.leaveId)).toMatchObject({ leaveType: "Leave Without Pay" });
  });

  test("a leave saved with too many days before this rule can still be moved or made shorter", async () => {
    const lab = await approved();
    await lab.leftOver(-1);
    await lab.edit({ endDate: "2027-01-05", startDate: "2027-01-04" });
    await lab.edit({ endDate: "2027-01-04" });
    expect(await lab.leave(lab.leaveId)).toMatchObject({ endDate: "2027-01-04" });
  });
});

describe("One day off is one request", () => {
  test("the same days cannot be asked for twice, until the first request is turned down", async () => {
    const lab = setup();
    await lab.person("admin", ["Admin"]);
    await lab.person("seller", ["Sales"]);
    await lab.person("other", ["Sales"]);
    const first = await lab.request("seller");
    await expect(lab.request("seller")).rejects.toThrow("already a leave request");
    await expect(
      lab.request("seller", { endDate: "2026-12-30", startDate: "2026-12-29" })
    ).rejects.toThrow("2026-12-28 to 2026-12-29");
    await lab.request("seller", { endDate: "2026-12-30", startDate: "2026-12-30" });
    await lab.request("other");
    await lab.decide("admin", first, "Rejected");
    await lab.request("seller");
  });

  test("an edit cannot move a leave onto days already asked for", async () => {
    const lab = setup();
    await lab.person("seller", ["Sales"]);
    await lab.request("seller");
    const second = await lab.request("seller", { endDate: "2026-12-31", startDate: "2026-12-31" });
    await expect(
      lab.as("seller").mutation(api.crm.leave.update, { leaveId: second, startDate: "2026-12-29" })
    ).rejects.toThrow("already a leave request");
  });

  test("two requests for one day saved before this rule: only one can be approved", async () => {
    const lab = setup();
    await lab.person("admin", ["Admin"]);
    const staffId = await lab.person("seller", ["Sales"]);
    const [first, second] = await lab.t.run(async (ctx) => {
      const row = {
        ...DAYS,
        createdAt: NOW,
        createdBy: "seller",
        headReviewStatus: "Approved" as const,
        staffId,
        status: "Pending" as const,
        updatedAt: NOW,
      };
      return [
        await ctx.db.insert("staffLeaveRecords", row),
        await ctx.db.insert("staffLeaveRecords", row),
      ];
    });
    await lab.decide("admin", first, "Approved");
    await expect(lab.decide("admin", second, "Approved")).rejects.toThrow("already approved leave");
    expect(await lab.balance("seller", "Casual")).toEqual({ available: 6, used: 2 });
    await lab.decide("admin", second, "Rejected");
  });
});

describe("The frozen approver keeps the request after a mapping change", () => {
  test("a head approver reassignment keeps the request with the named head", async () => {
    const lab = setup();
    const [headA, headB] = await Promise.all([
      lab.person("headA", ["Finance"]),
      lab.person("headB", ["Finance"]),
    ]);
    await lab.person("seller", ["Accounts"], headA);
    const leaveId = await lab.request("seller");
    await lab.patchPerson("seller", { leaveHeadApproverId: headB, updatedAt: NOW });

    expect(await lab.list("headB")).toEqual([]);
    expect(await lab.listRow("headB", leaveId)).toBeNull();
    await expect(lab.decide("headB", leaveId, "Approved")).rejects.toThrow("FORBIDDEN");

    expect(await lab.listRow("headA", leaveId)).toMatchObject({
      canApproveHead: true,
      canReject: true,
      id: leaveId,
    });
    expect((await lab.list("headA")).map((entry) => entry.id)).toContain(leaveId);
    await lab.decide("headA", leaveId, "Approved");
    expect(await lab.leave(leaveId)).toMatchObject({
      headApproverStaffId: headA,
      headReviewStatus: "Approved",
    });
  });

  test("a final authority reassignment keeps the request with the named final authority", async () => {
    const lab = setup();
    await lab.person("hr", ["HR"]);
    const [head, finalA, finalB] = await Promise.all([
      lab.person("head", ["Finance"]),
      lab.person("finalA", ["Finance"]),
      lab.person("finalB", ["Finance"]),
    ]);
    await lab.person("seller", ["Accounts"], head);
    await lab.patchPerson("seller", { leaveFinalAuthorityStaffId: finalA, updatedAt: NOW });
    const leaveId = await lab.request("seller");
    await lab.decide("head", leaveId, "Approved");
    expect(await lab.leave(leaveId)).toMatchObject({
      finalAuthorityStaffId: finalA,
      finalReviewStatus: "Pending",
      headReviewStatus: "Approved",
    });

    await lab.patchPerson("seller", { leaveFinalAuthorityStaffId: finalB, updatedAt: NOW });

    expect(await lab.list("finalB")).toEqual([]);
    expect(await lab.listRow("finalB", leaveId)).toBeNull();
    await expect(lab.decide("finalB", leaveId, "Approved")).rejects.toThrow("FORBIDDEN");

    expect(await lab.listRow("finalA", leaveId)).toMatchObject({
      canApproveFinal: true,
      canReject: true,
      id: leaveId,
    });
    expect((await lab.list("finalA")).map((entry) => entry.id)).toContain(leaveId);
    await lab.decide("finalA", leaveId, "Approved");
    expect(await lab.leave(leaveId)).toMatchObject({
      finalAuthorityStaffId: finalA,
      finalReviewStatus: "Approved",
    });
  });
});

describe("Leave dates must be real calendar days", () => {
  test("create refuses impossible or blank dates and saves nothing", async () => {
    const lab = setup();
    await lab.person("seller", ["Sales"]);
    const invalidRanges = [
      {
        endDate: "2026-02-30",
        expected: "Leave start date must be a valid calendar date.",
        startDate: "2026-02-30",
      },
      {
        endDate: "2026-02-29",
        expected: "Leave start date must be a valid calendar date.",
        startDate: "2026-02-29",
      },
      {
        endDate: "2026-04-31",
        expected: "Leave start date must be a valid calendar date.",
        startDate: "2026-04-31",
      },
      {
        endDate: "2026-03-02",
        expected: "Leave start date must be a valid calendar date.",
        startDate: "2026-02-30",
      },
      {
        endDate: "2026-02-29",
        expected: "Leave end date must be a valid calendar date.",
        startDate: "2026-03-02",
      },
      { endDate: "", expected: "Leave start date must be a valid calendar date.", startDate: "" },
      {
        endDate: "2026-12-28",
        expected: "Leave start date must be a valid calendar date.",
        startDate: "   ",
      },
      {
        endDate: "   ",
        expected: "Leave end date must be a valid calendar date.",
        startDate: "2026-12-28",
      },
      {
        endDate: "",
        expected: "Leave end date must be a valid calendar date.",
        startDate: "2026-12-28",
      },
    ];
    for (const { endDate, expected, startDate } of invalidRanges) {
      await expect(lab.request("seller", { endDate, startDate })).rejects.toThrow(expected);
    }
    expect(
      await lab.t.run(async (ctx) => (await ctx.db.query("staffLeaveRecords").collect()).length)
    ).toBe(0);
  });

  test("update refuses impossible or blank dates and keeps the stored range", async () => {
    const lab = setup();
    await lab.person("seller", ["Sales"]);
    const leaveId = await lab.request("seller");
    const invalidUpdates = [
      {
        endDate: "2026-02-30",
        expected: "Leave start date must be a valid calendar date.",
        startDate: "2026-02-30",
      },
      {
        endDate: "2026-12-29",
        expected: "Leave start date must be a valid calendar date.",
        startDate: "2026-02-29",
      },
      {
        endDate: "2026-12-29",
        expected: "Leave start date must be a valid calendar date.",
        startDate: "2026-04-31",
      },
      { endDate: "2026-04-31", expected: "Leave end date must be a valid calendar date." },
      {
        endDate: "2026-12-29",
        expected: "Leave start date must be a valid calendar date.",
        startDate: "",
      },
      {
        endDate: "2026-12-29",
        expected: "Leave start date must be a valid calendar date.",
        startDate: "   ",
      },
      { endDate: "", expected: "Leave end date must be a valid calendar date." },
      { endDate: "   ", expected: "Leave end date must be a valid calendar date." },
    ];
    for (const { expected, ...days } of invalidUpdates) {
      await expect(
        lab.as("seller").mutation(api.crm.leave.update, { leaveId, ...days })
      ).rejects.toThrow(expected);
    }
    expect(await lab.leave(leaveId)).toMatchObject({
      endDate: DAYS.endDate,
      startDate: DAYS.startDate,
    });
  });

  test("an impossible date cannot slip past the check against its real calendar day", async () => {
    const lab = setup();
    await lab.person("seller", ["Sales"]);
    const realDay = await lab.request("seller", {
      endDate: "2026-03-02",
      startDate: "2026-03-02",
    });
    await expect(
      lab.request("seller", { endDate: "2026-02-30", startDate: "2026-02-30" })
    ).rejects.toThrow("Leave start date must be a valid calendar date.");
    const records = await lab.t.run(
      async (ctx) => await ctx.db.query("staffLeaveRecords").collect()
    );
    expect(records.map((record) => record._id)).toEqual([realDay]);
  });
});

test("With no head approver set, the Directors and Admins who can approve are told", async () => {
  const lab = setup();
  await lab.person("director", ["Directors"]);
  await lab.person("admin", ["Admin"]);
  await lab.person("hr", ["HR"]);
  await lab.person("newJoiner", ["Sales"]);
  const leaveId = await lab.request("newJoiner");
  expect(await lab.told("Leave awaiting your approval")).toEqual(["Admin", "Directors"]);
  expect(await lab.told("Leave submitted for HR review")).toEqual(["HR"]);
  await lab.decide("director", leaveId, "Approved");
  await lab.decide("hr", leaveId, "Approved");
  expect(await lab.leave(leaveId)).toMatchObject({ status: "Approved" });
});

describe("The person who asked hears the decision, in the app only", () => {
  const office = async () => {
    const s = setup();
    const manager = await s.person("manager", ["Sales Head"]);
    await s.person("hr", ["HR"]);
    await s.person("asker", ["Sales"], manager);
    const leaveId = await s.request("asker");
    const heard = async () => ({
      approved: await s.told("Leave approved"),
      rejected: await s.told("Leave rejected"),
    });
    return { ...s, heard, leaveId };
  };
  const mailTo = (s: ReturnType<typeof setup>, name: string) =>
    s.t.run(async (ctx) =>
      (await ctx.db.query("notificationEmailOutbox").collect()).filter(
        (row) => row.recipient === `${name}@leave-requests.test`
      )
    );

  test("once it is final, not at the first step", async () => {
    const s = await office();
    await s.decide("manager", s.leaveId, "Approved");
    expect(await s.heard()).toEqual({ approved: [], rejected: [] });
    await s.decide("hr", s.leaveId, "Approved");
    expect(await s.heard()).toEqual({ approved: ["asker"], rejected: [] });
    expect(await mailTo(s, "asker")).toEqual([]);
  });

  test("and not when they decided it themselves", async () => {
    const s = setup();
    await s.person("boss", ["Directors"]);
    await s.person("hr", ["HR"]);
    const leaveId = await s.request("boss");
    await s.decide("boss", leaveId, "Rejected");
    expect((await s.leave(leaveId))?.status).toBe("Rejected");
    expect(await s.told("Leave rejected")).toEqual([]);
  });

  test("with the reason, when any step rejects it", async () => {
    const s = await office();
    await s.as("manager").mutation(api.crm.leave.decide, {
      decisionNote: "Peak week",
      leaveId: s.leaveId,
      status: "Rejected",
    });
    expect(await s.heard()).toEqual({ approved: [], rejected: ["asker"] });
    const [notice] = await s.t.run(async (ctx) =>
      (await ctx.db.query("notifications").collect()).filter(
        (row) => row.title === "Leave rejected"
      )
    );
    expect(notice?.body).toContain("28/12/2026");
    expect(notice?.body).toContain("Peak week");
    expect(await mailTo(s, "asker")).toEqual([]);
  });
});
