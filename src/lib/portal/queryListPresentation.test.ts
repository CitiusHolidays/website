import { describe, expect, test } from "bun:test";
import {
  getQueryAttentionLabel,
  getQueryPrimaryActionKind,
  timeInStage,
} from "./queryListPresentation";

describe("Query list presentation", () => {
  test("Keeps the next actionable workflow step visible", () => {
    expect(
      getQueryPrimaryActionKind({
        canAssignTeams: true,
        canManageQueries: true,
        submittedToContractingAt: undefined,
      })
    ).toBe("submit");
    expect(
      getQueryPrimaryActionKind({
        canAssignTeams: true,
        canManageQueries: true,
        submittedToContractingAt: 1,
      })
    ).toBe("status");
    expect(
      getQueryPrimaryActionKind({
        canAssignTeams: true,
        canManageQueries: false,
        submittedToContractingAt: 1,
      })
    ).toBe("assign");
  });

  test("Never offers to submit an order that is confirmed or lost", () => {
    for (const decided of [
      { salesStatus: "Order Confirmed" },
      { salesStatus: "Order Lost" },
      { contractingStatus: "Order Confirmed" },
    ]) {
      expect(
        getQueryPrimaryActionKind({ canAssignTeams: true, canManageQueries: true, ...decided })
      ).toBe("status");
    }
  });

  test("Surfaces the most useful query exception on compact cards", () => {
    expect(getQueryAttentionLabel({ leadStage: "Inquiry" })).toBe("Contracting handoff pending");
    expect(
      getQueryAttentionLabel({
        leadStage: "Proposal",
        submittedToContractingAt: 1,
      })
    ).toBe("Contracting SPOC unassigned");
    expect(
      getQueryAttentionLabel({
        contractingOwnerId: "staff_contracting",
        leadStage: "Proposal",
        submittedToContractingAt: 1,
      })
    ).toBe("Ticketing scope pending");
    expect(
      getQueryAttentionLabel({
        contractingOwnerId: "staff_contracting",
        leadStage: "Proposal",
        submittedToContractingAt: 1,
        ticketingScope: "Required",
      })
    ).toBe("Ticketing SPOC unassigned");
    expect(
      getQueryAttentionLabel({
        contractingOwnerId: "staff_contracting",
        leadStage: "Lost",
        lostReason: "Budget",
        submittedToContractingAt: 1,
      })
    ).toBe("Lost: Budget");
  });

  test("Does not invent an exception for a fully assigned query", () => {
    expect(
      getQueryAttentionLabel({
        contractingOwnerId: "staff_contracting",
        destination: "Goa",
        leadStage: "Proposal",
        submittedToContractingAt: 1,
        ticketingOwnerId: "staff_ticketing",
        ticketingScope: "Required",
        travelStartDate: "2026-08-01",
      })
    ).toBeNull();
  });

  test("Counts the days in a stage by the viewer's calendar, and says nothing when unknown", () => {
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
    expect(timeInStage(at(21, 9), "2026-12-21")).toBe("Today");
    expect(timeInStage(at(20, 23), "2026-12-21")).toBe("1 day");
    expect(timeInStage(at(9, 1), "2026-12-21")).toBe("12 days");
    expect(timeInStage(at(22, 1), "2026-12-21")).toBe("Today");
    expect(timeInStage(null, "2026-12-21")).toBeNull();
    expect(timeInStage("not a date", "2026-12-21")).toBeNull();
  });
});
