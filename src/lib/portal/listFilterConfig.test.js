import { describe, expect, test } from "bun:test";
import {
  CONTRACTING_STATUSES,
  JOB_CARD_STATUSES,
  LEAD_STAGES,
  PROPOSAL_STATUSES,
  QUERY_TYPES,
  SALES_STATUSES,
  VISA_STATUSES,
} from "./constants.js";
import {
  getListFilterConfig,
  getViewFilterSearchKeys,
  LIST_FILTER_CONFIG,
  PORTAL_LIST_VIEWS,
} from "./listFilterConfig.js";
import { filterScopeRows } from "./listFilters.js";

describe("ListFilterConfig", () => {
  test("Defines config for every portal list view", () => {
    for (const view of PORTAL_LIST_VIEWS) {
      expect(Array.isArray(LIST_FILTER_CONFIG[view])).toBe(true);
    }
  });

  test("The passport check filter says Not checked and still asks for pending", () => {
    const [status, check] = LIST_FILTER_CONFIG.passport;
    expect(check.options.map(({ label, value }) => [value, label])).toEqual([
      ["", "All details checks"],
      ["pending", "Not checked"],
      ["verified", "Verified"],
      ["correction_required", "Correction required"],
    ]);
    // Whether the passport came in keeps its own word.
    expect(status.options.map(({ label }) => label)).toContain("Pending");
  });

  test("Option values align with constants for key views", () => {
    const salesOptions = LIST_FILTER_CONFIG.queries.find((f) => f.field === "salesStatus")?.options;
    expect(salesOptions.map((o) => o.value).filter(Boolean)).toEqual(SALES_STATUSES);
    const contractingOptions = LIST_FILTER_CONFIG.contracting.find(
      (f) => f.field === "contractingStatus"
    )?.options;
    expect(contractingOptions.map((o) => o.value).filter(Boolean)).toEqual(CONTRACTING_STATUSES);
    expect(LIST_FILTER_CONFIG.proposals[0].options.map((o) => o.value).filter(Boolean)).toEqual(
      PROPOSAL_STATUSES
    );
    expect(
      LIST_FILTER_CONFIG["job-cards"]
        .find((f) => f.field === "status")
        .options.map((o) => o.value)
        .filter(Boolean)
    ).toEqual(JOB_CARD_STATUSES);
    expect(
      LIST_FILTER_CONFIG.visa
        .find((f) => f.field === "status")
        .options.map((o) => o.value)
        .filter(Boolean)
    ).toEqual(VISA_STATUSES);
    expect(
      LIST_FILTER_CONFIG.queries
        .find((f) => f.field === "queryType")
        ?.options?.map((o) => o.value)
        .filter(Boolean)
    ).toEqual(QUERY_TYPES);
  });

  test("Team view uses directory filters without date-scoped fields", () => {
    const fields = LIST_FILTER_CONFIG.team.map((entry) => entry.field);
    expect(fields).toEqual(["department"]);
    expect(LIST_FILTER_CONFIG.dashboard).toEqual([]);
    expect(LIST_FILTER_CONFIG.reports).toEqual([]);
  });

  test("Team search still matches roles and function after the Function filter is dropped", () => {
    const searchKeys = getViewFilterSearchKeys("team");
    expect(searchKeys).toEqual(expect.arrayContaining(["roles", "function"]));
    const rows = [
      { function: "Sales leadership", id: "a", name: "Asha", roles: ["Sales Head"] },
      { function: "Visa and documents", id: "b", name: "Bina", roles: ["Operations"] },
    ];
    const ids = (search) =>
      filterScopeRows(rows, { search, searchKeys, view: "team" }).map((row) => row.id);
    expect(ids("sales head")).toEqual(["a"]);
    expect(ids("visa and doc")).toEqual(["b"]);
  });

  test("The Finance search finds an invoice by its client", () => {
    const rows = [
      { clientName: "Konark Build", id: "a", invoiceNumber: "CIT/26-27/0015", jobCode: "JC/1" },
      { clientName: "Harbourline", id: "b", invoiceNumber: "CIT/26-27/0016", jobCode: "JC/2" },
    ];
    const searchKeys = getViewFilterSearchKeys("finance");
    const ids = (search) =>
      filterScopeRows(rows, { search, searchKeys, view: "finance" }).map((row) => row.id);
    expect(ids("konark")).toEqual(["a"]);
    expect(ids("0016")).toEqual(["b"]);
  });

  test("The sales board filters like Sales Queries; contracting's has no lead stage", () => {
    const sales = getListFilterConfig("pipeline", { pipelineMode: "sales" });
    expect(sales).toEqual(getListFilterConfig("queries"));
    expect(LEAD_STAGES.length).toBeGreaterThan(0);
    const contracting = getListFilterConfig("pipeline", { pipelineMode: "contracting" });
    expect(contracting.some((f) => f.field === "leadStage")).toBe(false);
  });
});
