import { describe, expect, test } from "bun:test";
import { hasFiltersBesideStage, selectedLeadStage, withLeadStage } from "./leadStageFilter";

const NO_DATES = { from: null, to: null };

describe("Lead Stage as one filter", () => {
  test("An open stage is the leadStage filter and keeps every other filter", () => {
    const filters = withLeadStage({ queryType: "MICE" }, "Proposal");
    expect(filters).toEqual({ leadStage: "Proposal", queryType: "MICE" });
    expect(selectedLeadStage(filters)).toBe("Proposal");
  });

  test("Lost is the existing lost history, which drops the filters that would empty it", () => {
    const filters = withLeadStage(
      { contractingStatus: "Proposal sent", leadStage: "Proposal", queryType: "MICE" },
      "Lost"
    );
    expect(filters).toEqual({ queryType: "MICE", salesStatus: "Order Lost" });
    expect(selectedLeadStage(filters)).toBe("Lost");
  });

  test("Picking Lost drops the filter for open queries, which would empty it", () => {
    expect(withLeadStage({ queryType: "MICE", show: "active" }, "Lost")).toEqual({
      queryType: "MICE",
      salesStatus: "Order Lost",
    });
    expect(withLeadStage({ show: "active" }, "Proposal")).toEqual({
      leadStage: "Proposal",
      show: "active",
    });
  });

  test("Leaving Lost for another stage, or for none, leaves the lost history too", () => {
    const lost = { queryType: "MICE", salesStatus: "Order Lost" };
    expect(withLeadStage(lost, "Inquiry")).toEqual({ leadStage: "Inquiry", queryType: "MICE" });
    expect(withLeadStage(lost, "")).toEqual({ queryType: "MICE" });
  });

  test("Another Sales Decision survives a stage change", () => {
    expect(withLeadStage({ salesStatus: "Order Confirmed" }, "Confirmation")).toEqual({
      leadStage: "Confirmation",
      salesStatus: "Order Confirmed",
    });
  });

  test("Only a search or a filter that is not the stage hides the totals", () => {
    const beside = (listFilters: Record<string, string>, search = "", dateRange = NO_DATES) =>
      hasFiltersBesideStage({ dateRange, listFilters, search });
    expect(beside({})).toBe(false);
    expect(beside({ leadStage: "Proposal" })).toBe(false);
    expect(beside({ salesStatus: "Order Lost" })).toBe(false);
    expect(beside({}, "  ")).toBe(false);
    expect(beside({}, "Kerala")).toBe(true);
    expect(beside({ leadStage: "Proposal", queryType: "MICE" })).toBe(true);
    expect(beside({ leadStage: "Proposal", salesStatus: "Order Lost" })).toBe(true);
    expect(beside({ salesStatus: "Order Confirmed" })).toBe(true);
    expect(
      hasFiltersBesideStage({
        dateRange: { from: "2026-12-01", to: null },
        listFilters: {},
        search: "",
      })
    ).toBe(true);
  });
});
