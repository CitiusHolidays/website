import { describe, expect, test } from "bun:test";
import { getProposalAttention, proposalWorkflowLabel } from "./proposalListPresentation";

const NOW = Date.parse("2026-07-12T12:00:00.000Z");
const ownedQuery = { contractingOwnerId: "staff-1" };

describe("Proposal list presentation", () => {
  test("Presents the Contracting handoff as With Sales", () => {
    expect(proposalWorkflowLabel("Sent")).toBe("With Sales");
    expect(proposalWorkflowLabel("Draft")).toBe("Draft");
    expect(
      proposalWorkflowLabel({ sentToClientAt: "2026-07-13T12:00:00.000Z", status: "Sent" })
    ).toBe("Sent to Client");
  });
  test("Distinguishes blocked, unassigned, waiting, and overdue proposals", () => {
    expect(getProposalAttention({ status: "Draft" }, NOW)).toEqual({
      label: "Blocked: no linked query",
      tone: "danger",
    });
    expect(getProposalAttention({ query: {}, status: "Draft" }, NOW)).toEqual({
      label: "Contracting SPOC unassigned",
      tone: "warning",
    });
    expect(getProposalAttention({ query: ownedQuery, status: "Sent" }, NOW)).toEqual({
      label: "With Sales: awaiting Sales Decision",
      tone: "info",
    });
    expect(
      getProposalAttention({
        query: ownedQuery,
        sentToClientAt: "2026-07-13T12:00:00.000Z",
        status: "Sent",
      })
    ).toEqual({ label: "Client delivery recorded", tone: undefined });
    expect(
      getProposalAttention(
        {
          createdAt: "2026-07-01T12:00:00.000Z",
          pricingEnteredAt: "2026-07-01T12:00:00.000Z",
          query: ownedQuery,
          status: "Draft",
          updatedAt: "2026-07-08T12:00:00.000Z",
        },
        NOW
      )
    ).toEqual({ label: "Draft overdue: 4 days", tone: "warning" });
  });

  test("Says why a revised draft has nothing to send, and does not call it overdue", () => {
    const revised = {
      pricingEnteredAt: "2026-07-01T12:00:00.000Z",
      query: ownedQuery,
      status: "Draft",
      updatedAt: "2026-07-01T12:00:00.000Z",
    };
    expect(getProposalAttention({ ...revised, queriesToSend: [] }, NOW)).toEqual({
      label: "Nothing to send: every linked query is confirmed or lost",
      tone: undefined,
    });
    expect(getProposalAttention({ ...revised, queriesToSend: [{ id: "q-1" }] }, NOW).tone).toBe(
      "warning"
    );
  });

  test("Shows how the order ended, not that it waits for Sales", () => {
    const sent = { query: ownedQuery, status: "Sent" };
    const say = (confirmed: number, lost: number, total: number, more = {}) => {
      const row = { ...sent, decisions: { confirmed, lost, total }, ...more };
      return [proposalWorkflowLabel(row), getProposalAttention(row, NOW).label];
    };
    expect(say(1, 0, 1)).toEqual(["Confirmed", "Confirmed: the order is confirmed"]);
    expect(say(0, 1, 1)).toEqual(["Lost", "Lost: the order is lost"]);
    expect(say(0, 1, 1, { query: {} })[1]).toBe("Lost: the order is lost");
    expect(say(1, 0, 1, { sentToClientAt: "2026-07-13T12:00:00.000Z" })[0]).toBe("Confirmed");
    expect(say(0, 0, 1)).toEqual(["With Sales", "With Sales: awaiting Sales Decision"]);
    expect(say(3, 0, 3)[0]).toBe("Confirmed");
    expect(say(2, 1, 3)).toEqual(["2 confirmed, 1 lost", "Decided: nothing left to do"]);
    expect(say(1, 1, 3)).toEqual([
      "With Sales, 2 of 3 decided",
      "With Sales: awaiting Sales Decision, 2 of 3 decided",
    ]);
    expect(say(1, 0, 2, { status: "Draft" })[0]).toBe("Draft, 1 of 2 decided");
  });
});
