import { describe, expect, test } from "bun:test";
import { buildViewResultCountMap, getViewResultCount } from "./viewResultCounts.js";

describe("ViewResultCounts", () => {
  test("Returns row length for known views", () => {
    const map = buildViewResultCountMap({
      filteredQueries: [{ id: "1" }, { id: "2" }],
    });
    expect(getViewResultCount("queries", map)).toBe(2);
    expect(getViewResultCount("settings", map)).toBeNull();
  });

  test("Has no count for a loading list or a page with several tables", () => {
    const map = buildViewResultCountMap({
      filteredInvoices: [{ id: "invoice" }],
      filteredProposals: [],
      filteredQueries: undefined,
      filteredTickets: [{ id: "ticket" }],
    });
    expect(getViewResultCount("proposals", map)).toBe(0);
    expect(getViewResultCount("queries", map)).toBeNull();
    for (const view of [
      "accounts-job-cards",
      "finance",
      "flights",
      "hotels",
      "ticketing",
      "tour-managers",
    ]) {
      expect(getViewResultCount(view, map)).toBeNull();
    }
  });
});
