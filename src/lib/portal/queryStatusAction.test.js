import { describe, expect, test } from "bun:test";
import { PORTAL_PERMISSIONS as P } from "./constants.js";
import { buildQueryStatusAction } from "./queryStatusAction.js";

const sampleRow = {
  approxMargin: 18_000,
  budgetAmount: 250_000,
  clientName: "Asked Mills",
  contractingAirlinesCost: 8000,
  contractingLandCost: 12_000,
  contractingStatus: "Proposal in progress",
  contractingVisaCost: 1500,
  id: "query_1",
  leadStage: "Qualified",
  lostReason: "Budget",
  queryCode: "Q-0001",
  salesStatus: "Proposal in discussion",
};

function hasPermissions(permissions) {
  const set = new Set(permissions);
  return (permission) => set.has(permission);
}

describe("BuildQueryStatusAction", () => {
  test("Sales-only users open Sales Decision with full sales initial fields", () => {
    const action = buildQueryStatusAction(sampleRow, hasPermissions([P.MANAGE_QUERIES]));

    expect(action.modal).toBe("salesDecision");
    expect(action.label).toBe("Sales Decision");
    expect(action.initial).toEqual({
      _subject: "Q-0001 · Asked Mills",
      airfarePerPax: "",
      approxMargin: "18000",
      budgetAmount: "250000",
      confirmedPax: "",
      contractingAirlinesCost: "8000",
      contractingLandCost: "12000",
      contractingStatus: "Proposal in progress",
      contractingVisaCost: "1500",
      destination: "",
      landCostPerPax: "",
      leadStage: "Qualified",
      lostReason: "Budget",
      proposalId: "",
      queryId: "query_1",
      salesDecision: "Proposal in discussion",
      salesStatus: "Proposal in discussion",
      sellingPricePerPax: "",
      travelEndDate: "",
      travelStartDate: "",
      visaCostPerPax: "",
    });
  });

  test("Contracting-only users open query status with contracting cost fields", () => {
    const action = buildQueryStatusAction(sampleRow, hasPermissions([P.MANAGE_CONTRACTING]));

    expect(action.modal).toBe("queryStatus");
    expect(action.label).toBe("Status");
    expect(action.initial._subject).toBe("Q-0001 · Asked Mills");
    expect(action.initial.contractingLandCost).toBe("12000");
    expect(action.initial.contractingAirlinesCost).toBe("8000");
    expect(action.initial.contractingVisaCost).toBe("1500");
    expect(action.initial.budgetAmount).toBe("250000");
    expect(action.initial.approxMargin).toBe("18000");
  });

  test("Dual-permission users prefer Sales Decision over contracting status", () => {
    const action = buildQueryStatusAction(
      sampleRow,
      hasPermissions([P.MANAGE_QUERIES, P.MANAGE_CONTRACTING])
    );

    expect(action.modal).toBe("salesDecision");
    expect(action.label).toBe("Sales Decision");
    expect(action.initial.salesDecision).toBe("Proposal in discussion");
    expect(action.initial.lostReason).toBe("Budget");
  });

  test("Confirmed orders expose no further Sales Decision", () => {
    expect(
      buildQueryStatusAction(
        { ...sampleRow, salesStatus: "Order Confirmed" },
        hasPermissions([P.MANAGE_QUERIES])
      )
    ).toBeNull();
  });

  test("Contracting-final legacy queries expose no further Sales Decision", () => {
    for (const contractingStatus of ["Order Confirmed", "Order Lost"]) {
      expect(
        buildQueryStatusAction(
          { ...sampleRow, contractingStatus, salesStatus: "Proposal in discussion" },
          hasPermissions([P.MANAGE_QUERIES])
        )
      ).toBeNull();
    }
  });
});
