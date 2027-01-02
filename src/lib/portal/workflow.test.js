import { describe, expect, test } from "bun:test";
import {
  expenseFormTotal,
  getExpenseSplitTotal,
  getPaymentTermForQueryType,
  getPipelineBuckets,
  getPipelineStage,
  isTicketComplete,
  isValidTicketStatus,
  isValidVisaStatus,
  isVisaComplete,
} from "./workflow";

describe("Portal workflow helpers", () => {
  test("Uses workbook payment terms by query type", () => {
    expect(getPaymentTermForQueryType("Spiritual")).toEqual({
      maxAdvancePercent: 100,
      minAdvancePercent: 100,
    });
    expect(getPaymentTermForQueryType("B2B")).toEqual({
      maxAdvancePercent: 100,
      minAdvancePercent: 80,
    });
  });

  test("Maps query statuses into pipeline stages", () => {
    expect(getPipelineStage({ contractingStatus: "Proposal sent" })).toBe("Proposal sent");
    expect(getPipelineStage({ contractingStatus: "Date/Destination Change Required" })).toBe(
      "Date/Destination Change Required"
    );
    expect(getPipelineStage({ salesStatus: "Order Confirmed" })).toBe("Order Confirmed");
    expect(getPipelineStage({ salesStatus: "Order Lost" })).toBe("Order Lost");
  });

  test("Builds pipeline buckets", () => {
    const buckets = getPipelineBuckets([
      { contractingStatus: "Query Received", id: "q1" },
      { contractingStatus: "Proposal sent", id: "q2" },
      { id: "q3", salesStatus: "Order Confirmed" },
      { contractingStatus: "Date/Destination Change Required", id: "q4" },
    ]);

    expect(buckets["Query Received"]).toHaveLength(1);
    expect(buckets["Proposal sent"]).toHaveLength(1);
    expect(buckets["Order Confirmed"]).toHaveLength(1);
    expect(buckets["Date/Destination Change Required"]).toHaveLength(1);
  });

  test("Validates terminal ticket and visa statuses", () => {
    expect(isValidVisaStatus("Approved")).toBe(true);
    expect(isVisaComplete("Approved")).toBe(true);
    expect(isValidTicketStatus("Issued")).toBe(true);
    expect(isTicketComplete("Issued")).toBe(true);
  });

  test("Computes expense total from card cash and e-pay amounts", () => {
    expect(
      getExpenseSplitTotal({ cardAmount: "1000", cashAmount: "250", epayAmount: "99.5" })
    ).toBe(1349.5);
    expect(getExpenseSplitTotal({ cardAmount: "", cashAmount: null, epayAmount: undefined })).toBe(
      0
    );
  });

  test("An open expense shows its saved total until a part of it is changed", () => {
    const none = { cardAmount: "0", cashAmount: "0", epayAmount: "0" };
    const open = (now, opened = {}) =>
      expenseFormTotal({ ...none, amount: "500", entityId: "e", ...now, _opened: opened });
    const saved = { isSavedAlone: true, total: 500 };
    expect(open({})).toEqual(saved);
    expect(open({ currency: "USD" }, { currency: "INR" })).toEqual(saved);
    expect(open({ cashAmount: "" }, { cashAmount: "0" })).toEqual(saved);
    expect(open({ cashAmount: "200" })).toEqual(saved);
    expect(open({ cashAmount: "200" }, { cashAmount: "0" })).toEqual({
      isSavedAlone: false,
      total: 200,
    });
    // A colleague saved a part meanwhile.
    expect(open({ _saved: { cashAmount: 70 }, cashAmount: "70" })).toEqual({
      isSavedAlone: false,
      total: 70,
    });
    expect(open({ amount: "0" })).toEqual({ isSavedAlone: false, total: 0 });
    expect(expenseFormTotal({ amount: "500", cashAmount: "20" }).total).toBe(20);
  });
});
