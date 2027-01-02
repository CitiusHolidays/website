import { describe, expect, test } from "bun:test";
import { getProposalAttention, proposalWorkflowLabel } from "./proposalListPresentation";

const NOW = Date.parse("2026-07-12T12:00:00.000Z");
/** What no proposal may say once there is nothing to wait for. */
const WAITS = /awaiting|not started|overdue|in progress/i;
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

  /** Every mix of up to three queries, each still open, confirmed here, confirmed elsewhere or lost. */
  const STATES = ["open", "confirmed", "elsewhere", "lost"] as const;
  const mixes = (size: number): (typeof STATES)[number][][] =>
    size === 0 ? [[]] : mixes(size - 1).flatMap((mix) => STATES.map((state) => [...mix, state]));
  const WORD = {
    confirmed: "Confirmed",
    elsewhere: "Another proposal chosen",
    lost: "Lost",
    open: "",
  };
  const PROPOSALS = [
    { status: "Draft", word: "Draft" },
    { status: "Sent", word: "With Sales" },
    { sentToClientAt: "2026-07-13T12:00:00.000Z", status: "Sent", word: "Sent to Client" },
    { status: "Accepted", word: "Accepted" },
  ];

  test("Every proposal in every state says what became of its queries", () => {
    for (const { word, ...proposal } of PROPOSALS) {
      for (const mix of [1, 2, 3].flatMap(mixes)) {
        const count = (state: (typeof STATES)[number]) => mix.filter((one) => one === state).length;
        const decided = mix.length - count("open");
        const row = {
          ...proposal,
          decisions: {
            confirmed: count("confirmed"),
            elsewhere: count("elsewhere"),
            lost: count("lost"),
            total: mix.length,
          },
          pricingEnteredAt: "2026-07-12T12:00:00.000Z",
          query: ownedQuery,
        };
        const [first = "open"] = mix;
        let expected = word;
        if (decided === mix.length) {
          expected = new Set(mix).size === 1 ? WORD[first] : `${decided} of ${mix.length} decided`;
        } else if (decided > 0) {
          expected = `${word}, ${decided} of ${mix.length} decided`;
        }
        expect(proposalWorkflowLabel(row)).toBe(expected);
        const progress = getProposalAttention(row, NOW);
        if (decided === mix.length) {
          expect(progress.tone).toBeUndefined();
          expect(progress.label).not.toMatch(WAITS);
        }
      }
    }
  });

  test("A proposal that was turned down keeps that word", () => {
    const decisions = { confirmed: 0, elsewhere: 0, lost: 1, total: 1 };
    expect(proposalWorkflowLabel({ decisions, status: "Rejected" })).toBe("Rejected");
  });
});
