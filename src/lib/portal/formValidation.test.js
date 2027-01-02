import { describe, expect, test } from "bun:test";
import { modalFieldProblems, PortalValidationError, validateModalForm } from "./formValidation.js";

describe("ValidateModalForm", () => {
  test("Rejects inverted travel dates on queries", () => {
    expect(() =>
      validateModalForm("query", {
        clientName: "Acme",
        paxCount: "2",
        travelEndDate: "2026-08-01",
        travelStartDate: "2026-08-10",
      })
    ).toThrow("Travel Date From must be on or before Travel Date To.");
  });

  test("Rejects zero pax on queries", () => {
    let error;
    try {
      validateModalForm("query", {
        clientName: "Acme",
        paxCount: "0",
      });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(PortalValidationError);
    expect(error).toMatchObject({
      field: "paxCount",
      message: "Enter No. of Pax as 1 or more.",
    });
  });

  test("Matches Query and Expense validation copy to visible field labels", () => {
    expect(() => validateModalForm("query", { clientName: "", paxCount: "2" })).toThrow(
      "Enter a Client / Company."
    );
    expect(() =>
      validateModalForm("expense", {
        cardAmount: "100",
        category: "",
        expenseDate: "2026-06-15",
        expenseType: "office",
        paidBy: "Staff",
      })
    ).toThrow("Select Category.");
  });

  test("Rejects inverted leave dates", () => {
    expect(() =>
      validateModalForm("leave_create", {
        endDate: "2026-08-01",
        reason: "Trip",
        startDate: "2026-08-10",
      })
    ).toThrow("Leave start date must be on or before Leave end date.");
  });

  test("Requires lost reason when marking order lost", () => {
    expect(() =>
      validateModalForm("salesDecision", {
        lostReason: "",
        queryId: "query_1",
        salesDecision: "Order Lost",
      })
    ).toThrow("Select a lost reason.");
  });

  test("Requires expense category selection", () => {
    expect(() =>
      validateModalForm("expense", {
        cardAmount: "100",
        category: "",
        expenseDate: "2026-06-15",
        expenseType: "office",
        paidBy: "Staff",
      })
    ).toThrow("Select Category.");
  });

  test("Office expenses do not require a job card", () => {
    expect(() =>
      validateModalForm("expense", {
        cardAmount: "100",
        category: "Miscellaneous",
        expenseDate: "2026-06-15",
        expenseType: "office",
        jobCardId: "",
        paidBy: "Staff",
      })
    ).not.toThrow();
  });

  test("Rejects pricing-incomplete proposal handoff but allows draft proposal save", () => {
    expect(() =>
      validateModalForm("proposal", {
        airfarePerPax: "",
        landCostPerPax: "",
        queryIds: ["query_1"],
        sellingPrice: "",
        visaCostPerPax: "",
      })
    ).not.toThrow();

    expect(() =>
      validateModalForm("proposalHandoff", {
        costPrice: 0,
        sellingPrice: 100_000,
      })
    ).toThrow("Enter selling price and cost price on the proposal before sending it to Sales.");

    expect(() =>
      validateModalForm("proposalHandoff", {
        costPrice: 70_000,
        sellingPrice: 100_000,
      })
    ).not.toThrow();
  });

  test("Bounds the parental consent note on a minor to 500 characters", () => {
    const minor = {
      ageGroup: "minor",
      fullName: "Kavya Iyer",
      jobCardId: "job_1",
      parentalConsent: "received",
    };
    expect(() =>
      validateModalForm("traveller", { ...minor, parentalConsentNote: "x".repeat(501) })
    ).toThrow("Keep the consent note to 500 characters or fewer.");
    expect(() =>
      validateModalForm("traveller", { ...minor, parentalConsentNote: ` ${"x".repeat(500)} ` })
    ).not.toThrow();
  });

  test("Rejects missing visible required fields across operational modals", () => {
    expect(() => validateModalForm("traveller", { fullName: "", jobCardId: "job_1" })).toThrow(
      "Traveller name is required."
    );
    expect(() => validateModalForm("seat", { jobCardId: "job_1", seatNumber: "" })).toThrow(
      "Seat number is required."
    );
  });

  test("Rejects missing visible required fields across finance and approval modals", () => {
    expect(() => validateModalForm("invoice", { invoiceNumber: "", jobCardId: "job_1" })).toThrow(
      "Invoice number is required."
    );
    expect(() =>
      validateModalForm("expense", {
        cardAmount: "100",
        category: "Miscellaneous",
        expenseDate: "2026-06-15",
        expenseType: "office",
        paidBy: "",
      })
    ).toThrow("Enter Paid By.");
    expect(() =>
      validateModalForm("approvalDecide", {
        approvalStatus: "Rejected",
        decisionNote: "",
      })
    ).toThrow("A decision note is required when rejecting or requesting details.");
    expect(() =>
      validateModalForm("approvalDecide", {
        approvalStatus: "Approved",
        decisionNote: "",
      })
    ).not.toThrow();
  });

  test("An open expense is checked only where it was changed", () => {
    const old = {
      amount: "0",
      cardAmount: "0",
      cashAmount: "0",
      category: "Meals",
      entityId: "expense_1",
      epayAmount: "0",
      expenseDate: "2026-06-15",
      expenseType: "office",
      paidBy: "Staff",
    };
    const problems = (now, opened) =>
      modalFieldProblems("expense", { ...old, ...now, _opened: opened });
    const nothing = { cardAmount: "Enter at least one expense amount greater than zero." };
    expect(problems({ particulars: "Lunch" }, { particulars: "" })).toEqual({});
    expect(problems({}, { cashAmount: "0" })).toEqual({});
    expect(problems({ cashAmount: "" }, { cashAmount: "100" })).toEqual(nothing);
    expect(problems({ cashAmount: "-500" }, { cashAmount: "0" })).toEqual({
      cashAmount: "Cash Amount cannot be negative.",
    });
    expect(problems({ category: "" }, { category: "Meals" })).toEqual({
      category: "Select Category.",
    });
    // A new expense is checked whole.
    expect(modalFieldProblems("expense", { ...old, _opened: {}, entityId: "" })).toEqual(nothing);
  });
});
