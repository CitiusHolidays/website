import { describe, expect, test } from "bun:test";
import { isCounted, salesNeed } from "./figureLists";

describe("Sales needs of legacy decided queries", () => {
  test("A query decided on either status waits for no Sales step", () => {
    for (const decided of [
      { contractingStatus: "Order Confirmed", salesStatus: "Proposal in discussion" },
      { contractingStatus: "Order Lost", salesStatus: "Proposal in discussion" },
      { contractingStatus: "Proposal in progress", salesStatus: "Order Confirmed" },
      { contractingStatus: "Proposal in progress", salesStatus: "Order Lost" },
    ]) {
      expect(salesNeed(decided)).toBeNull();
      expect(isCounted("queriesNeedingYou", decided)).toBe(false);
    }
  });
});
