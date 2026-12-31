import { describe, expect, test } from "bun:test";
import { approvedLeave, calculateLeaveRequestImpact } from "./leavePolicy.js";

describe("LeavePolicy", () => {
  test("Blocks casual leave requests over the max-at-once limit", () => {
    const result = calculateLeaveRequestImpact({
      balances: { Casual: 8 },
      employmentStatus: "Confirmed",
      endDate: "2026-06-04",
      leaveType: "Casual",
      startDate: "2026-06-01",
    });

    expect(result.allowed).toBe(false);
    expect(result.reason).toContain("3 days");
  });

  test("Probationers do not accrue privilege leave", () => {
    const result = calculateLeaveRequestImpact({
      balances: { Privilege: 0 },
      employmentStatus: "Probationer",
      endDate: "2026-06-01",
      leaveType: "Privilege",
      startDate: "2026-06-01",
    });

    expect(result.allowed).toBe(false);
    expect(result.reason).toContain("probation");
  });

  test("Allows confirmed paternity leave up to 10 days", () => {
    const result = calculateLeaveRequestImpact({
      balances: { Paternity: 10 },
      employmentStatus: "Confirmed",
      endDate: "2026-06-10",
      leaveType: "Paternity",
      startDate: "2026-06-01",
    });

    expect(result).toMatchObject({
      allowed: true,
      balanceAfter: 0,
      days: 10,
    });
  });

  test("Uses policy defaults when no balance rows are loaded yet", () => {
    const result = calculateLeaveRequestImpact({
      balances: {},
      employmentStatus: "Confirmed",
      endDate: "2026-06-01",
      leaveType: "Casual",
      startDate: "2026-06-01",
    });

    expect(result).toMatchObject({
      allowed: true,
      balanceAfter: 7,
      days: 1,
    });
  });

  describe("changing a leave that is approved", () => {
    const approved = { endDate: "2026-06-03", leaveType: "Casual", startDate: "2026-06-01" };
    const impact = (changes, left = 0) =>
      calculateLeaveRequestImpact({
        approved,
        balances: { Casual: left },
        ...approved,
        ...changes,
      });

    test("counts back the days it already holds", () => {
      expect(impact({})).toMatchObject({ allowed: true, balanceAfter: 0, days: 3 });
      expect(impact({ endDate: "2026-06-02" })).toMatchObject({ allowed: true, balanceAfter: 1 });
      expect(impact({ endDate: "2026-06-05", startDate: "2026-06-03" }).allowed).toBe(true);
    });

    test("still refuses another type, another leave year and more days than there are", () => {
      const sick = calculateLeaveRequestImpact({
        ...approved,
        approved,
        balances: { Casual: 5, Sick: 2 },
        leaveType: "Sick",
      });
      expect(sick.reason).toBe("Insufficient Sick leave balance.");
      expect(impact({ endDate: "2027-04-03", startDate: "2027-04-01" }).reason).toBe(
        "Insufficient Casual leave balance."
      );
      const two = { ...approved, endDate: "2026-06-02" };
      expect(
        calculateLeaveRequestImpact({ ...approved, approved: two, balances: { Casual: 0 } }).reason
      ).toBe("Insufficient Casual leave balance.");
    });

    test("only the form of an approved leave carries it", () => {
      expect(approvedLeave({ ...approved, status: "Approved" })).toEqual({
        _approvedLeave: approved,
      });
      expect(approvedLeave({ ...approved, status: "Pending" })).toEqual({});
    });
  });
});
