import { describe, expect, test } from "bun:test";
import { proposalRecordActions } from "./proposalRecordModel";

const shared = {
  id: "proposal-1",
  linkedQueryCount: 2,
  proposalRevision: 4,
  queriesToSend: [
    { id: "query-1", queryCode: "Q-0450" },
    { id: "query-2", queryCode: "Q-0451" },
  ],
  status: "Draft",
};

function workspace(sent) {
  return {
    has: () => true,
    sendProposalToSales: (target) => sent.push(target),
  };
}

describe("Proposal record actions", () => {
  test("A shared proposal offers Send to Sales for each query that still waits", async () => {
    const sent = [];
    const { main, menu } = proposalRecordActions(shared, workspace(sent));
    const second = menu.find((action) => action?.label === "Send to Sales for Q-0451");
    expect(main.label).toBe("Send to Sales for Q-0450");
    await main.onSelect();
    await second?.onSelect();
    expect(sent).toEqual([
      { proposalId: "proposal-1", proposalRevision: 4, queryId: "query-1" },
      { proposalId: "proposal-1", proposalRevision: 4, queryId: "query-2" },
    ]);
  });

  test("Files lead once no query waits", () => {
    const { main } = proposalRecordActions({ ...shared, queriesToSend: [] }, workspace([]));
    expect(main.label).toBe("Files");
  });
});
